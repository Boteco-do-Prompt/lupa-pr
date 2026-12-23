import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentError } from '../src/service/agents.ts';
import { blocker, diffWith, setup, SHA1, SHA2 } from './hub.ts';

const KEY = 'time/app#7';
const all = { page: 1, pageSize: 50 };

const many = () =>
  setup({
    pulls: [
      { repo: 'time/app', number: 1, head: SHA1, author: 'ana', state: 'open', labels: ['backend', 'urgente'] },
      { repo: 'time/app', number: 2, head: SHA1, author: 'bia', state: 'open', labels: ['backend'] },
      { repo: 'time/web', number: 3, head: SHA1, author: 'ana', state: 'open', labels: ['frontend'] },
      { repo: 'time/web', number: 4, head: SHA1, author: 'caio', state: 'open', labels: [] },
    ],
    requested: ['time/app#1', 'time/app#2', 'time/web#3', 'time/web#4'],
  });

const counts = (facet: { value: string; count: number }[] | undefined) => Object.fromEntries((facet ?? []).map((f) => [f.value, f.count]));

test('situação: cada PR tem uma só, e a fila e a rodada pendente vêm antes dos critérios', async () => {
  const t = many();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    const situations = () => Object.fromEntries(t.store.listPulls(all).rows.map((p) => [p.number, p.situation]));
    assert.deepEqual(situations(), { 1: 'queued', 2: 'queued', 3: 'queued', 4: 'queued' });
    await t.service.pullAction(['time/app#1'], 'disable');
    await t.service.pullAction(['time/app#2'], 'ignore');
    await t.service.pullAction(['time/web#3'], 'cancel');
    assert.deepEqual(situations(), { 1: 'disabled', 3: 'cancelled', 4: 'queued' });
    assert.equal(t.store.pull('time/app#2')!.situation, 'ignored');
    t.store.saveSettings({ paused: false });
    await t.cycle();
    assert.equal(t.store.pull('time/web#4')!.situation, 'pending');
    await t.service.pullAction(['time/web#4'], 'disable');
    assert.equal(t.store.pull('time/web#4')!.situation, 'pending', 'rodada esperando você continua visível mesmo com a automação desligada');
    t.service.rounds.discard(t.lastRound().id);
    const discarded = t.store.pull('time/web#4')!;
    assert.deepEqual([discarded.situation, discarded.result], ['disabled', 'discarded']);
  } finally {
    t.cleanup();
  }
});

test('filtros com vários valores e contagens que ignoram o próprio filtro', async () => {
  const t = many();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    await t.service.pullAction(['time/app#2'], 'ignore');
    await t.service.pullAction(['time/web#4'], 'priority', 1);
    const base = t.store.listPulls(all);
    assert.equal(base.total, 3, 'ignoradas ficam ocultas');
    assert.deepEqual(counts(base.facets!.situation), { queued: 3, ignored: 1 }, 'mas a contagem mostra que existem');
    assert.deepEqual(counts(base.facets!.author), { ana: 2, caio: 1 });
    assert.deepEqual(counts(base.facets!.label), { backend: 1, urgente: 1, frontend: 1 });
    assert.deepEqual(counts(base.facets!.priority), { 0: 2, 1: 1 });
    assert.equal(base.rows[0]!.key, 'time/web#4', 'prioridade alta vem primeiro');

    const authors = t.store.listPulls({ ...all, filters: { author: ['ana', 'caio'] } });
    assert.equal(authors.total, 3);
    const one = t.store.listPulls({ ...all, filters: { author: 'ana', repo: ['time/web'] } });
    assert.deepEqual(one.rows.map((r) => r.number), [3]);
    assert.deepEqual(counts(one.facets!.author), { ana: 1, caio: 1 }, 'a contagem de autores respeita os outros filtros, não o próprio');
    assert.deepEqual(counts(one.facets!.repo), { 'time/app': 1, 'time/web': 1 });
    assert.equal(t.store.listPulls({ ...all, filters: { situation: ['ignored', 'queued'] } }).total, 4);
    assert.equal(t.store.listPulls({ ...all, filters: { label: ['urgente', 'frontend'] } }).total, 2);
    assert.equal(t.store.listPulls({ ...all, filters: { priority: '1' } }).total, 1);
    assert.equal(t.store.listPulls({ ...all, filters: { situation: `x') or 1=1 --` } }).total, 0);
    assert.equal(t.store.listPulls({ ...all, search: '#2' }).total, 0, 'busca também esconde as ocultas');
    assert.deepEqual(counts(t.store.listPulls({ ...all, search: '#2' }).facets!.situation), { ignored: 1 }, 'e a contagem permite avisar onde a PR está');
    assert.equal(t.store.listPulls({ page: 3, pageSize: 1 }).total, 3, 'o total não depende da página');
  } finally {
    t.cleanup();
  }
});

