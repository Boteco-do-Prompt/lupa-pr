import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentError } from '../src/service/agents.ts';
import { GitHub } from '../src/service/github.ts';
import { samplePull } from './fixtures.ts';
import { diffWith, setup, SHA1, SHA2, SHA3 } from './hub.ts';

const key = 'time/app#7';

test('cancelar ou ignorar durante os checks impede iniciar a rodada e publicar', async () => {
  for (const action of ['cancel', 'ignore'] as const) {
    const t = setup();
    try {
      t.store.saveSettings({ publishMode: 'auto' });
      const observed: boolean[] = [];
      t.service['github'].checks = async (_repo, _sha, signal) => {
        const [result] = await t.service.pullAction([key], action);
        observed.push(!!result?.ok, !!signal?.aborted);
        return [];
      };
      await t.cycle();
      assert.deepEqual(observed, [true, true]);
      assert.equal(t.store.queueEntry(key), null);
      assert.equal(t.rounds().length, 0);
      assert.equal(t.calls.length, 0);
      assert.equal(t.hub.submitted.length, 0);
      assert.equal(t.store.pull(key)?.situation, action === 'cancel' ? 'cancelled' : 'ignored');
    } finally {
      t.cleanup();
    }
  }
});

test('cancelar durante a releitura e reenfileirar não apaga o novo pedido completo', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    await t.service.pullAction([key], 'review');
    const gh = t.service['github'];
    const pull = gh.pull.bind(gh);
    gh.pull = async (ref, signal) => {
      gh.pull = pull;
      t.service.cancel(key);
      await t.service.rerun(ref, true);
      return pull(ref, signal);
    };
    await t.drainManual();
    assert.equal(t.calls.length, 1);
    assert.equal(t.lastRound().scope, 'full');
    assert.equal(t.lastRound().trigger, 'manual');
    assert.equal(t.store.queueEntry(key), null);
  } finally {
    t.cleanup();
  }
});

test('sem login a fila sobrevive à reinicialização e retoma sem consumir tentativas', async () => {
  const t = setup();
  try {
    t.probes.claude = t.probes.codex = { authenticated: false };
    await t.cycle();
    const first = t.store.queueEntry(key)!;
    assert.match(first.note!, /Aguardando agente/);
    assert.equal(first.waitingAgent, true);
    t.restart();
    t.tick(15 * 60_000);
    await t.cycle();
    assert.equal(t.store.queueEntry(key)!.enqueuedAt, first.enqueuedAt);
    assert.equal(t.hub.graphql.length, 0);
    assert.equal(t.rounds().length, 0);
    t.probes.claude = { authenticated: true };
    await t.service.agents.rediscoverAgents();
    await t.cycle();
    assert.equal(t.calls.length, 1);
    assert.equal(t.lastRound().status, 'pending');
    assert.ok(t.lastRound().steps.some((step) => step.label.includes('900 segundos desde a entrada na fila')));
    assert.ok(t.lastRound().steps.some((step) => step.label.includes('Conta @eu · Esperar minha aprovação (geral)')));
    assert.ok(t.store.listLogs({ page: 1, pageSize: 30 }).rows.some((r) => r.message.includes('chamadas ao GitHub')));
    assert.equal(t.store.queueEntry(key), null);
  } finally {
    t.cleanup();
  }
});

test('cota de todos os agentes preserva pedido manual completo e não causa repetição imediata', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ paused: true });
    const until = new Date(t.now().getTime() + 120_000);
    t.behavior.fail.claude = t.behavior.fail.codex = new AgentError('quota', 'Sem cota', until);
    await t.service.rerun({ repo: 'time/app', number: 7 }, true);
    await t.drainManual();
    const entry = t.store.queueEntry(key)!;
    assert.deepEqual([entry.manual, entry.full, entry.waitingAgent, entry.notBefore], [true, true, true, until.toISOString()]);
    assert.equal(t.store.hasManualReady(t.now()), false);
    assert.equal(t.lastRound().status, 'cancelled');
    t.behavior.fail = {};
    t.tick(120_000);
    await t.drainManual();
    assert.equal(t.lastRound().status, 'pending');
    assert.equal(t.calls.length, 3);
    assert.equal(t.rounds().filter((r) => r.status === 'failed').length, 0);
  } finally {
    t.cleanup();
  }
});

