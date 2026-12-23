import { hunkRanges, splitDiff } from './diff.ts';
import { manifestsFor } from './languages.ts';
import { isAutomaticComment, isAutomaticReview } from './review.ts';
import { count } from './text.ts';
import type { ProviderId } from './types.ts';

export type RemoteComment = { author: string; association: string; bot: boolean; hidden: boolean; body: string; id: number; at: string };
export type RemoteThread = { id: string; commentId: number; path: string; line: number | null; resolved: boolean; outdated: boolean; comments: RemoteComment[] };
export type RemoteIssue = { repo: string; number: number; title: string; body: string };
export type RemoteCommit = { title: string; body: string; merge: boolean };
export type RemoteConversation = { commits: RemoteCommit[]; issues: RemoteIssue[]; comments: RemoteComment[]; threads: RemoteThread[] };
export type RemoteBlob = { path: string; text: string };

export type ContextSection = { kind?: 'usages' | 'similar'; title: string; unit: [one: string, many: string]; items: string[]; note?: string };
export type ReviewContext = { intent: ContextSection[]; code: ContextSection[] };

export const MAX_CONTEXT_FILES = 30;
const MAX_FILE_CHARS = 24_000;
const MAX_MANIFEST_CHARS = 4_000;
const MAX_ISSUE_CHARS = 6_000;
const MAX_COMMENT_CHARS = 1_500;
const MAX_COMMIT_CHARS = 500;
const FILE_HEAD_LINES = 40;
const LINES_AROUND_CHANGE = 60;

const HOSTED_CONTEXT_CHARS = 100_000;
const OLLAMA_PROMPT_CHARS = 64_000;

export function promptLimit(provider: ProviderId) {
  return provider === 'ollama' ? OLLAMA_PROMPT_CHARS : 512_000;
}

const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR', 'CONTRIBUTOR']);

export function contextBudget(provider: ProviderId, promptLength: number) {
  return provider === 'ollama' ? Math.max(0, OLLAMA_PROMPT_CHARS - promptLength) : HOSTED_CONTEXT_CHARS;
}

function clip(text: string, max: number) {
  const clean = text.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n/g, '\n').trim();
  return clean.length > max ? clean.slice(0, max).trimEnd() + ' […]' : clean;
}

const indented = (text: string) => text.replace(/\n/g, '\n  ');

type Place = { path: string; line: number | null };

export function filesToRead(diff: string, places: readonly Place[] = []) {
  const changed = splitDiff(diff).filter((s) => s.path);
  const edited = changed.filter((s) => !/^(?:new|deleted) file mode/m.test(s.text) && /^@@ /m.test(s.text)).map((s) => s.path);
  const shown = new Set(changed.map((s) => s.path));
  const outside = [...new Set(places.map((p) => p.path))].filter((p) => !shown.has(p));
  return { files: [...outside, ...edited].slice(0, MAX_CONTEXT_FILES), manifests: manifestsFor([...shown]) };
}

export function fileExcerpt(text: string, ranges: readonly { start: number; end: number }[]) {
  const lines = text.replace(/\n$/, '').split('\n');
  const width = Math.max(3, String(lines.length).length);
  const whole = text.length <= MAX_FILE_CHARS;
  const shown = (line: number) => whole || line <= FILE_HEAD_LINES || ranges.some((r) => line >= r.start - LINES_AROUND_CHANGE && line <= r.end + LINES_AROUND_CHANGE);
  const out: string[] = [];
  let skipping = false;
  lines.forEach((content, i) => {
    if (shown(i + 1)) out.push(`${String(i + 1).padStart(width)} ${content}`);
    else if (!skipping) out.push('[…]');
    skipping = !shown(i + 1);
  });
  return { text: out.join('\n'), whole };
}

export function isRelevantComment(comment: RemoteComment, pullAuthor: string) {
  return !comment.bot && !comment.hidden && !!comment.body.trim() && (TRUSTED_ASSOCIATIONS.has(comment.association) || comment.author.toLowerCase() === pullAuthor.toLowerCase());
}

function commentText(comment: RemoteComment, pullAuthor: string) {
  const role = comment.author.toLowerCase() === pullAuthor.toLowerCase() ? ' (autor da PR)' : '';
  return `${comment.author}${role}: ${indented(clip(comment.body, MAX_COMMENT_CHARS))}`;
}

