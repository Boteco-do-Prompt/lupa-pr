import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../src/service/store.ts';
import { diffWith, otherFileDiff, rebasedDiff, setup, SHA1, SHA2, SHA3 } from './hub.ts';
import { sampleDiff } from './fixtures.ts';

const KEY = 'time/app#7';
const two = () =>
  setup({
    pulls: [
      { repo: 'time/app', number: 7, head: SHA1, author: 'outra', state: 'open', labels: [] },
      { repo: 'time/app', number: 8, head: SHA1, author: 'outra', state: 'open', labels: [] },
    ],
    requested: ['time/app#7', 'time/app#8'],
  });

test('cenário 1: PR ignorada não volta à fila na sincronização nem depois de reiniciar, e nada muda no GitHub', async () => {
  const t = two();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    assert.deepEqual(t.store.queueEntries().map((e) => e.key).sort(), [KEY, 'time/app#8']);
    const [result] = await t.service.pullAction(['time/app#8'], 'ignore');
    assert.equal(result!.ok, true);
    assert.deepEqual(t.store.queueEntries().map((e) => e.key), [KEY]);
    assert.equal(t.store.pull('time/app#8')!.eligibility.code, 'ignored');
    await t.sync();
    assert.deepEqual(t.store.queueEntries().map((e) => e.key), [KEY], 'a sincronização não devolve a PR ignorada');
    t.store.saveSettings({ paused: false });
    await t.cycle();
    assert.deepEqual(t.rounds().map((r) => r.number), [7]);
    t.restart();
    await t.cycle();
    assert.equal(t.store.pull('time/app#8')!.ignored, true, 'continua ignorada depois de reiniciar');
    assert.equal(t.rounds('time/app#8').length, 0);
    assert.equal(t.hub.calls.filter((c) => /\/reviews$/.test(c)).length, 0, 'ignorar não escreve nada no GitHub');
    assert.equal(t.store.listPulls({ page: 1, pageSize: 25 }).rows.some((r) => r.key === 'time/app#8'), false, 'ignorada some da lista padrão');
    assert.equal(t.store.listPulls({ page: 1, pageSize: 25, filters: { situation: 'ignored' } }).total, 1);
    await t.service.pullAction(['time/app#8'], 'restore');
    assert.ok(t.store.queueEntry('time/app#8'), 'restaurar devolve à fila');
    await t.service.pullAction(['time/app#8'], 'ignore');
    await assert.rejects(t.service.rerun({ repo: 'time/app', number: 8 }), /ignorada/);
  } finally {
    t.cleanup();
  }
});

test('cenário 2: PR com revisão automática desabilitada não roda sozinha, mas aceita pedido manual', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    await t.service.pullAction([KEY], 'disable');
    t.store.saveSettings({ paused: false });
    await t.cycle();
    assert.equal(t.rounds().length, 0);
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'disabled');
    assert.match(t.store.pull(KEY)!.eligibility.message, /Revisar agora/);
    await t.service.pullAction([KEY], 'review');
    await t.cycle();
    const [round] = t.rounds();
    assert.equal(round?.trigger, 'manual');
    assert.equal(t.store.pull(KEY)!.disabled, true, 'o pedido manual não reabilita a automação');
  } finally {
    t.cleanup();
  }
});

test('cenário 3: prioridade alta passa na frente e mudar prioridade não interrompe a execução em andamento', async () => {
  const t = setup({
    pulls: [7, 8, 9].map((number) => ({ repo: 'time/app', number, head: SHA1, author: 'outra', state: 'open', labels: [] })),
    requested: ['time/app#7', 'time/app#8', 'time/app#9'],
  });
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    await t.service.pullAction(['time/app#9'], 'priority', 1);
    await t.service.pullAction(['time/app#7'], 'priority', -1);
    assert.deepEqual(t.store.listQueue({ page: 1, pageSize: 10 }).rows.map((r) => [r.number, r.position]), [[9, 1], [8, 2], [7, 3]]);
    let release!: () => void;
    t.behavior.gate = new Promise((resolve) => (release = resolve));
    const started = new Promise<void>((resolve) => (t.behavior.started = resolve));
    t.store.saveSettings({ paused: false });
    t.service.start();
    await started;
    assert.equal(t.service.status.current, 'time/app#9');
    await t.service.pullAction(['time/app#9'], 'priority', -1);
    await t.service.pullAction(['time/app#7'], 'priority', 1);
    t.behavior.started = null;
    release();
    t.behavior.gate = null;
    await t.waitIdle(() => t.rounds().length === 3);
    await t.service.stop();
    const order = t.rounds().map((r) => r.number).reverse();
    assert.deepEqual(order, [9, 7, 8]);
    assert.equal(t.rounds('time/app#9')[0]!.status, 'pending', 'a execução que já tinha começado terminou');
  } finally {
    t.cleanup();
  }
});

