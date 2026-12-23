import { createHash } from 'node:crypto';

export const MAX_DIFF_CHARS = 200_000;

export function globToRegExp(pattern: string) {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]!;
    if (char === '*' && pattern[i + 1] === '*') {
      const slash = pattern[i + 2] === '/';
      source += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const anchored = pattern.includes('/') ? '^' + source + '$' : '^(?:.*/)?' + source + '$';
  return new RegExp(anchored);
}

export function pathMatcher(patterns: readonly string[]) {
  const regexps = patterns.map((p) => p.trim()).filter(Boolean).map(globToRegExp);
  return (path: string) => regexps.some((r) => r.test(path));
}

type FileSection = { path: string; text: string };
export type Coverage = { partial: string[]; omitted: string[]; invalid: number };

export type PreparedDiff = {
  text: string;
  truncated: boolean;
  files: string[];
  complete: string[];
  skipped: string[];
  coverage: Coverage;
  resize: (limit: number) => PreparedDiff;
};

export function splitDiff(diff: string): FileSection[] {
  const sections: FileSection[] = [];
  const parts = diff.split(/^(?=diff --git )/m).filter((p) => p.startsWith('diff --git '));
  for (const text of parts) {
    const plus = /^\+\+\+ b\/(.+?)\t?$/m.exec(text);
    const header = /^diff --git a\/.+? b\/(.+)$/m.exec(text);
    sections.push({ path: plus?.[1] ?? header?.[1] ?? '', text });
  }
  return sections;
}

export function prepareDiff(diff: string, ignored: (path: string) => boolean): PreparedDiff {
  const sections = splitDiff(diff);
  const kept = sections.filter((s) => !ignored(s.path));
  const skipped = sections.filter((s) => ignored(s.path)).map((s) => s.path);
  const resize = (limit: number): PreparedDiff => {
    const complete: string[] = [];
    const coverage: Coverage = { partial: [], omitted: [], invalid: 0 };
    let text = '';
    for (const section of kept) {
      const available = limit - text.length;
      if (available <= 0) coverage.omitted.push(section.path);
      else if (section.text.length > available) {
        coverage.partial.push(section.path);
        text += section.text.slice(0, available);
      } else {
        complete.push(section.path);
        text += section.text;
      }
    }
    const truncated = !!(coverage.partial.length || coverage.omitted.length);
    return { text, truncated, files: [...complete, ...coverage.partial], complete, skipped, coverage, resize };
  };
  return resize(MAX_DIFF_CHARS);
}

export function rightSideLines(diff: string): Set<string> {
  const positions = new Set<string>();
  let path: string | undefined;
  let line: number | undefined;
  let remaining = 0;
  for (const entry of diff.split('\n')) {
    if (entry.startsWith('diff --git ')) {
      path = undefined;
      line = undefined;
      continue;
    }
    if (line !== undefined && remaining > 0) {
      if (entry.startsWith('+') || entry.startsWith(' ')) {
        if (path) positions.add(path + ':' + line);
        line++;
        remaining--;
        continue;
      }
      if (entry.startsWith('-') || entry.startsWith('\\')) continue;
    }
    line = undefined;
    if (entry.startsWith('+++ ')) {
      path = entry.startsWith('+++ b/') ? entry.slice(6).replace(/\t$/, '') : undefined;
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(entry);
    if (hunk && path) {
      line = Number(hunk[1]);
      remaining = Number(hunk[2] ?? 1);
    }
  }
  return positions;
}

const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function numberedDiff(diff: string) {
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  let last = 0;
  for (const entry of lines) {
    const hunk = HUNK_HEADER.exec(entry);
    if (hunk) last = Math.max(last, Number(hunk[2]) + Number(hunk[3] ?? 1));
  }
  const width = Math.max(3, String(last).length);
  const blank = ' '.repeat(width + 1);
  const out: string[] = [];
  let oldLeft = 0;
  let newLeft = 0;
  let line = 0;
  for (const entry of lines) {
    if (oldLeft > 0 || newLeft > 0) {
      if (entry.startsWith('\\')) {
        out.push(blank + entry);
        continue;
      }
      if (entry.startsWith('-') && oldLeft > 0) {
        oldLeft--;
        out.push(blank + entry);
        continue;
      }
      const context = entry.startsWith(' ') && oldLeft > 0;
      if ((entry.startsWith('+') || context) && newLeft > 0) {
        if (context) oldLeft--;
        newLeft--;
        out.push(String(line++).padStart(width) + ' ' + entry);
        continue;
      }
      oldLeft = 0;
      newLeft = 0;
    }
    const hunk = HUNK_HEADER.exec(entry);
    if (hunk) {
      oldLeft = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? 1);
    }
    out.push(entry);
  }
  return out.join('\n');
}