export function intentSections(conversation: RemoteConversation, pull: { repo: string; author: string }, answered: ReadonlySet<string> = new Set()): ContextSection[] {
  const sameRepo = (issue: RemoteIssue) => issue.repo.toLowerCase() === pull.repo.toLowerCase();
  const relevant = (c: RemoteComment) => isRelevantComment(c, pull.author);
  const issues = conversation.issues.filter(sameRepo);
  const elsewhere = conversation.issues.length - issues.length;
  const threads = conversation.threads
    .filter((t) => !answered.has(t.id))
    .map((t) => ({ ...t, comments: t.comments.filter(relevant) }))
    .filter((t) => t.comments.some((c) => !isAutomaticComment(c.body)));
  return [
    {
      title: 'Issues que a PR fecha:',
      unit: ['issue', 'issues'],
      items: issues.map((i) => `- #${i.number}: ${i.title}\n  ${indented(clip(i.body, MAX_ISSUE_CHARS) || '(sem descrição)')}`),
      note: elsewhere ? count(elsewhere, 'issue de outro repositório não foi lida', 'issues de outros repositórios não foram lidas') : undefined,
    },
    {
      title: 'Commits da PR:',
      unit: ['commit', 'commits'],
      items: conversation.commits
        .filter((c) => !c.merge)
        .map((c) => {
          const body = clip(c.body.replace(/^(?:co-authored-by|signed-off-by):.*$/gim, ''), MAX_COMMIT_CHARS);
          return `- ${c.title}${body ? `\n  ${indented(body)}` : ''}`;
        }),
    },
    {
      title: 'Conversa da PR:',
      unit: ['conversa', 'conversas'],
      items: [
        ...conversation.comments.filter((c) => relevant(c) && !isAutomaticReview(c.body)).map((c) => `- ${commentText(c, pull.author)}`),
        ...threads.map((t) => {
          const state = t.resolved ? 'resolvida' : t.outdated ? 'em código que já mudou' : 'aberta';
          return [`- ${t.path}${t.line ? `:${t.line}` : ''} (${state})`, ...t.comments.map((c) => `  ${commentText(c, pull.author)}`)].join('\n');
        }),
      ],
    },
  ];
}

export function codeSections(blobs: readonly RemoteBlob[], diff: string, places: readonly Place[] = []): ContextSection[] {
  const wanted = filesToRead(diff, places);
  const ranges = hunkRanges(diff);
  const byPath = new Map(blobs.map((b) => [b.path, b.text]));
  const manifests = wanted.manifests.flatMap((path) => {
    const text = byPath.get(path);
    return text?.trim() ? [`--- ${path}\n${clip(text, MAX_MANIFEST_CHARS)}`] : [];
  });
  const files = wanted.files.flatMap((path) => {
    const text = byPath.get(path);
    if (!text?.trim()) return [];
    const discussed = places.filter((p) => p.path === path && p.line).map((p) => ({ start: p.line!, end: p.line! }));
    const excerpt = fileExcerpt(text, [...(ranges[path] ?? []), ...discussed]);
    return [`--- ${path}${excerpt.whole ? '' : ' (trechos em volta das mudanças)'}\n${excerpt.text}`];
  });
  return [
    { title: 'Configuração do projeto:', unit: ['arquivo de configuração', 'arquivos de configuração'], items: manifests },
    { title: 'Arquivos alterados, como ficam com a PR (o número é a linha no arquivo novo):', unit: ['arquivo alterado', 'arquivos alterados'], items: files },
  ];
}

export function fitContext(context: ReviewContext, budget: number): ReviewContext {
  let left = budget;
  const fit = (section: ContextSection): ContextSection => {
    const items = section.items.filter((item) => {
      if (item.length > left) return false;
      left -= item.length;
      return true;
    });
    const dropped = section.items.length - items.length;
    const notes = [section.note, dropped ? count(dropped, 'item não coube aqui', 'itens não couberam aqui') : undefined].filter(Boolean);
    return { ...section, items, note: notes.join('; ') || undefined };
  };
  return { intent: context.intent.map(fit), code: context.code.map(fit) };
}

export function contextSummary(context: ReviewContext) {
  const parts = [...context.intent, ...context.code].filter((s) => s.items.length).map((s) => count(s.items.length, ...s.unit));
  return `Contexto lido: ${parts.join(', ') || 'nada além da descrição e do diff'}`;
}