test('execuções e repositórios também trazem contagens por filtro', async () => {
  const t = many();
  try {
    await t.cycle();
    const rounds = t.store.listRounds(all);
    assert.equal(rounds.total, 4);
    assert.deepEqual(counts(rounds.facets!.status), { pending: 4 });
    assert.deepEqual(counts(rounds.facets!.agent), { 'Claude Code': 4 });
    assert.equal(t.store.listRounds({ ...all, filters: { repo: ['time/web'], status: ['pending', 'failed'] } }).total, 2);
    assert.equal(t.service.list('pending', { ...all, filters: { repo: 'time/app' } }).total, 2);
    t.service.setRepoOverrides('time/web', { publishMode: 'simulate' });
    t.service.setReposEnabled(['time/app'], false);
    const repos = t.store.listRepos(all, 'all');
    assert.deepEqual(counts(repos.facets!.enabled), { yes: 1, no: 1 });
    assert.deepEqual(counts(repos.facets!.custom), { yes: 1, no: 1 });
    assert.deepEqual(repos.rows.map((r) => [r.name, r.enabled, r.pulls, r.rounds]), [['time/app', false, 2, 2], ['time/web', true, 2, 2]]);
    assert.equal(t.store.listRepos({ ...all, filters: { custom: 'yes' } }, 'all').rows[0]!.name, 'time/web');
  } finally {
    t.cleanup();
  }
});

test('detalhe da PR: revisão que vale, apontamentos, falha e espera em uma consulta', async () => {
  const t = setup();
  try {
    assert.equal(t.service.pullDetail(KEY), null);
    await t.cycle();
    const first = t.service.pullDetail(KEY)!;
    assert.deepEqual([first.pull.situation, first.review?.status, first.findings.length, first.failure, first.pull.reviewOutdated], ['pending', 'pending', 1, null, false]);

    t.hub.pulls[0]!.head = SHA2;
    t.hub.diffs[SHA2] = diffWith('// novo');
    t.behavior.fail.claude = new AgentError('other', 'quebrou');
    t.behavior.fail.codex = new AgentError('other', 'quebrou também');
    await t.cycle();
    const failed = t.service.pullDetail(KEY)!;
    assert.equal(failed.pull.result, 'failed');
    assert.match(failed.failure!.error, /quebrou/);
    assert.equal(failed.review?.id, first.review?.id, 'a última revisão concluída continua à mão');
    assert.equal(failed.pull.reviewOutdated, true);
  } finally {
    t.cleanup();
  }
});

test('histórico da PR junta as rodadas do app e as suas revisões no GitHub, sem repetir a publicada', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    await t.cycle();
    t.hub.reviews[KEY]!.push({ id: 7, user: 'eu', state: 'COMMENTED', commit: SHA1, at: '2026-12-16T12:20:00Z', body: '' });
    t.tick(31 * 60_000);
    await t.cycle();
    const history = t.store.listHistory({ ...all, filters: { pr: KEY } });
    assert.deepEqual(history.rows.map((r) => r.kind), ['github', 'round']);
    assert.equal(history.total, 2);
    const [github, round] = history.rows;
    assert.ok(github?.kind === 'github' && github.counts === false, 'comentário sem corpo não vale como revisão');
    assert.ok(round?.kind === 'round' && round.dismissed === false && round.round.status === 'published');
    t.hub.reviews[KEY]![0]!.state = 'DISMISSED';
    t.tick(31 * 60_000);
    await t.cycle();
    const again = t.store.listHistory({ ...all, filters: { pr: KEY } }).rows.find((r) => r.kind === 'round');
    assert.ok(again?.kind === 'round' && again.dismissed, 'revisão descartada no GitHub fica marcada');
    assert.equal(t.store.listHistory({ ...all, filters: { pr: 'outra/pr#1' } }).total, 0);
  } finally {
    t.cleanup();
  }
});