type PatchEntry = { sign: string; text: string; line: number | null; hunk: number };

function patchEntries(patch: string) {
  const entries: PatchEntry[] = [];
  let hunk = 0;
  let oldLeft = 0;
  let newLeft = 0;
  let line = 0;
  for (const row of patch.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      const sign = row[0] ?? ' ';
      if (sign === '\\') continue;
      if (sign !== '+') oldLeft--;
      if (sign !== '-') newLeft--;
      entries.push({ sign, text: row.slice(1), line: sign === '-' ? null : line++, hunk });
      continue;
    }
    const header = HUNK_HEADER.exec(row);
    if (!header) continue;
    hunk++;
    oldLeft = Number(header[1] ?? 1);
    line = Number(header[2]);
    newLeft = Number(header[3] ?? 1);
  }
  return entries;
}

const changesOf = (entries: readonly PatchEntry[]) => entries.flatMap((e, i) => (e.sign === ' ' ? [] : [i]));

export function lineMover(before: string, after: string) {
  const [old, now] = [patchEntries(before), patchEntries(after)];
  const [from, to] = [changesOf(old), changesOf(now)];
  const same = from.length === to.length && from.every((at, i) => old[at]!.sign === now[to[i]!]!.sign && old[at]!.text === now[to[i]!]!.text);
  return (line: number) => {
    const at = same ? old.findIndex((e) => e.line === line) : -1;
    if (at < 0) return null;
    const entry = old[at]!;
    const near = from.flatMap((change, i) => (old[change]!.hunk === entry.hunk ? [{ i, distance: at - change }] : []));
    const anchor = near.sort((a, b) => Math.abs(a.distance) - Math.abs(b.distance))[0];
    if (!anchor) return null;
    const start = to[anchor.i]!;
    const target = now[start + anchor.distance];
    return target && target.hunk === now[start]!.hunk && target.sign === entry.sign && target.text === entry.text ? target.line : null;
  };
}

export type FileSnapshot = { sig: string; hunks: string[] };
export type Snapshot = Record<string, FileSnapshot>;
export type HunkRange = { sig: string; start: number; end: number };

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

function parseHunks(lines: readonly string[]) {
  const hunks: (HunkRange & { body: string[] })[] = [];
  let current: (HunkRange & { body: string[] }) | undefined;
  for (const line of lines) {
    const header = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (header) {
      const start = Number(header[1]);
      const count = Number(header[2] ?? 1);
      current = { sig: '', start, end: start + Math.max(count, 1) - 1, body: [] };
      hunks.push(current);
      continue;
    }
    if (!current) continue;
    if ((line.startsWith('+') && !line.startsWith('+++ ')) || (line.startsWith('-') && !line.startsWith('--- '))) current.body.push(line);
  }
  for (const hunk of hunks) hunk.sig = digest(hunk.body.join('\n'));
  return hunks.filter((h) => h.body.length);
}

function fileSnapshot(hunks: { sig: string }[], fallback: string): FileSnapshot {
  const sigs = hunks.map((h) => h.sig);
  return { sig: digest(sigs.length ? 'hunks:' + sigs.join('|') : fallback), hunks: sigs };
}

const BLOB_PREFIX = 7;

