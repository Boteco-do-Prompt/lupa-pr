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

export function prepareDiff(diff: string, ignored: (path: string) => boolean) {
  const sections = splitDiff(diff);
  const kept = sections.filter((s) => !ignored(s.path));
  const skipped = sections.filter((s) => ignored(s.path)).map((s) => s.path);
  const text = kept.map((s) => s.text).join('');
  const truncated = text.length > MAX_DIFF_CHARS;
  return {
    text: truncated ? text.slice(0, MAX_DIFF_CHARS) : text,
    truncated,
    files: kept.map((s) => s.path),
    skipped,
  };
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
