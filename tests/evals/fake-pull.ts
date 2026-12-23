import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { diff } from 'node:util';
import type { AgentExecutor } from '../../src/service/agents.ts';
import { ANSWER_QUIET_MS } from '../../src/service/eligibility.ts';
import { setup, SHA1, type FakeHub } from '../hub.ts';
import type { EvalCase } from './cases.ts';

const FIXTURES = join(import.meta.dirname, '../../../tests/evals/fixtures');
const CONTEXT_LINES = 3;

export function readTree(name: string): Record<string, string> {
  const root = join(FIXTURES, name);
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return Object.fromEntries(
    files.map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [path.slice(root.length + 1).split(sep).join('/'), readFileSync(path, 'utf8').replaceAll('\r\n', '\n')] as const;
    }),
  );
}

type Entry = { sign: string; text: string };

function removalsFirst(entries: Entry[]) {
  const out: Entry[] = [];
  let added: Entry[] = [];
  for (const entry of entries) {
    if (entry.sign === '+') added.push(entry);
    else {
      if (entry.sign === ' ') added = (out.push(...added), []);
      out.push(entry);
    }
  }
  return [...out, ...added];
}

export function unifiedDiff(path: string, before: string | undefined, after: string) {
  const lines = (text: string | undefined) => (text ? text.replace(/\n$/, '').split('\n') : []);
  const original = lines(before);
  const entries = diff(lines(after), original).map(([op, text]) => ({ sign: op === 0 ? ' ' : op === 1 ? '+' : '-', text }));
  const near = entries.map((_, i) => entries.slice(Math.max(0, i - CONTEXT_LINES), i + CONTEXT_LINES + 1).some((e) => e.sign !== ' '));
  const header = before === undefined ? ['new file mode 100644', 'index 0000000..2222222', '--- /dev/null'] : ['index 1111111..2222222 100644', `--- a/${path}`];
  const out = [`diff --git a/${path} b/${path}`, ...header, `+++ b/${path}`];
  let [oldLine, newLine] = [1, 1];
  for (let i = 0; i < entries.length; ) {
    let end = i;
    while (end < entries.length && near[end] === near[i]) end++;
    const hunk = removalsFirst(entries.slice(i, end));
    const [removed, added] = [hunk.filter((e) => e.sign !== '+').length, hunk.filter((e) => e.sign !== '-').length];
    const scope = original.slice(0, oldLine - 1).findLast((line) => /^[A-Za-z_$]/.test(line));
    if (near[i]) out.push(`@@ -${removed ? oldLine : 0},${removed} +${added ? newLine : 0},${added} @@${scope ? ' ' + scope : ''}`, ...hunk.map((e) => e.sign + e.text));
    oldLine += removed;
    newLine += added;
    i = end;
  }
  return out.join('\n') + '\n';
}

export async function playRound(scenario: EvalCase, t: ReturnType<typeof openPull>) {
  if (!scenario.published) {
    await t.cycle();
    return t.lastRound();
  }
  t.store.saveSettings({ publishMode: 'auto' });
  t.hub.conversation = {};
  await t.cycle();
  t.store.saveSettings({ publishMode: 'review' });
  t.hub.conversation = scenario.conversation;
  t.hub.pulls[0]!.touched = 1_000;
  t.tick(ANSWER_QUIET_MS);
  await t.cycle();
  return t.lastRound();
}

export function openPull(scenario: EvalCase, executor?: AgentExecutor) {
  const base = readTree('base');
  const change = readTree(scenario.change);
  const blobs = { ...base, ...change };
  const changed = Object.keys(change).filter((path) => change[path] !== base[path]);
  const { number, title, body } = scenario.pull;
  const hub: Partial<FakeHub> = {
    pulls: [{ repo: 'time/app', number, title, body, head: SHA1, author: 'caio', state: 'open', labels: [] }],
    requested: [`time/app#${number}`],
    diffs: { [SHA1]: changed.map((path) => unifiedDiff(path, base[path], change[path]!)).join('') },
    conversation: scenario.conversation,
    blobs,
  };
  let first = !!scenario.published;
  return setup(
    hub,
    executor &&
      (async (call) => {
        if (!first) return executor(call);
        first = false;
        return { summary: '', findings: scenario.published };
      }),
  );
}