test('encerrar o app no meio de uma revisão devolve a PR para a fila; cancelar antes de encerrar não', async () => {
  const t = two();
  const startReview = async () => {
    t.behavior.gate = new Promise(() => undefined);
    const started = new Promise<void>((resolve) => (t.behavior.started = resolve));
    t.service.start();
    await started;
  };
  try {
    await t.cycle();
    assert.equal(t.rounds(KEY)[0]!.status, 'pending', 'já existe uma revisão concluída antes da interrompida');
    t.store.saveSettings({ paused: true });
    await t.service.pullAction([KEY], 'full-review');
    await startReview();
    await t.service.stop();
    assert.equal(t.lastRound().status, 'cancelled');
    assert.equal(t.lastRound().error, 'Interrompida ao fechar o aplicativo.');
    const entry = t.store.queueEntry(KEY);
    assert.deepEqual([entry?.manual, entry?.full, entry?.startedAt], [true, true, null], 'o pedido manual continua na fila, como foi feito');
    t.restart();
    await startReview();
    t.service.cancel(KEY);
    await t.service.stop();
    assert.equal(t.store.queueEntry(KEY), null, 'o cancelamento do usuário continua valendo');
    assert.equal(t.lastRound().error, 'Cancelada por você.');
  } finally {
    t.cleanup();
  }
});

test('encerrar durante a busca ou antes de a revisão começar não registra falha nem perde o pedido manual', async () => {
  const t = two();
  let quit = () => undefined as void;
  const startUntilQuit = async () => {
    const asked = new Promise<void>((resolve) => (quit = resolve));
    t.service.start();
    await asked;
    await t.service.stop();
  };
  const stopping = () => {
    void t.service.stop();
    quit();
  };
  const failures = () => t.store.listLogs({ page: 1, pageSize: 100 }).rows.filter((l) => l.level !== 'info').map((l) => l.message);
  try {
    t.hub.failSearch = () => (stopping(), true);
    await startUntilQuit();
    assert.equal(t.hub.queries.length, 1, 'para na busca interrompida');
    assert.deepEqual(failures(), []);
    t.hub.failSearch = () => false;
    t.store.saveSettings({ paused: true });
    await t.sync();
    await t.service.pullAction([KEY], 'full-review');
    for (const failure of [null, 'gh: interrompido']) {
      t.hub.failApi = (path) => (path.endsWith('/pulls/7') ? (stopping(), failure) : null);
      await startUntilQuit();
      assert.equal(t.calls.length, 0, 'nenhum agente é chamado depois do pedido de saída');
      const entry = t.store.queueEntry(KEY);
      assert.deepEqual([entry?.manual, entry?.full, entry?.startedAt, entry?.notBefore], [true, true, null, null]);
    }
    assert.deepEqual(failures(), []);
  } finally {
    t.cleanup();
  }
});

test('cenários 4 e 6: sem alteração efetiva (rebase, commit vazio, merge da base) não revisa de novo', async () => {
  const t = setup();
  try {
    await t.cycle();
    assert.equal(t.rounds().length, 1);
    await t.cycle();
    assert.equal(t.rounds().length, 1, 'mesmo commit não roda duas vezes');
    t.hub.pulls[0]!.head = SHA2;
    t.hub.diffs[SHA2] = rebasedDiff;
    await t.cycle();
    assert.equal(t.rounds().length, 1, 'rebase que só muda contexto e números de linha não conta');
    const pull = t.store.pull(KEY)!;
    assert.equal(pull.eligibility.code, 'analyzed');
    assert.deepEqual([t.lastRound().status, t.lastRound().headSha, t.lastRound().outdated], ['pending', SHA2, false], 'a rodada pendente acompanha o commit');
    t.hub.pulls[0]!.head = SHA3;
    t.hub.diffs[SHA3] = sampleDiff;
    await t.cycle();
    assert.equal(t.rounds().length, 1, 'commit vazio também não conta');
    assert.equal(t.store.queueEntries().length, 0);
  } finally {
    t.cleanup();
  }
});

