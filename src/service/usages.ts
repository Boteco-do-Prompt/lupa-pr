import type { ContextSection, RemoteBlob } from './context.ts';
import { splitDiff } from './diff.ts';

export type TreeFile = { path: string; size: number };
export type ChangedSymbol = { name: string; path: string };
export type Neighborhood = { symbols: ChangedSymbol[]; added: string[]; candidates: string[]; total: number };

const MAX_CANDIDATES = 200;
const MAX_CANDIDATE_BYTES = 80_000;
const MAX_SYMBOLS = 40;
const MAX_USAGE_FILES = 8;
const COMMON_NAME_FILES = 12;
const MAX_USAGES_PER_FILE = 3;
const MAX_SIMILAR_FILES = 3;
const MAX_SIMILAR_CHARS = 5_000;
const LINES_AROUND_USAGE = 6;

const FAMILIES = [
  ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte'],
  ['py', 'pyi'],
  ['java', 'kt', 'kts', 'scala', 'groovy'],
  ['c', 'h', 'cc', 'cpp', 'hpp', 'cxx'],
  ...['go', 'cs', 'rs', 'rb', 'php', 'swift', 'dart', 'ex'].map((ext) => [ext]),
];
const GENERATED = /(?:^|\/)(?:node_modules|dist|build|out|vendor|coverage|generated|__generated__|__snapshots__|migrations)\/|\.min\.|\.generated\.|\.pb\./i;
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec|e2e)\/|[._-](?:test|spec)\.|(?:Test|Tests|Spec)\.\w+$|(?:^|\/)test_/;

const MODIFIERS = '(?:(?:export|default|public|private|protected|internal|static|abstract|final|sealed|partial|async|declare|override|open|virtual|readonly|suspend|data|pub(?:\\([^)]*\\))?|get|set)\\s+)*';
const NAMED = new RegExp(`^\\s*${MODIFIERS}(?:function\\*?|class|interface|type|enum|struct|trait|record|object|def|func|fn|fun)\\s+(?:\\([^)]*\\)\\s*)?([A-Za-z_$][\\w$]*)`);
const EXPORTED_VALUE = /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/;
const METHOD = new RegExp(`^\\s+${MODIFIERS}(?:[A-Za-z_$][\\w$.<>\\[\\],?]*\\s+)?([A-Za-z_$][\\w$]*)\\s*(?:<[^>()]*>)?\\(.*\\)\\s*(?:(?::|->|throws\\b)[^={]*)?\\{\\s*$`);
const OPEN_SIGNATURE = new RegExp(`^\\s+${MODIFIERS}(?:[A-Za-z_$][\\w$.<>\\[\\],?]*\\s+)?([A-Za-z_$][\\w$]*)\\s*(?:<[^>()]*>)?\\(\\s*$`);
const DECLARED_METHOD = /^\s*(?:public|private|protected|internal)\s+(?:[\w$.<>[\],?]+\s+)*([A-Za-z_$][\w$]*)\s*(?:<[^>()]*>)?\(/;
const SIGNATURE = /^\s+([A-Za-z_$][\w$]*)\??\s*(?:<[^>()]*>)?\(.*\)\s*:\s*[^=?]+$/;
const PRIVATE = /^\s*(?:(?:static|async|override|final)\s+)*(?:private\b|#)|\bdef\s+_(?!_)/;
const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'constructor', 'else', 'do', 'try', 'return', 'function', 'with', 'match', 'when', 'lock', 'using', 'foreach', 'synchronized', 'unless', 'until', '__init__', 'new', 'super', 'main']);
const IMPORT_LINE = /^\s*(?:import|from|use|using|require|#?include)\b|\bfrom\s+['"]|\b(?:require|import)\(/;

const extensionOf = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
const familyOf = (path: string) => FAMILIES.findIndex((family) => family.includes(extensionOf(path)));
const directoryOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const indentOf = (line: string) => /^\s*/.exec(line)![0].length;
const isDistinctive = (name: string) => name.length >= 6 && /[a-z\d][A-Z]|[A-Za-z\d]_[A-Za-z\d]/.test(name);
const mentions = (line: string, name: string) => new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$&')}(?![\\w$])`).test(line);

function definedIn(line: string, openSignature = false): string | null {
  const name = (NAMED.exec(line) ?? EXPORTED_VALUE.exec(line) ?? METHOD.exec(line) ?? DECLARED_METHOD.exec(line) ?? (openSignature ? OPEN_SIGNATURE.exec(line) : null))?.[1];
  return name && !NOT_NAMES.has(name) ? name : null;
}

function moduleName(path: string) {
  const parts = path.split('/');
  const base = parts.pop()!.replace(/\.\w+$/, '');
  return /^(?:index|__init__|mod|main)$/.test(base) ? (parts.pop() ?? base) : base;
}

function importsModule(lines: readonly string[], path: string) {
  const name = moduleName(path);
  const web = familyOf(path) === 0;
  const imported = (word: string) => (web ? word.replace(/^\.+|\.(?:[cm]?[jt]sx?|vue|svelte)$/g, '') : word.split('.').at(-1)) === name;
  return lines.some((line) => IMPORT_LINE.test(line) && line.split(/[^\w$.-]+/).some(imported));
}

type Touched = { line: number; indent: number; own: string | null };

function changedLines(text: string) {
  const touched: Touched[] = [];
  const added = new Set<number>();
  const removed = new Set<string>();
  let line = 0;
  for (const row of text.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(row);
    if (hunk) line = Number(hunk[1]);
    if (hunk || !line || row.startsWith('\\')) continue;
    const content = row.slice(1);
    if (row.startsWith('-') || row.startsWith('+')) {
      const own = definedIn(content);
      if (/[^\s{}()[\];,]/.test(content)) touched.push({ line, indent: indentOf(content), own });
      if (row.startsWith('+')) added.add(line);
      else if (own && !PRIVATE.test(content)) removed.add(own);
    }
    if (!row.startsWith('-')) line++;
  }
  return { touched, added, removed };
}

function enclosing(lines: readonly string[], { line: from, indent: start }: Touched) {
  let indent = start;
  let signature = false;
  for (let line = Math.min(from - 1, lines.length); line > 0 && indent > 0; line--) {
    const text = lines[line - 1]!;
    if (!text.trim() || indentOf(text) >= indent) continue;
    if (/^\s*\)/.test(text)) {
      signature = true;
      continue;
    }
    const name = definedIn(text, signature);
    signature = false;
    if (name) return { name, line, hidden: PRIVATE.test(text) };
    indent = indentOf(text);
  }
  return null;
}