test('busca parcial preserva a fila, exige confirmação e sinaliza a prévia', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    const gh = t.service['github'];
    const search = gh.searchPulls.bind(gh);
    gh.searchPulls = async () => ({ hits: [], truncated: true });
    t.store.saveSettings({ paused: false });
    await t.cycle();
    assert.deepEqual(t.store.facts(key)?.sources, ['direct']);
    assert.equal(t.store.queueEntries().length, 1);
    assert.equal(t.calls.length, 0);
    assert.ok((await t.service.previewDiscovery()).queries.every((q) => q.partial && q.error === null));
    gh.searchPulls = search;
    await t.cycle();
    assert.equal(t.calls.length, 1);
    assert.equal(t.store.facts(key)?.provisional, false);
  } finally {
    t.cleanup();
  }
});

test('a busca lembra páginas parciais mesmo quando a última está completa', async () => {
  let page = 0;
  const github = new GitHub(async () => {
    const first = ++page === 1;
    return JSON.stringify({
      incomplete_results: first,
      total_count: 101,
      items: Array.from({ length: first ? 100 : 1 }, (_, i) => ({
        number: first ? i + 1 : 101,
        repository_url: 'https://api.github.com/repos/time/app',
      })),
    });
  });
  const result = await github.searchPulls('is:open');
  assert.equal(result.truncated, true);
  assert.equal(result.hits.length, 101);
});

test('o acompanhamento distribui as releituras entre ciclos e atende o pedido manual fora da vez', async () => {
  const t = setup({ requested: [], pulls: [] });
  try {
    const repo = 'time/app';
    const at = t.now().toISOString();
    for (let number = 1; number <= 25; number++) {
      const name = repo + '#' + number;
      t.hub.pulls.push({ repo, number, head: SHA1, author: 'outra', state: 'open', labels: [] });
      t.store.upsertPull(samplePull({ repo, number, headSha: SHA1, author: 'outra', updatedAt: at }));
      t.store.addGithubReview(name, { id: number, state: 'CHANGES_REQUESTED', commitId: SHA1, submittedAt: at, hasBody: true });
      t.hub.reviews[name] = [{ id: number, user: 'eu', state: 'CHANGES_REQUESTED', commit: SHA1, at, body: 'Falta o teste.' }];
    }
    const seen = new Set<string>();
    for (let i = 0; i < 3; i++) {
      t.hub.calls.length = 0;
      await t.cycle();
      const reads = t.hub.calls.filter((c) => /\/pulls\/\d+$/.test(c));
      assert.ok(reads.length <= 10);
      reads.forEach((c) => seen.add(c));
      t.tick(120_000);
    }
    assert.equal(seen.size, 25);
    assert.equal(t.calls.length, 0);
    await t.service.rerun({ repo, number: 1 });
    await t.drainManual();
    assert.equal(t.calls.length, 1);
    assert.equal(t.lastRound().number, 1);
  } finally {
    t.cleanup();
  }
});