test('cenário 5: commit novo com mudança relevante torna a PR elegível e a revisão foca no que mudou', async () => {
  const t = setup({ diffs: { [SHA2]: otherFileDiff } });
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    await t.cycle();
    t.hub.pulls[0]!.head = SHA2;
    t.hub.requested = [];
    t.behavior.findings = [];
    await t.cycle();
    assert.equal(t.rounds().length, 2);
    const round = t.lastRound();
    assert.equal(round.scope, 'incremental');
    assert.deepEqual(round.scopeFiles, ['src/cart.ts']);
    assert.equal(round.baseSha, SHA1);
    const prompt = t.calls.at(-1)!.prompt;
    assert.match(prompt, /## Revisão incremental/);
    assert.match(prompt, /Trechos novos desde a última revisão:\n- src\/cart\.ts: linhas 10-13/);
    assert.match(prompt, /Arquivos da PR sem mudanças desde a última revisão \(fora do diff\):\n- src\/price\.ts/);
    assert.doesNotMatch(prompt.split('Diff (o número à esquerda é a linha no arquivo novo):')[1]!.split('DADOS>>>')[0]!, /src\/price\.ts/);
    assert.equal(round.decision, 'REQUEST_CHANGES', 'o bloqueante antigo continua valendo: o arquivo dele não mudou');
    assert.match(round.body, /Ainda pendentes da revisão anterior/);
    assert.ok(round.steps.some((s) => /Escopo incremental/.test(s.label)));
  } finally {
    t.cleanup();
  }
});

test('cenário 7: revisões manuais no GitHub são reconhecidas; comentário simples e revisão descartada não contam', async () => {
  const at = '2026-12-16T11:00:00Z';
  const t = setup({
    reviews: {
      [KEY]: [
        { id: 1, user: 'outra-pessoa', state: 'APPROVED', commit: SHA1, at, body: '' },
        { id: 2, user: 'eu', state: 'COMMENTED', commit: SHA1, at, body: '' },
      ],
    },
  });
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'eligible', 'comentário sem corpo não é revisão formal');
    t.hub.reviews[KEY]!.push({ id: 3, user: 'eu', state: 'DISMISSED', commit: SHA1, at, body: 'x' });
    t.tick(31 * 60_000);
    await t.sync();
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'eligible', 'revisão descartada não conta');
    t.hub.reviews[KEY]!.push({ id: 4, user: 'eu', state: 'CHANGES_REQUESTED', commit: SHA1, at: '2026-12-16T12:10:00Z', body: 'Arrume o total.' });
    t.tick(31 * 60_000);
    t.store.saveSettings({ paused: false });
    await t.cycle();
    assert.equal(t.rounds().length, 0, 'você já revisou este commit no GitHub');
    const pull = t.store.pull(KEY)!;
    assert.equal(pull.eligibility.code, 'reviewed');
    assert.match(pull.eligibility.message, /no GitHub/);
    assert.equal(pull.reviewedBy, 'github');
    assert.equal(t.store.listHistory({ page: 1, pageSize: 10, filters: { pr: KEY } }).total, 3, 'só as revisões da sua conta ficam guardadas');

    t.hub.pulls[0]!.head = SHA2;
    t.hub.requested = [];
    await t.cycle();
    assert.equal(t.rounds().length, 0, 'acompanhamento: commit novo sem mudança efetiva não revisa');
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'no-changes');
    assert.ok(t.hub.calls.some((c) => c.includes(`/compare/main...${SHA1}`)), 'a base da revisão manual vem da comparação do GitHub');

    t.hub.pulls[0]!.head = SHA3;
    t.hub.diffs[SHA3] = diffWith('// corrige');
    t.behavior.findings = [];
    await t.cycle();
    const round = t.lastRound();
    assert.equal(round.scope, 'incremental');
    assert.equal(round.decision, 'COMMENT', 'não aprova por cima de um pedido de mudanças manual');
    assert.match(round.notes.join(' '), /revisão manual pediu mudanças/);
  } finally {
    t.cleanup();
  }
});