export function changedSymbols(diff: string, heads: ReadonlyMap<string, string>): ChangedSymbol[] {
  const found = new Map<string, ChangedSymbol>();
  for (const { path, text } of splitDiff(diff)) {
    if (/^new file mode/m.test(text) || familyOf(path) < 0 || TEST_FILE.test(path)) continue;
    const { touched, added, removed } = changedLines(text);
    const lines = (heads.get(path) ?? '').split('\n');
    const names = new Set(removed);
    for (const change of touched) {
      if (change.own) continue;
      const owner = enclosing(lines, change);
      if (owner && !owner.hidden && (!added.has(owner.line) || removed.has(owner.name))) names.add(owner.name);
    }
    for (const name of names) found.set(name, { name, path });
  }
  return [...found.values()].slice(0, MAX_SYMBOLS);
}

const wordsOf = (path: string) => (path.split('/').at(-1) ?? '').replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z\d]+/).filter(Boolean);

function commonSuffix(a: readonly string[], b: readonly string[]) {
  let n = 0;
  while (n < a.length && n < b.length && a.at(-1 - n) === b.at(-1 - n)) n++;
  return n;
}

function closeness(path: string, changed: string) {
  const [a, b] = [directoryOf(path).split('/'), directoryOf(changed).split('/')];
  let shared = 0;
  while (shared < a.length - 1 && shared < b.length - 1 && a[shared] === b[shared]) shared++;
  const related = wordsOf(changed).slice(0, -1).filter((word) => word.length > 3 && wordsOf(path).includes(word)).length;
  return shared * 2 - Math.abs(a.length - b.length) + related * 3;
}

function createdFiles(diff: string) {
  return splitDiff(diff).filter((s) => familyOf(s.path) >= 0 && /^new file mode/m.test(s.text) && !TEST_FILE.test(s.path)).map((s) => s.path);
}

export function worthSearching(diff: string, heads: ReadonlyMap<string, string>) {
  return createdFiles(diff).length > 0 || changedSymbols(diff, heads).length > 0;
}