test('sugestões vêm do banco e, sob demanda, do GitHub', async () => {
  const t = many();
  try {
    t.store.saveSettings({ paused: true });
    await t.sync();
    const local = t.service.suggestions();
    assert.deepEqual(local.orgs, [{ value: 'time', count: 4 }]);
    assert.deepEqual(local.repos, [{ value: 'time/app', count: 2, enabled: true }, { value: 'time/web', count: 2, enabled: true }]);
    assert.deepEqual(local.labels[0], { value: 'backend', count: 2 });
    assert.deepEqual(local.authors[0], { value: 'ana', count: 2 });
    assert.deepEqual(await t.service.loadSuggestions('orgs'), ['eu', 'time', 'outra-org']);
    assert.ok((await t.service.loadSuggestions('repos')).includes('time/outro'));
    assert.ok(!(await t.service.loadSuggestions('repos')).includes('time/velho'), 'arquivado não entra');
    assert.ok(!t.service.suggestions().repos.some((r) => r.value === 'time/outro'), 'só olhar as opções não acrescenta repositório à lista');
    assert.deepEqual(await t.service.loadSuggestions('labels', ['time/web']), ['backend', 'só-time/web']);
    assert.deepEqual(await t.service.loadSuggestions('authors'), ['eu', 'outra']);
    t.hub.failApi = (path) => (path.includes('time/app/labels') ? 'gh: Not Found (HTTP 404)' : null);
    assert.deepEqual(await t.service.loadSuggestions('labels', ['time/app', 'time/web']), ['backend', 'só-time/web'], 'um repositório com erro não derruba os outros');
    await assert.rejects(t.service.loadSuggestions('labels', ['time/app']));
    await assert.rejects(t.service.loadSuggestions('labels', ['semdono']));
  } finally {
    t.cleanup();
  }
});

test('apontamentos: busca no texto, filtros e contagens por severidade', async () => {
  const t = setup();
  try {
    t.behavior.findings = [{ ...blocker, line: 3, severity: 'major', title: 'Erro sem tratamento', body: 'A falha some.', suggestion: null }, blocker];
    await t.cycle();
    const id = t.lastRound().id;
    const list = (query = {}) => t.store.listFindings(id, { ...all, ...query });
    assert.deepEqual(counts(list().facets!.severity), { blocker: 1, major: 1 });
    assert.deepEqual(list().rows.map((f) => f.severity), ['blocker', 'major'], 'os mais graves vêm primeiro');
    const major = list({ filters: { severity: ['major'] } });
    assert.deepEqual([major.total, counts(major.facets!.severity)], [1, { blocker: 1, major: 1 }]);
    assert.deepEqual(list({ search: 'falha some' }).rows.map((f) => f.title), ['Erro sem tratamento']);
    assert.equal(list({ search: 'src/price.ts' }).total, 2);
    assert.equal(t.store.listFindings(id + 1, all).total, 0);
  } finally {
    t.cleanup();
  }
});

test('apagar rodadas antigas: a contagem mostrada antes é a mesma que sai', async () => {
  const t = many();
  try {
    await t.cycle();
    assert.equal(t.service.oldRounds(30), 0);
    t.tick(31 * 24 * 60 * 60_000);
    assert.equal(t.service.oldRounds(30), 4);
    assert.equal(t.service.oldRounds(90), 0);
    const result = await t.service.clearData('old-rounds', { days: 30 });
    assert.deepEqual([result.removed, result.message], [4, '4 rodadas antigas apagadas.']);
    assert.equal(t.store.listRounds(all).total, 0);
  } finally {
    t.cleanup();
  }
});

test('espaço por categoria soma o que cada grupo ocupa no banco', async () => {
  const t = many();
  try {
    await t.cycle();
    const stats = t.store.storage.stats();
    assert.ok(stats.groupBytes, 'o SQLite do Node traz o dbstat');
    const sum = Object.values(stats.groupBytes!).reduce((a, b) => a + b, 0);
    assert.ok(sum > 0 && sum <= stats.bytes + stats.walBytes);
    assert.ok(Object.values(stats.groupBytes!).every((v) => v > 0));
  } finally {
    t.cleanup();
  }
});

test('indicadores: falhas que precisam de você ficam separadas das pendentes', async () => {
  const t = setup();
  try {
    t.behavior.fail.claude = new AgentError('other', 'quebrou');
    t.behavior.fail.codex = new AgentError('other', 'quebrou');
    for (let i = 0; i < 3; i++) {
      await t.cycle();
      t.tick(60 * 60_000);
    }
    await t.cycle();
    assert.equal(t.store.pull(KEY)!.situation, 'failed');
    assert.deepEqual([t.store.overview().failing, t.store.overview().pending], [1, 0]);
  } finally {
    t.cleanup();
  }
});