test('cenários 10 e 11: critérios de descoberta são respeitados e PR achada por vários critérios aparece uma vez', async () => {
  const t = setup({
    pulls: [
      { repo: 'time/app', number: 7, head: SHA1, author: 'outra', state: 'open', labels: [] },
      { repo: 'time/app', number: 8, head: SHA1, author: 'outra', state: 'open', labels: [] },
      { repo: 'time/app', number: 9, head: SHA1, author: 'outra', state: 'open', labels: ['wip'] },
      { repo: 'outra-org/lib', number: 3, head: SHA1, author: 'outra', state: 'open', labels: [] },
      { repo: 'time/app', number: 10, head: SHA1, author: 'outra', state: 'open', labels: [], draft: true },
    ],
    requested: ['time/app#7'],
    team: ['time/app#8'],
    mentioned: ['time/app#7', 'time/app#9', 'outra-org/lib#3'],
    assigned: ['time/app#7', 'time/app#10'],
  });
  try {
    const discovery = { ...t.store.settings().discovery, team: false, mentioned: true, assigned: true, excludeLabels: ['wip'], orgs: ['time'] };
    t.store.saveSettings({ paused: true, discovery });
    await t.sync();
    assert.ok(t.hub.queries.some((q) => q.includes('user-review-requested:@me')));
    assert.ok(!t.hub.queries.some((q) => / review-requested:@me/.test(q)), 'pedido à equipe desligado não é consultado');
    assert.ok(t.hub.queries.every((q) => q.includes('-label:wip') && q.includes('org:time') && q.includes('draft:false')));
    const pulls = t.store.listPulls({ page: 1, pageSize: 25 }).rows;
    assert.deepEqual(pulls.map((p) => p.key), [KEY], 'equipe, label excluída, outra organização e rascunho ficam de fora');
    assert.deepEqual(pulls[0]!.sources.sort(), ['assigned', 'direct', 'mentioned']);
    assert.equal(t.store.queueEntries().length, 1, 'sem duplicata na fila');
    t.store.saveSettings({ paused: false });
    await t.cycle();
    assert.equal(t.rounds().length, 1, 'uma revisão só');

    t.store.saveSettings({ paused: true });
    t.service.updateSettings({ discovery: { ...discovery, team: true, direct: false, mentioned: false, assigned: false } });
    await t.sync();
    assert.deepEqual(t.store.pull(KEY)!.sources, ['follow-up'], 'com uma rodada esperando aprovação, a PR continua acompanhada');
    t.service.rounds.discard(t.lastRound().id);
    await t.sync();
    assert.deepEqual(t.store.pull('time/app#8')!.sources, ['team'], 'só pedido à equipe');
    assert.deepEqual(t.store.pull(KEY)!.sources, [], 'pedido direto não conta como pedido à equipe');
    t.service.updateSettings({ discovery: { ...discovery, direct: false, team: false, mentioned: false, assigned: false, followUp: false } });
    await t.sync();
    assert.equal(t.store.pull('time/app#8')!.eligibility.code, 'not-matched');
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'analyzed', 'commit já revisado continua em dia mesmo fora dos critérios');
    assert.equal(t.store.queueEntries().length, 0, 'quem deixa de atender aos critérios sai da fila');
    assert.equal(t.rounds().length, 1, 'mudar critérios não apaga histórico');
  } finally {
    t.cleanup();
  }
});

test('uma busca que falha não derruba as outras nem tira PRs da fila', async () => {
  const t = setup({ mentioned: ['time/app#7'] });
  try {
    t.store.saveSettings({ paused: true, discovery: { ...t.store.settings().discovery, mentioned: true } });
    await t.sync();
    assert.deepEqual(t.store.pull(KEY)!.sources.sort(), ['direct', 'mentioned']);
    t.hub.failSearch = (q) => q.includes('mentions:@me');
    await t.sync();
    assert.deepEqual(t.store.pull(KEY)!.sources.sort(), ['direct', 'mentioned'], 'mantém a origem da busca que falhou');
    assert.ok(t.store.queueEntry(KEY));
    assert.ok(t.store.listLogs({ page: 1, pageSize: 10, search: 'falhou' }).total >= 1);
  } finally {
    t.cleanup();
  }
});

test('prévia dos critérios mostra consultas, contagens e por que cada PR ficaria de fora', async () => {
  const t = setup({
    pulls: [
      { repo: 'time/app', number: 7, head: SHA1, author: 'outra', state: 'open', labels: [] },
      { repo: 'time/app', number: 9, head: SHA1, author: 'bot', state: 'open', labels: [] },
    ],
    requested: ['time/app#7', 'time/app#9'],
  });
  try {
    const preview = await t.service.previewDiscovery({ excludeAuthors: ['bot'] });
    assert.ok(preview.queries.length >= 2);
    assert.deepEqual(preview.pulls.map((p) => [p.key, p.excluded ? 'fora' : 'dentro']), [
      ['time/app#7', 'dentro'],
      ['time/app#9', 'fora'],
    ]);
    assert.match(preview.pulls[1]!.excluded!, /autores ignorados/);
    assert.ok(preview.summary.some((l) => /Ignora PRs destes autores: bot/.test(l)));
    assert.equal(t.store.settings().discovery.excludeAuthors.length, 0, 'a prévia não salva nada');
    const plan = t.service.discoveryPlan({ mentioned: true });
    assert.ok(plan.queries.some((q) => q.source === 'mentioned'));
  } finally {
    t.cleanup();
  }
});