function sectionFallback(text: string) {
  const renamed = /^rename from (.+)$/m.exec(text)?.[1];
  const blob = /^index [0-9a-f]+\.\.([0-9a-f]+)/m.exec(text)?.[1];
  if (blob && !/^0+$/.test(blob)) return `blob:${blob.slice(0, BLOB_PREFIX)}`;
  if (/^deleted file mode/m.test(text)) return 'deleted';
  if (renamed) return `rename:${renamed}`;
  return 'meta:' + text.split('\n').filter((l) => /^(old mode|new mode|new file mode)/.test(l)).join('|');
}

export function snapshotFromDiff(diff: string): Snapshot {
  const snapshot: Snapshot = {};
  for (const section of splitDiff(diff)) {
    if (!section.path) continue;
    const hunks = parseHunks(section.text.split('\n'));
    snapshot[section.path] = hunks.length ? fileSnapshot(hunks, '') : { sig: digest(sectionFallback(section.text)), hunks: [] };
  }
  return snapshot;
}

export function hunkRanges(diff: string): Record<string, HunkRange[]> {
  const ranges: Record<string, HunkRange[]> = {};
  for (const section of splitDiff(diff)) {
    if (!section.path) continue;
    ranges[section.path] = parseHunks(section.text.split('\n')).map(({ sig, start, end }) => ({ sig, start, end }));
  }
  return ranges;
}

export type RemoteFile = { filename: string; status: string; patch?: string | null; sha?: string | null; previous_filename?: string | null };

function remoteFallback(file: RemoteFile) {
  if (file.status === 'removed') return 'deleted';
  if (file.status === 'renamed' && file.previous_filename && !file.patch) return `rename:${file.previous_filename}`;
  if (file.sha && !/^0+$/.test(file.sha)) return `blob:${file.sha.slice(0, BLOB_PREFIX)}`;
  return `remote:${file.status}`;
}

export function snapshotFromFiles(files: readonly RemoteFile[]): Snapshot {
  const snapshot: Snapshot = {};
  for (const file of files) {
    const fallback = remoteFallback(file);
    const hunks = file.patch ? parseHunks(file.patch.split('\n')) : [];
    snapshot[file.filename] = hunks.length ? fileSnapshot(hunks, fallback) : { sig: digest(fallback), hunks: [] };
  }
  return snapshot;
}

export type SnapshotChange = { changed: string[]; added: string[]; removed: string[]; unchanged: string[] };

export function compareSnapshots(before: Snapshot, after: Snapshot, ignored: (path: string) => boolean = () => false): SnapshotChange {
  const result: SnapshotChange = { changed: [], added: [], removed: [], unchanged: [] };
  for (const [path, file] of Object.entries(after)) {
    if (ignored(path)) continue;
    const old = before[path];
    if (!old) result.added.push(path);
    else if (old.sig !== file.sig) result.changed.push(path);
    else result.unchanged.push(path);
  }
  for (const path of Object.keys(before)) if (!(path in after) && !ignored(path)) result.removed.push(path);
  return result;
}

export function hasRelevantChange(change: SnapshotChange) {
  return change.changed.length > 0 || change.added.length > 0;
}

export function focusRanges(diff: string, before: Snapshot, files: readonly string[]) {
  const ranges = hunkRanges(diff);
  const result: Record<string, { start: number; end: number }[]> = {};
  for (const path of files) {
    const known = new Set(before[path]?.hunks ?? []);
    const fresh = (ranges[path] ?? []).filter((h) => !known.has(h.sig)).map(({ start, end }) => ({ start, end }));
    if (fresh.length) result[path] = fresh;
  }
  return result;
}

export function restrictDiff(diff: string, files: readonly string[]) {
  const wanted = new Map(files.map((path, index) => [path, index]));
  return splitDiff(diff)
    .filter((s) => wanted.has(s.path))
    .sort((a, b) => wanted.get(a.path)! - wanted.get(b.path)!)
    .map((s) => s.text)
    .join('');
}