test('o pedido manual sobrevive a um commit novo durante a comparação ou a leitura do diff', async () => {
  for (const moment of ['comparação', 'leitura'] as const) {
    const t = setup({ diffs: { [SHA2]: diffWith('ajuste'), [SHA3]: diffWith('fim') } });
    try {
      await t.cycle();
      await t.service.rounds.publish(t.lastRound().id);
      t.store.saveSettings({ paused: true, discovery: { ...t.store.settings().discovery, followUp: false } });
      t.hub.requested = [];
      t.hub.pulls[0]!.head = SHA2;
      await t.sync();
      assert.equal(t.store.queueEntry(key), null);
      const github = t.service['github'];
      const diff = github.diff.bind(github);
      const move = async (...args: Parameters<typeof diff>) => {
        const text = await diff(...args);
        t.hub.pulls[0]!.head = SHA3;
        github.diff = diff;
        return text;
      };
      if (moment === 'comparação') github.diff = move;
      else {
        const review = t.service.rounds.review.bind(t.service.rounds);
        t.service.rounds.review = async (...args) => {
          t.service.rounds.review = review;
          t.service['snapshots'].forget();
          github.diff = move;
          return review(...args);
        };
      }
      t.calls.length = 0;
      await t.service.rerun({ repo: 'time/app', number: 7 }, true);
      await t.drainManual();
      const round = t.lastRound();
      assert.deepEqual([round.headSha, round.trigger, round.scope, round.status], [SHA3, 'manual', 'full', 'pending'], moment);
      assert.equal(t.calls.length, 1, moment);
      assert.equal(t.store.queueEntry(key), null, moment);
    } finally {
      t.cleanup();
    }
  }
});

test('desligar a automação da PR durante a preparação não apaga o pedido manual', async () => {
  const t = setup({ diffs: { [SHA2]: diffWith('ajuste') } });
  try {
    await t.cycle();
    await t.service.rounds.publish(t.lastRound().id);
    t.store.saveSettings({ paused: true, discovery: { ...t.store.settings().discovery, followUp: false } });
    t.hub.requested = [];
    t.hub.pulls[0]!.head = SHA2;
    await t.sync();
    const github = t.service['github'];
    const diff = github.diff.bind(github);
    github.diff = async (...args) => {
      github.diff = diff;
      await t.service.pullAction([key], 'disable');
      return diff(...args);
    };
    await t.service.rerun({ repo: 'time/app', number: 7 });
    await t.drainManual();
    assert.deepEqual([t.lastRound().headSha, t.lastRound().trigger, t.lastRound().status], [SHA2, 'manual', 'pending']);
  } finally {
    t.cleanup();
  }
});

test('agentes mal configurados espaçam as tentativas, reaproveitam a rodada e voltam ao normal depois de um acerto', async () => {
  const t = setup();
  try {
    t.behavior.fail.claude = t.behavior.fail.codex = new AgentError('model', 'Modelo não existe');
    for (let i = 0; i < 12; i++) {
      await t.cycle();
      t.tick(5 * 60_000);
    }
    assert.equal(t.rounds().length, 1);
    assert.equal(t.lastRound().status, 'cancelled');
    assert.equal(t.calls.length, 8);
    t.behavior.fail = {};
    t.tick(6 * 3_600_000);
    await t.cycle();
    assert.equal(t.rounds().length, 1);
    assert.deepEqual([t.lastRound().status, t.lastRound().error], ['pending', null]);
    const [agent] = t.store.settings().agents;
    t.service.agents.onAgentFailure(agent!, new AgentError('model', 'Modelo não existe'));
    assert.equal(t.store.agentCooldowns().get(agent!.id)!.until, new Date(t.now().getTime() + 5 * 60_000).toISOString());
    await t.service.agents.rediscoverAgents();
    assert.equal(t.store.agentCooldowns().size, 0);
  } finally {
    t.cleanup();
  }
});

test('o teste de prompt mostra o motivo da falha do último agente', async () => {
  const t = setup();
  try {
    await t.service.agents.refreshAgents();
    t.behavior.fail.claude = new AgentError('model', 'Modelo xpto não existe');
    t.behavior.fail.codex = new AgentError('auth', 'Faça login no Codex');
    const order = t.store.settings().agents.map((a) => a.provider);
    const result = await t.service.trials.testPrompt('review', 'Revise a PR.');
    assert.equal(result.ok, false);
    assert.equal(result.message, order.at(-1) === 'codex' ? 'Faça login no Codex' : 'Modelo xpto não existe');
  } finally {
    t.cleanup();
  }
});