test('cenário 12: cada escopo de limpeza remove só o que promete', async () => {
  const t = two();
  try {
    t.store.saveSettings({ publishMode: 'auto', theme: 'dark', paused: false });
    await t.cycle();
    await t.service.pullAction(['time/app#8'], 'ignore');
    const before = t.store.storage.stats();
    assert.ok(before.rounds === 2 && before.posted > 0 && before.githubReviews > 0 && before.snapshots > 0);

    const cache = await t.service.clearData('cache');
    assert.ok(cache.removed > 0);
    assert.equal(t.store.storage.stats().snapshots, 0);
    assert.equal(t.store.storage.stats().rounds, 2, 'cache não toca no histórico');

    await t.service.clearData('history');
    let stats = t.store.storage.stats();
    assert.equal(stats.rounds, 0);
    assert.equal(stats.findings, 0);
    assert.ok(stats.posted > 0, 'sem a opção, as marcas do que já foi publicado ficam para não repetir comentários');
    assert.equal(t.store.pull('time/app#8')!.ignored, true, 'preferências por PR ficam');
    await t.service.clearData('history', { forgetPosted: true });
    assert.equal(t.store.storage.stats().posted, 0);

    await t.service.clearData('synced');
    stats = t.store.storage.stats();
    assert.equal(stats.githubReviews, 0);
    assert.ok(t.store.pull('time/app#8'), 'PR com preferência fica');

    t.store.saveSettings({ paused: true });
    await t.service.clearData('settings');
    const settings = t.store.settings();
    assert.equal(settings.theme, 'system');
    assert.equal(settings.publishMode, 'review');
    assert.equal(settings.paused, true, 'restaurar o padrão não despausa o serviço');

    t.store.log('warn', 'antes');
    await t.service.clearData('factory');
    stats = t.store.storage.stats();
    assert.equal(t.store.listLogs({ page: 1, pageSize: 100 }).rows.some((l) => l.message === 'antes'), false, 'o registro anterior some');
    assert.deepEqual([stats.pulls, stats.rounds, stats.queue, stats.posted, stats.repos, stats.githubReviews, stats.snapshots, stats.customPrompts, stats.focuses], [0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(stats.prompts, 18, 'os prompts e focos originais voltam');
    assert.equal(t.store.settings().paused, true, 'depois de apagar tudo o serviço fica pausado');
    assert.equal(t.service.state().status.state, 'paused');
  } finally {
    t.cleanup();
  }
});

test('cenário 13: dados apagados não reaparecem depois de sincronizar ou reiniciar', async () => {
  const t = two();
  try {
    await t.cycle();
    assert.equal(t.rounds().length, 2);
    await t.service.clearData('history');
    await t.cycle();
    assert.equal(t.rounds().length, 0, 'a sincronização não recria as rodadas dos mesmos commits');
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'analyzed');
    t.restart();
    await t.cycle();
    assert.equal(t.rounds().length, 0, 'nem depois de reiniciar');

    await t.service.clearData('queue');
    t.hub.diffs[SHA2] = diffWith('// novo');
    t.hub.pulls[0]!.head = SHA2;
    await t.cycle();
    assert.equal(t.rounds().length, 1, 'commit novo continua sendo revisado normalmente');

    await t.service.clearData('factory');
    t.restart();
    t.service.start();
    await new Promise((r) => setTimeout(r, 30));
    await t.service.stop();
    const stats = t.store.storage.stats();
    assert.deepEqual([stats.pulls, stats.rounds], [0, 0], 'pausado depois do reset: nada volta sozinho');
  } finally {
    t.cleanup();
  }
});

test('cenário 14: ações da fila — cancelar pendente, cancelar em andamento, revisão completa e ações em lote', async () => {
  const t = two();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    assert.equal(t.service.cancel('time/app#8'), 'Removida da fila.');
    assert.equal(t.store.pull('time/app#8')!.eligibility.code, 'cancelled');
    await t.sync();
    assert.equal(t.store.queueEntry('time/app#8'), null, 'cancelada neste commit não volta sozinha');
    assert.throws(() => t.service.cancel('time/app#8'), /não está na fila/);

    let release!: () => void;
    t.behavior.gate = new Promise((resolve) => (release = resolve));
    const started = new Promise<void>((resolve) => (t.behavior.started = resolve));
    t.store.saveSettings({ paused: false });
    t.service.start();
    await started;
    assert.match(t.service.cancel(KEY), /Cancelando/);
    await t.waitIdle(() => t.rounds().length === 1);
    await t.service.stop();
    release();
    t.behavior.gate = null;
    const cancelled = t.lastRound();
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.error, 'Cancelada por você.');
    assert.ok(cancelled.steps.some((s) => s.label === 'Cancelada por você.'));
    await t.cycle();
    assert.equal(t.rounds().length, 1, 'cancelada não volta sozinha e não conta como falha');
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'cancelled');

    const results = await t.service.pullAction([KEY, 'time/app#8', 'nao/existe#1'], 'full-review');
    assert.deepEqual(results.map((r) => r.ok), [true, true, false]);
    await t.drainManual();
    const manual = t.rounds().filter((r) => r.trigger === 'manual');
    assert.equal(manual.length, 2);
    assert.ok(manual.every((r) => r.scope === 'full'));
  } finally {
    t.cleanup();
  }
});

