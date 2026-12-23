import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathMatcher, prepareDiff } from '../src/service/diff.ts';
import { AgentError, createExecutor } from '../src/service/agents.ts';
import { sampleDiff } from './fixtures.ts';
import { blocker, diffWith, setup, SHA1, SHA2, SHA3 } from './hub.ts';

const large = [
  'diff --git a/src/large.ts b/src/large.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/large.ts',
  '@@ -0,0 +1,6000 @@',
  ...Array.from({ length: 6000 }, (_, i) => '+export const description' + i + ' = "Texto fictício ' + i + '"'),
  '',
].join('\n');

test('o limite distingue arquivo inteiro, parcial, omitido e ignorado', () => {
  const diff = prepareDiff(large + sampleDiff, pathMatcher(['package-lock.json']));
  assert.deepEqual(diff.coverage, { partial: ['src/large.ts'], omitted: ['src/price.ts'], invalid: 0 });
  assert.deepEqual(diff.files, ['src/large.ts']);
  assert.deepEqual(diff.complete, []);
  assert.deepEqual(diff.skipped, ['package-lock.json']);
  const end = prepareDiff(sampleDiff + large, pathMatcher(['package-lock.json']));
  assert.deepEqual(end.complete, ['src/price.ts']);
  assert.deepEqual(end.coverage.partial, ['src/large.ts']);
  const boundary = end.resize(end.text.indexOf('diff --git a/src/large.ts'));
  assert.deepEqual(boundary.coverage, { partial: [], omitted: ['src/large.ts'], invalid: 0 });
});

test('arquivo fora do texto não é considerado corrigido', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'auto', incremental: false });
    await t.cycle();
    assert.equal(t.service.results(0).open, 1);
    t.hub.pulls[0]!.head = SHA2;
    t.hub.diffs[SHA2] = large + diffWith('ajuste');
    t.behavior.findings = [];
    await t.cycle();
    assert.ok(!t.calls.at(-1)!.prompt.includes('diff --git a/src/price.ts'));
    assert.deepEqual(t.lastRound().scopeFiles, []);
    assert.equal(t.service.results(0).fixed, 0);
    assert.equal(t.service.results(0).open, 1);
    assert.equal(t.lastRound().decision, 'COMMENT');
  } finally {
    t.cleanup();
  }
});

test('a revisão incremental recupera lacunas persistidas e só aprova quando forem cobertas', async () => {
  const t = setup({ diffs: { [SHA1]: large + sampleDiff, [SHA2]: large + diffWith('ajuste'), [SHA3]: large + diffWith('fim') } });
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    t.behavior.findings = [];
    await t.cycle();
    assert.equal(t.lastRound().decision, 'COMMENT');
    t.restart();
    t.hub.pulls[0]!.head = SHA2;
    await t.cycle();
    assert.equal(t.lastRound().scope, 'incremental');
    assert.equal(t.lastRound().decision, 'COMMENT');
    assert.deepEqual(t.lastRound().scopeFiles, ['src/price.ts']);
    assert.ok(t.calls.at(-1)!.prompt.includes('diff --git a/src/large.ts'));
    assert.match(t.calls.at(-1)!.prompt, /Arquivos com análise anterior incompleta:\n- src\/price\.ts\n- src\/large\.ts/);
    assert.match(t.calls.at(-1)!.prompt, /revise todo o diff disponível/);
    assert.deepEqual(t.store.coverage(t.lastRound().id)?.partial, ['src/large.ts']);
    t.store.saveSettings({ ignoredPaths: [...t.store.settings().ignoredPaths, 'src/large.ts'] });
    t.hub.pulls[0]!.head = SHA3;
    await t.cycle();
    assert.equal(t.lastRound().decision, 'APPROVE');
    assert.deepEqual(t.store.coverage(t.lastRound().id)?.partial, []);
  } finally {
    t.cleanup();
  }
});

test('um bloqueio inválido não vira aprovação nem correção, e os itens válidos são preservados', async () => {
  const t = setup({ diffs: { [SHA2]: diffWith('ajuste'), [SHA3]: diffWith('fim') } });
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    await t.cycle();
    t.behavior.findings = [
      { ...blocker, title: ' ' },
      { ...blocker, title: 'Outro problema', severity: 'minor' },
    ];
    t.hub.pulls[0]!.head = SHA2;
    await t.cycle();
    assert.equal(t.lastRound().decision, 'REQUEST_CHANGES');
    assert.deepEqual(
      t.store.findings(t.lastRound().id).map((f) => f.title),
      ['Outro problema', blocker.title],
    );
    assert.match(t.lastRound().notes.join(' '), /1 apontamento inválido/);
    assert.equal(t.service.results(0).fixed, 0);
    t.behavior.findings = [{ ...blocker, confidence: 0.1 }];
    t.hub.pulls[0]!.head = SHA3;
    await t.cycle();
    assert.equal(t.lastRound().decision, 'APPROVE');
    assert.equal(t.lastRound().scope, 'full');
  } finally {
    t.cleanup();
  }
});