export function neighborhood(diff: string, heads: ReadonlyMap<string, string>, tree: readonly TreeFile[], ignored: (path: string) => boolean): Neighborhood {
  const sections = splitDiff(diff).filter((s) => familyOf(s.path) >= 0);
  const changed = new Set(sections.map((s) => s.path));
  const families = new Set([...changed].map(familyOf));
  const eligible = tree.filter((f) => families.has(familyOf(f.path)) && !changed.has(f.path) && f.size <= MAX_CANDIDATE_BYTES && !GENERATED.test(f.path) && !ignored(f.path));
  const candidates = eligible
    .map((f) => ({ path: f.path, score: Math.max(...[...changed].map((path) => closeness(f.path, path))) }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, MAX_CANDIDATES)
    .map((f) => f.path);
  return { symbols: changedSymbols(diff, heads), added: createdFiles(diff), candidates, total: eligible.length };
}

function excerpt(lines: readonly string[], spots: readonly number[]) {
  const width = Math.max(3, String(lines.length).length);
  const shown = lines.map((_, i) => spots.some((spot) => Math.abs(spot - i) <= LINES_AROUND_USAGE));
  return lines.flatMap((line, i) => (shown[i] ? [`${String(i + 1).padStart(width)} ${line}`] : shown[i - 1] ? ['[…]'] : [])).join('\n').replace(/\n\[…\]$/, '');
}

const usesAt = (line: string, { name }: ChangedSymbol) => !IMPORT_LINE.test(line) && mentions(line, name) && definedIn(line) !== name && SIGNATURE.exec(line)?.[1] !== name;

function usageOf(blob: RemoteBlob, symbols: readonly ChangedSymbol[], common: ReadonlySet<string>) {
  const lines = blob.text.replace(/\n$/, '').split('\n');
  const linked = new Map([...new Set(symbols.map((s) => s.path))].map((path) => [path, importsModule(lines, path)]));
  const used = symbols.filter((s) => (linked.get(s.path) || (isDistinctive(s.name) && !common.has(s.name))) && lines.some((line) => usesAt(line, s)));
  if (!used.length) return null;
  const spots = lines.flatMap((line, i) => (used.some((s) => usesAt(line, s)) ? [i] : [])).slice(0, MAX_USAGES_PER_FILE);
  const score = used.length * 2 + used.filter((s) => linked.get(s.path)).length - (TEST_FILE.test(blob.path) ? 10 : 0);
  return { path: blob.path, score, text: `--- ${blob.path} (usa ${used.slice(0, 5).map((s) => `\`${s.name}\``).join(', ')})\n${excerpt(lines, spots)}` };
}

function similarTo(added: string, blobs: readonly RemoteBlob[]) {
  const words = wordsOf(added);
  const score = (path: string) => {
    const shared = wordsOf(path).slice(0, -1).filter((word) => words.includes(word)).length;
    return shared ? shared + commonSuffix(wordsOf(path), words) * 2 + (directoryOf(path) === directoryOf(added) ? 2 : 0) : 0;
  };
  return blobs
    .filter((b) => familyOf(b.path) === familyOf(added) && !TEST_FILE.test(b.path) && b.text.length <= MAX_SIMILAR_CHARS)
    .map((b) => ({ blob: b, score: score(b.path) }))
    .filter((s) => s.score >= 5)
    .sort((a, b) => b.score - a.score || b.blob.text.length - a.blob.text.length);
}

export function neighborSections({ symbols, added, candidates, total }: Neighborhood, blobs: readonly RemoteBlob[]): ContextSection[] {
  const common = new Set(symbols.filter((s) => blobs.filter((b) => mentions(b.text, s.name)).length > COMMON_NAME_FILES).map((s) => s.name));
  const usages = blobs
    .flatMap((b) => usageOf(b, symbols, common) ?? [])
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, MAX_USAGE_FILES);
  const shown = new Set(usages.map((u) => u.path));
  const ranked = added.map((path) => similarTo(path, blobs.filter((b) => !shown.has(b.path))));
  const similar = [...new Map([0, 1, 2].flatMap((i) => ranked.flatMap((r) => (r[i] ? [[r[i].blob.path, r[i].blob] as const] : [])))).values()].slice(0, MAX_SIMILAR_FILES);
  return [
    {
      kind: 'usages',
      title: 'Quem usa o código alterado, em arquivos que a PR não muda:',
      unit: ['uso em outro arquivo', 'usos em outros arquivos'],
      items: usages.map((u) => u.text),
      note: symbols.length && total > candidates.length ? `procurado nos ${candidates.length} arquivos mais próximos, de ${total}` : undefined,
    },
    {
      kind: 'similar',
      title: 'Arquivos parecidos com os que a PR cria:',
      unit: ['arquivo parecido', 'arquivos parecidos'],
      items: similar.map((b) => `--- ${b.path}\n${b.text.trimEnd()}`),
    },
  ];
}
