import type { PullRequest } from '../src/service/types.ts';

export const sampleDiff = [
  'diff --git a/src/price.ts b/src/price.ts',
  'index 1111111..2222222 100644',
  '--- a/src/price.ts',
  '+++ b/src/price.ts',
  '@@ -1,3 +1,4 @@',
  ' export function total(unit: number, qty: number) {',
  '-  return unit * qty;',
  '+  const value = unit + qty;',
  '+  return value;',
  ' }',
  'diff --git a/package-lock.json b/package-lock.json',
  '--- a/package-lock.json',
  '+++ b/package-lock.json',
  '@@ -1 +1 @@',
  '-{"a":1}',
  '+{"a":2}',
  '',
].join('\n');

export function samplePull(over: Partial<PullRequest> = {}): PullRequest {
  return {
    repo: 'o/r',
    number: 7,
    title: 't',
    body: '',
    author: 'a',
    url: '',
    headSha: 'a'.repeat(40),
    headRef: 'feature',
    baseRef: 'main',
    baseSha: '',
    draft: false,
    open: true,
    merged: false,
    labels: [],
    additions: null,
    deletions: null,
    changedFiles: null,
    commits: null,
    createdAt: null,
    updatedAt: null,
    ...over,
  };
}