test('falhas: nova tentativa com espera crescente e no máximo três por commit', async () => {
  const t = setup();
  try {
    const { AgentError } = await import('../src/service/agents.ts');
    t.behavior.fail.claude = new AgentError('other', 'quebrou');
    t.behavior.fail.codex = new AgentError('other', 'quebrou');
    await t.cycle();
    assert.equal(t.lastRound().status, 'failed');
    const entry = t.store.queueEntry(KEY)!;
    assert.ok(entry.notBefore && Date.parse(entry.notBefore) > t.now().getTime(), 'a fila espera antes de tentar de novo');
    await t.cycle();
    assert.equal(t.rounds().length, 1, 'não tenta antes da hora');
    t.tick(6 * 60_000);
    await t.cycle();
    t.tick(11 * 60_000);
    await t.cycle();
    assert.equal(t.rounds().length, 3);
    t.tick(60 * 60_000);
    await t.cycle();
    assert.equal(t.rounds().length, 3);
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'failed');
    delete t.behavior.fail.claude;
    assert.match(t.lastRound().pullReason!, /Falhou 3 vezes neste commit/);
    await t.service.pullAction([KEY], 'review');
    await t.drainManual();
    assert.equal(t.lastRound().status, 'pending', '“Revisar agora” tenta de novo depois do limite');
  } finally {
    t.cleanup();
  }
});

test('rodada pendente antiga é descartada quando uma mais nova termina e a fila sobrevive a reinício', async () => {
  const t = setup();
  try {
    await t.cycle();
    const first = t.lastRound();
    t.hub.diffs[SHA2] = diffWith('// muda');
    t.hub.pulls[0]!.head = SHA2;
    await t.cycle();
    assert.equal(t.store.round(first.id)!.status, 'discarded');
    assert.match(t.store.round(first.id)!.notes.join(' '), /rodada mais nova/);
    assert.deepEqual(t.store.round(first.id)!.newer, { id: t.lastRound().id, seq: 2 });
    assert.equal(t.lastRound().newer, null);

    t.store.saveSettings({ paused: true });
    t.hub.diffs[SHA3] = diffWith('// muda de novo');
    t.hub.pulls[0]!.head = SHA3;
    await t.sync();
    assert.ok(t.store.queueEntry(KEY));
    t.restart();
    assert.ok(t.store.queueEntry(KEY), 'a fila fica no banco');
  } finally {
    t.cleanup();
  }
});

test('rodada interrompida ao fechar vira cancelada e a fila volta a esperar', () => {
  const t = setup();
  try {
    t.store.upsertPull({
      repo: 'time/app', number: 7, title: 'x', body: '', author: 'outra', url: '', headSha: SHA1, headRef: 'f', baseRef: 'main', baseSha: '', draft: false, open: true,
      merged: false, labels: [], additions: null, deletions: null, changedFiles: null, commits: null, createdAt: null, updatedAt: null,
    });
    t.store.enqueue(KEY, SHA1);
    t.store.markQueueStarted(KEY, true);
    const id = t.store.startRound(KEY, SHA1);
    t.store.close();
    const reopened = new Store(t.file, t.now);
    assert.equal(reopened.round(id)!.status, 'cancelled');
    assert.equal(reopened.queueEntry(KEY)!.startedAt, null);
    reopened.close();
    t.store = new Store(t.file, t.now);
  } finally {
    t.cleanup();
  }
});

