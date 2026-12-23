import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexTokens, createExecutor } from '../src/service/agents.ts';
import type { Results } from '../src/service/types.ts';
import { blocker, diffWith, otherFileDiff, setup, SHA2, SHA3, UNDO_NEW_COLUMNS } from './hub.ts';

const minor = { ...blocker, severity: 'minor', title: 'Nome confuso', focus: 'readability' };
const bug = { ...blocker, focus: 'bugs' };
const counts = ({ total, fixed, open, dismissed, removed, edited }: Results) => ({ total, fixed, open, dismissed, removed, edited });

function push(t: ReturnType<typeof setup>, head: string, diff = diffWith(`// ${head[0]}`)) {
  t.hub.pulls[0]!.head = head;
  t.hub.diffs[head] = diff;
  t.tick(3_600_000);
}

test('o desfecho acompanha o apontamento: publicado, editado, removido e corrigido', async () => {
  const t = setup();
  try {
    t.behavior.findings = [bug, minor];
    await t.cycle();
    const first = t.lastRound();
    const [a, b] = t.store.findings(first.id);
    t.service.rounds.editRound(first.id, { findings: [{ id: b!.id, remove: true }, { id: a!.id, title: 'Soma no lugar de multiplicação', body: 'Editado.' }] });
    assert.deepEqual(counts(t.service.results(30)), { total: 1, fixed: 0, open: 0, dismissed: 0, removed: 1, edited: 0 }, 'o que não foi publicado ainda não conta');
    await t.service.rounds.publish(first.id);
    assert.deepEqual(counts(t.service.results(30)), { total: 2, fixed: 0, open: 1, dismissed: 0, removed: 1, edited: 1 });

    push(t, SHA2);
    t.behavior.findings = [minor];
    await t.cycle();
    const second = t.lastRound();
    assert.equal(t.store.findings(second.id).length, 0, 'o que o usuário removeu não volta');
    assert.match(t.calls.at(-1)!.prompt, /src\/price\.ts: Nome confuso — retirado por quem revisa/);
    assert.equal(t.service.results(30).fixed, 0, 'uma rodada pendente não muda o desfecho');
    await t.service.rounds.publish(second.id);
    const { focuses, ...results } = t.service.results(30);
    assert.deepEqual(counts({ ...results, focuses }), { total: 2, fixed: 1, open: 0, dismissed: 0, removed: 1, edited: 1 });
    assert.deepEqual(focuses.map((f) => [f.name, f.total, f.fixed, f.removed]), [['Bugs e lógica', 1, 1, 0], ['Legibilidade', 1, 0, 1]]);
  } finally {
    t.cleanup();
  }
});

test('só conta como corrigido o que estava num arquivo analisado, e volta a ficar aberto se reaparecer', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    t.hub.diffs[t.hub.pulls[0]!.head] = otherFileDiff;
    t.behavior.findings = [bug, { ...minor, path: 'src/cart.ts', line: 11 }];
    await t.cycle();
    push(t, SHA2, otherFileDiff.replace('+  return value;', '+  return value; // 2'));
    t.behavior.findings = [];
    await t.cycle();
    assert.equal(t.lastRound().scope, 'incremental');
    assert.deepEqual(counts(t.service.results(0)), { total: 2, fixed: 1, open: 1, dismissed: 0, removed: 0, edited: 0 });
    push(t, SHA3, otherFileDiff.replace('+  return value;', '+  return value; // 3'));
    t.behavior.findings = [bug];
    await t.cycle();
    assert.deepEqual(counts(t.service.results(0)), { total: 2, fixed: 0, open: 2, dismissed: 0, removed: 0, edited: 0 });
  } finally {
    t.cleanup();
  }
});

test('o período, a limpeza do histórico e a migração respeitam os desfechos', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    await t.cycle();
    t.tick(40 * 86_400_000);
    assert.equal(t.service.results(30).total, 0);
    assert.equal(t.service.results(90).total, 1);
    t.store.db.exec(UNDO_NEW_COLUMNS + 'pragma user_version = 7');
    t.restart();
    assert.deepEqual(counts(t.service.results(90)), { total: 1, fixed: 0, open: 1, dismissed: 0, removed: 0, edited: 0 }, 'aproveita o que já foi publicado');
    t.store.storage.clearHistory(false);
    assert.equal(t.service.results(90).total, 1);
    t.store.storage.clearHistory(true);
    assert.equal(t.service.results(90).total, 0);
  } finally {
    t.cleanup();
  }
});

test('o consumo vem de cada provedor e aparece por agente', async () => {
  const seen: unknown[] = [];
  const onUsage = (usage: unknown) => seen.push(usage);
  const envelope = { structured_output: {}, usage: { input_tokens: 2, cache_creation_input_tokens: 4000, cache_read_input_tokens: 100, output_tokens: 50 } };
  await createExecutor(async () => JSON.stringify(envelope))({ provider: 'claude', prompt: '', model: '', schema: {}, onUsage });
  await createExecutor(async () => JSON.stringify({ result: '{}', usage: 'mudou' }))({ provider: 'claude', prompt: '', model: '', schema: {}, onUsage });
  const ollama = (async () => new Response(JSON.stringify({ response: '{}', prompt_eval_count: 900, eval_count: 100 }))) as unknown as typeof fetch;
  await createExecutor(async () => '', ollama)({ provider: 'ollama', prompt: '', model: 'm', schema: {}, onUsage });
  assert.deepEqual(seen, [{ total: 4152, output: 50 }, { total: 1000, output: 100 }]);
  assert.deepEqual([codexTokens('ok\ntokens used\n12,345\n'), codexTokens('tokens used: 987'), codexTokens('nada')], [12345, 987, null]);

  const t = setup();
  try {
    t.behavior.usage = { total: 20_000, output: 1_000 };
    await t.cycle();
    assert.deepEqual(t.lastRound().attempts[0]!.usage, { total: 20_000, output: 1_000 });
    assert.deepEqual(t.service.results(30).agents, [{ agent: 'Claude Code', model: '', calls: 1, failures: 0, measured: 1, tokens: 20_000, output: 1_000 }]);
  } finally {
    t.cleanup();
  }
});