test('apontamento malformado como único resultado não aprova a PR', async () => {
  const t = setup();
  try {
    t.behavior.findings = [{ ...blocker, title: ' ' }];
    await t.cycle();
    assert.equal(t.lastRound().decision, 'COMMENT');
    assert.equal(t.store.coverage(t.lastRound().id)?.invalid, 1);
  } finally {
    t.cleanup();
  }
});

test('o limite local preserva as regras e o formato, e a cobertura corresponde ao agente que respondeu', async () => {
  for (const fallback of [false, true]) {
    const t = setup({ diffs: { [SHA1]: diffWith('a'.repeat(85000)) } });
    try {
      t.probes.ollama = { installed: true, authenticated: true, models: ['qwen2.5-coder:7b'] };
      await t.service.agents.refreshAgents(true);
      t.service.setRepoOverrides('time/app', { agent: 'ollama' });
      if (fallback) t.behavior.fail.ollama = new AgentError('other', 'Indisponível');
      t.behavior.findings = [];
      await t.cycle();
      const local = t.calls[0]!;
      assert.equal(local.provider, 'ollama');
      assert.ok(local.prompt.length <= 64000);
      assert.match(local.prompt, /DADOS>>>[\s\S]+foi cortado[\s\S]+## Formato da resposta/);
      assert.equal(t.lastRound().decision, fallback ? 'APPROVE' : 'COMMENT');
      assert.deepEqual(t.lastRound().scopeFiles, fallback ? ['src/price.ts'] : []);
      if (fallback) assert.ok(t.calls[1]!.prompt.length > 85000);
    } finally {
      t.cleanup();
    }
  }
});

test('o executor recusa prompts acima do limite antes de chamar o CLI ou o Ollama', async () => {
  let calls = 0;
  const unexpected = async (): Promise<never> => {
    calls++;
    throw Error('Chamada externa indevida');
  };
  const execute = createExecutor(unexpected, unexpected);
  for (const provider of ['ollama', 'codex', 'claude'] as const) {
    const limit = provider === 'ollama' ? 64_000 : 512_000;
    await assert.rejects(execute({ provider, model: 'exemplo', prompt: 'a'.repeat(limit + 1), schema: {} }), /excede o limite/);
  }
  assert.equal(calls, 0);
});

test('um bloqueante com linha zero ou sem confiança continua pedindo mudanças', async () => {
  for (const over of [{ line: 0 }, { confidence: undefined }, { confidence: 95 }]) {
    const t = setup();
    try {
      t.behavior.findings = [{ ...blocker, ...over }];
      await t.cycle();
      assert.equal(t.lastRound().decision, 'REQUEST_CHANGES');
      assert.equal(t.store.findings(t.lastRound().id).length, 1);
    } finally {
      t.cleanup();
    }
  }
});

test('sem o histórico, a revisão do app no GitHub não serve de base e a próxima lê a PR inteira', async () => {
  const other = (change: string) => ['diff --git a/a.ts b/a.ts', 'index 1..2 100644', '--- a/a.ts', '+++ b/a.ts', '@@ -1,1 +1,2 @@', ' const a = 1;', '+const b = ' + change + ';', ''].join('\n');
  const t = setup({ diffs: { [SHA1]: other('1') + large + sampleDiff, [SHA2]: other('2') + large + sampleDiff } });
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    t.behavior.findings = [];
    await t.cycle();
    assert.deepEqual(t.store.coverage(t.lastRound().id)?.omitted, ['src/price.ts']);
    await t.service.clearData('history');
    t.hub.pulls[0]!.head = SHA2;
    await t.cycle();
    assert.equal(t.lastRound().scope, 'full');
    assert.equal(t.lastRound().decision, 'COMMENT');
    assert.equal(t.hub.submitted.at(-1)!.body.event, 'COMMENT');
  } finally {
    t.cleanup();
  }
});

test('uma revisão feita à mão no GitHub continua servindo de base incremental', async () => {
  const t = setup({ diffs: { [SHA2]: diffWith('ajuste') } });
  try {
    t.hub.reviews['time/app#7'] = [{ id: 1, user: 'eu', state: 'APPROVED', commit: SHA1, at: '2026-12-16T11:00:00Z', body: 'Tudo certo.' }];
    t.hub.pulls[0]!.head = SHA2;
    await t.cycle();
    assert.equal(t.lastRound().scope, 'incremental');
  } finally {
    t.cleanup();
  }
});

test('o escopo incremental aparece durante a análise e permanece quando ela falha', async () => {
  const t = setup({ diffs: { [SHA2]: diffWith('ajuste') } });
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    await t.cycle();
    t.hub.pulls[0]!.head = SHA2;
    const seen: unknown[] = [];
    t.behavior.started = () => seen.push([t.lastRound().scope, t.lastRound().baseSha]);
    t.behavior.gate = Promise.resolve();
    t.behavior.fail.claude = t.behavior.fail.codex = new AgentError('other', 'Falhou');
    await t.cycle();
    assert.deepEqual(seen[0], ['incremental', SHA1]);
    assert.deepEqual([t.lastRound().status, t.lastRound().scope, t.lastRound().baseSha], ['failed', 'incremental', SHA1]);
  } finally {
    t.cleanup();
  }
});