test('agentes: detecção em paralelo e única, caminho manual validado e diagnóstico sem segredos', async () => {
  const t = setup();
  try {
    let calls = 0;
    const service = t.service.agents as unknown as { detect: () => Promise<unknown>; detected: unknown[] };
    const original = service.detect;
    service.detect = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return original();
    };
    service.detected = [];
    await Promise.all([t.service.agents.refreshAgents(), t.service.agents.refreshAgents(), t.service.agents.refreshAgents()]);
    assert.equal(calls, 1, 'chamadas simultâneas compartilham a mesma detecção');
    const infos = t.service.agents.agentInfos();
    assert.deepEqual(infos.map((a) => [a.id, a.status, a.active]), [
      ['claude', 'available', true],
      ['codex', 'available', false],
    ]);
    assert.deepEqual(t.service.agents.providerInfos().map((p) => [p.id, p.status, p.ready]), [
      ['claude', 'available', true],
      ['codex', 'available', true],
      ['ollama', 'missing', false],
    ]);
    await assert.rejects(t.service.agents.setProviderPath('claude', 'relativo/claude'), /caminho completo/);
    await assert.rejects(t.service.agents.setProviderPath('claude', '/nao/existe/claude'), /não existe/);
    t.service.agents.setDefaultAgent('codex');
    assert.equal(t.service.agents.agentInfos()[0]!.id, 'codex');
    const diag = t.service.agents.providerDiagnostics('claude');
    assert.ok(diag.checks.some((c) => c.label === 'Executável' && c.ok === true));
    assert.doesNotMatch(JSON.stringify(diag), /gho_|sk-/);
  } finally {
    t.cleanup();
  }
});

test('conta: escopos do token e limites da API sem expor o token', async () => {
  const t = setup();
  try {
    const details = await t.service.githubDetails();
    assert.deepEqual(details.scopes, ['gist', 'read:org', 'repo']);
    assert.deepEqual(details.rate.map((r) => r.resource), ['core', 'search']);
    assert.doesNotMatch(JSON.stringify(details), /gho_/);
  } finally {
    t.cleanup();
  }
});

test('acompanhamento entra já no primeiro ciclo: depois da migração e depois de uma revisão manual no GitHub', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    await t.cycle();
    t.store.db.prepare('update prs set baseline = null').run();
    t.hub.requested = [];
    await t.cycle();
    assert.deepEqual(t.store.facts(KEY)!.sources, ['follow-up'], 'sem a base em cache, o acompanhamento usa as rodadas e revisões guardadas');
    assert.equal(t.store.pull(KEY)!.eligibility.code, 'reviewed');
  } finally {
    t.cleanup();
  }
  const m = setup();
  try {
    await m.cycle();
    m.store.db.prepare("update rounds set status = 'discarded'").run();
    m.hub.reviews[KEY] = [{ id: 501, user: 'eu', state: 'CHANGES_REQUESTED', commit: SHA1, at: '2026-12-16T12:30:00Z', body: 'Precisa ajustar.' }];
    m.hub.requested = [];
    m.tick(60 * 60_000);
    await m.cycle();
    assert.deepEqual(m.store.facts(KEY)!.sources, ['follow-up'], 'a revisão manual lida ao reler a PR já liga o acompanhamento no mesmo ciclo');
    assert.notEqual(m.store.pull(KEY)!.eligibility.code, 'not-matched');
  } finally {
    m.cleanup();
  }
});

test('erros da interface vão para o registro de atividade sem segredos e sem repetir', () => {
  const t = setup();
  try {
    t.service.reportUiError('Falhou ao copiar: token=gho_abcdefghijklmnopqrstuvwxyz para eu@exemplo.com');
    t.service.reportUiError('Falhou ao copiar: token=gho_abcdefghijklmnopqrstuvwxyz para eu@exemplo.com');
    t.service.reportUiError('   ');
    const errors = t.store.listLogs({ page: 1, pageSize: 10, filters: { level: 'error' } }).rows;
    assert.equal(errors.length, 1);
    assert.match(errors[0]!.message, /^Interface: Falhou ao copiar/);
    assert.doesNotMatch(errors[0]!.message, /gho_|eu@exemplo\.com/);
    t.tick(61_000);
    t.service.reportUiError('Falhou ao copiar: token=gho_abcdefghijklmnopqrstuvwxyz para eu@exemplo.com');
    assert.equal(t.store.listLogs({ page: 1, pageSize: 10, filters: { level: 'error' } }).rows.length, 2);
  } finally {
    t.cleanup();
  }
});

test('GitHub falhando com pedido manual na fila não vira laço: espera crescente e o erro entra uma vez no registro', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    t.hub.failApi = (path) => (path === 'user' ? 'error connecting to api.github.com' : null);
    await t.service.pullAction([KEY], 'review');
    const userCalls = () => t.hub.calls.filter((p) => p === 'user').length;
    const before = userCalls();
    t.service.start();
    await new Promise((r) => setTimeout(r, 300));
    const calls = userCalls() - before;
    assert.ok(calls <= 2, `a conta é consultada ao iniciar e no ciclo, não sem parar (${calls} chamadas)`);
    assert.equal(t.service.status.state, 'error');
    const wait = () => Date.parse(t.service.status.nextCheck!) - t.now().getTime();
    assert.equal(wait(), 30_000);
    await t.service['tick']();
    assert.equal(wait(), 60_000, 'a espera dobra a cada falha seguida');
    const errors = t.store.listLogs({ page: 1, pageSize: 10, filters: { level: 'error' } }).rows;
    assert.equal(errors.length, 1, 'o mesmo erro não se repete no registro a cada tentativa');
    t.hub.failApi = () => null;
    await t.service['tick']();
    assert.equal(t.store.queueEntries().length, 0, 'quando o GitHub volta, o pedido manual roda');
    assert.equal(t.rounds().length, 1);
  } finally {
    t.cleanup();
  }
});

test('gh sem login vira GitHub desconectado, sem mandar para o terminal, e volta sozinho quando a conta aparece', async () => {
  const t = setup();
  try {
    t.hub.failApi = (path) => (path === 'user' ? 'To get started with GitHub CLI, please run:  gh auth login' : null);
    await t.cycle();
    assert.equal(t.service.status.state, 'disconnected');
    assert.equal(t.service.status.message, 'GitHub sem login. Conecte a sua conta em Conta GitHub.');
    assert.equal(t.service.state().github.state, 'logged-out');
    t.hub.failApi = () => null;
    await t.cycle();
    assert.equal(t.service.status.state, 'idle');
    assert.equal(t.service.state().github.state, 'connected');
    assert.equal(t.rounds().length, 1);
  } finally {
    t.cleanup();
  }
});

test('gh antigo demais aparece como erro no Painel em vez de só no registro', async () => {
  const t = setup();
  try {
    t.hub.failApi = (path) => (path.includes('/reviews') ? 'unknown flag: --jq\n\nUsage:  gh api <endpoint> [flags]' : null);
    await t.cycle();
    assert.equal(t.service.status.state, 'error');
    assert.match(t.service.status.message, /gh.* é antigo demais\. Atualize o gh para a versão 2\.45/);
    assert.equal(t.rounds().length, 0);
  } finally {
    t.cleanup();
  }
});

test('falha ao reler a PR de um pedido manual espera 5 minutos em vez de tentar de novo na hora', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    t.hub.failApi = (path) => (path === 'repos/time/app/pulls/7' ? 'HTTP 502: Bad Gateway' : null);
    await t.service.pullAction([KEY], 'review');
    const pullCalls = () => t.hub.calls.filter((p) => p === 'repos/time/app/pulls/7').length;
    const before = pullCalls();
    t.service.start();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(pullCalls() - before, 1);
    const entry = t.store.queueEntry(KEY)!;
    assert.equal(entry.manual, true);
    assert.match(entry.note ?? '', /Falha ao consultar a PR/);
    assert.equal(Date.parse(entry.notBefore!) - t.now().getTime(), 5 * 60_000);
    assert.equal(Date.parse(t.service.status.nextCheck!) - t.now().getTime(), 5 * 60_000, 'mesmo pausado, acorda quando a espera acaba');
    t.hub.failApi = () => null;
    t.tick(5 * 60_000);
    await t.service['tick']();
    assert.equal(t.store.queueEntries().length, 0);
    assert.equal(t.rounds().length, 1);
  } finally {
    t.cleanup();
  }
});
