import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { detectProviders, redact } from '../src/service/agents.ts';
import { compareSnapshots, focusRanges, hasRelevantChange, restrictDiff, snapshotFromDiff, snapshotFromFiles } from '../src/service/diff.ts';
import { discoveryQueries, discoverySummary, excludedBy, mergeHits, type SearchHit } from '../src/service/discovery.ts';
import { evaluateEligibility, isFormalReview, latestBaseline, latestReference, needsFollowUp, type EligibilityInput, type RoundFact } from '../src/service/eligibility.ts';
import { CommandError, knownToolDirs, locateExecutable, type Runner } from '../src/service/process.ts';
import { defaultDiscovery, normalizeSettings } from '../src/service/settings.ts';
import { filesOf, otherFileDiff, rebasedDiff } from './hub.ts';
import { sampleDiff } from './fixtures.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

test('assinatura do diff: rebase, commit vazio e contexto não contam; mudança real e arquivo novo contam', () => {
  const base = snapshotFromDiff(sampleDiff);
  assert.equal(hasRelevantChange(compareSnapshots(base, snapshotFromDiff(sampleDiff))), false);
  assert.equal(hasRelevantChange(compareSnapshots(base, snapshotFromDiff(rebasedDiff))), false);
  const extra = compareSnapshots(base, snapshotFromDiff(otherFileDiff));
  assert.deepEqual(extra.added, ['src/cart.ts']);
  assert.deepEqual(extra.unchanged.sort(), ['package-lock.json', 'src/price.ts']);
  const changed = compareSnapshots(base, snapshotFromDiff(sampleDiff.replace('return value;', 'return value * 2;')));
  assert.deepEqual(changed.changed, ['src/price.ts']);
  const reverted = compareSnapshots(snapshotFromDiff(otherFileDiff), base);
  assert.deepEqual(reverted.removed, ['src/cart.ts'], 'reverter um arquivo só remove: não pede revisão');
  assert.equal(hasRelevantChange(reverted), false);
  const ignored = compareSnapshots(base, snapshotFromDiff(sampleDiff.replace('+{"a":2}', '+{"a":3}')), (p) => p === 'package-lock.json');
  assert.equal(hasRelevantChange(ignored), false, 'arquivos ignorados não disparam revisão');
});

test('assinatura do diff é a mesma vinda do gh pr diff e da comparação da API, inclusive binários e renomeações', () => {
  assert.deepEqual(snapshotFromFiles(filesOf(sampleDiff)), snapshotFromDiff(sampleDiff));
  const binary = ['diff --git a/logo.png b/logo.png', 'index 1234567..89abcde 100644', 'Binary files a/logo.png and b/logo.png differ', ''].join('\n');
  assert.deepEqual(snapshotFromDiff(binary), snapshotFromFiles([{ filename: 'logo.png', status: 'modified', sha: '89abcde' + '0'.repeat(33) }]));
  const renamed = ['diff --git a/a.ts b/b.ts', 'similarity index 100%', 'rename from a.ts', 'rename to b.ts', ''].join('\n');
  assert.deepEqual(snapshotFromDiff(renamed), snapshotFromFiles([{ filename: 'b.ts', status: 'renamed', previous_filename: 'a.ts', sha: 'f'.repeat(40) }]));
});

test('trechos novos e diff restrito ao que mudou', () => {
  const before = snapshotFromDiff(sampleDiff);
  assert.deepEqual(focusRanges(otherFileDiff, before, ['src/cart.ts']), { 'src/cart.ts': [{ start: 10, end: 13 }] });
  assert.deepEqual(focusRanges(otherFileDiff, before, ['src/price.ts']), {}, 'trecho já revisado não volta como novo');
  const restricted = restrictDiff(otherFileDiff, ['src/cart.ts']);
  assert.match(restricted, /src\/cart\.ts/);
  assert.doesNotMatch(restricted, /src\/price\.ts/);
});

const round = (over: Partial<RoundFact>): RoundFact => ({
  id: 1,
  seq: 1,
  headSha: A,
  status: 'published',
  decision: 'REQUEST_CHANGES',
  startedAt: '2026-12-16T10:00:00Z',
  finishedAt: '2026-12-16T10:01:00Z',
  publishedAt: '2026-12-16T10:01:00Z',
  githubReviewId: null,
  trigger: 'auto',
  scope: 'full',
  ...over,
});

const input = (over: Partial<EligibilityInput> = {}): EligibilityInput => ({
  now: new Date('2026-12-16T12:00:00Z'),
  viewer: 'eu',
  manual: false,
  running: false,
  incrementalEnabled: true,
  pull: { repo: 'time/app', author: 'outra', labels: [], draft: false, open: true, headSha: A },
  prefs: { ignored: false, disabled: false, skipSha: null, settledSha: null },
  sources: ['direct'],
  discovery: defaultDiscovery,
  repoEnabled: true,
  rounds: [],
  reviews: [],
  change: undefined,
  answeredAt: null,
  ...over,
});

test('revisão formal: aprovação e pedido de mudanças contam; comentário só com corpo; pendente e descartada nunca', () => {
  const base = { id: 1, commitId: A, submittedAt: '2026-12-16T10:00:00Z', hasBody: false };
  assert.equal(isFormalReview({ ...base, state: 'APPROVED' }), true);
  assert.equal(isFormalReview({ ...base, state: 'CHANGES_REQUESTED' }), true);
  assert.equal(isFormalReview({ ...base, state: 'COMMENTED' }), false);
  assert.equal(isFormalReview({ ...base, state: 'COMMENTED', hasBody: true }), true);
  assert.equal(isFormalReview({ ...base, state: 'DISMISSED', hasBody: true }), false);
  assert.equal(isFormalReview({ ...base, state: 'PENDING', hasBody: true }), false);
});

test('base da última revisão: a mais recente entre GitHub e app, ignorando a publicação que foi descartada no GitHub', () => {
  const published = round({ githubReviewId: 50 });
  const reviews = [{ id: 50, state: 'DISMISSED', commitId: A, submittedAt: '2026-12-16T10:01:00Z', hasBody: true }];
  assert.equal(latestBaseline(reviews, [published]), null);
  const manual = { id: 60, state: 'APPROVED', commitId: B, submittedAt: '2026-12-16T11:00:00Z', hasBody: false };
  const baseline = latestBaseline([manual], [round({})])!;
  assert.deepEqual([baseline.kind, baseline.sha, baseline.roundId], ['github', B, null]);
  const pending = round({ id: 2, seq: 2, headSha: B, status: 'pending', publishedAt: null, finishedAt: '2026-12-16T11:30:00Z' });
  assert.equal(latestReference([manual], [round({}), pending])!.sha, B);
  assert.match(latestReference([], [pending])!.label, /rodada #2 \(pendente\)/);
});

test('acompanhamento: só depois de pedir mudanças ou comentar, e dentro da janela de dias', () => {
  const since = new Date('2026-12-02T12:00:00Z');
  const base = { kind: 'app' as const, sha: A, at: '2026-12-10T10:00:00Z', label: '', roundId: 1 };
  assert.equal(needsFollowUp({ ...base, state: 'REQUEST_CHANGES' }, since), true);
  assert.equal(needsFollowUp({ ...base, state: 'COMMENT' }, since), true);
  assert.equal(needsFollowUp({ ...base, kind: 'github', state: 'CHANGES_REQUESTED' }, since), true);
  assert.equal(needsFollowUp({ ...base, kind: 'github', state: 'COMMENTED' }, since), true);
  assert.equal(needsFollowUp({ ...base, state: 'APPROVE' }, since), false);
  assert.equal(needsFollowUp({ ...base, kind: 'github', state: 'APPROVED' }, since), false);
  assert.equal(needsFollowUp({ ...base, state: 'REQUEST_CHANGES', at: '2026-12-01T10:00:00Z' }, since), false);
  assert.equal(needsFollowUp(null, since), false);
});

test('elegibilidade: motivos claros e ordem das regras', () => {
  const code = (over: Partial<EligibilityInput>) => evaluateEligibility(input(over)).code;
  assert.equal(code({}), 'eligible');
  assert.equal(code({ pull: { ...input().pull, open: false } }), 'closed');
  assert.equal(code({ running: true }), 'running');
  assert.equal(code({ prefs: { ...input().prefs, ignored: true }, manual: true }), 'eligible', 'pedido manual passa por cima do resto, exceto fechada');
  assert.equal(code({ prefs: { ...input().prefs, ignored: true } }), 'ignored');
  assert.equal(code({ prefs: { ...input().prefs, disabled: true } }), 'disabled');
  assert.equal(code({ repoEnabled: false }), 'out-of-scope');
  assert.equal(code({ pull: { ...input().pull, draft: true } }), 'draft');
  assert.equal(code({ pull: { ...input().pull, labels: ['wip'] }, discovery: { ...defaultDiscovery, excludeLabels: ['WIP'] } }), 'filtered');
  assert.equal(code({ sources: [] }), 'not-matched');
  assert.equal(code({ sources: [], rounds: [round({})] }), 'reviewed', 'revisada neste commit fica em dia mesmo sem pedido de revisão');
  assert.equal(code({ repoEnabled: false, rounds: [round({ status: 'simulated' })] }), 'analyzed');
  assert.equal(code({ prefs: { ...input().prefs, disabled: true }, rounds: [round({})] }), 'disabled', 'sua preferência aparece antes');
  assert.equal(code({ pull: { ...input().pull, author: 'EU' } }), 'own');
  assert.equal(code({ prefs: { ...input().prefs, skipSha: A } }), 'cancelled');
  assert.equal(code({ prefs: { ...input().prefs, settledSha: A } }), 'analyzed');
  assert.equal(code({ rounds: [round({})] }), 'reviewed');
  assert.equal(code({ rounds: [round({ status: 'simulated' })] }), 'analyzed');
  assert.equal(code({ rounds: [round({ status: 'cancelled' })] }), 'eligible', 'cancelada por fechar o app pode rodar de novo');
  assert.equal(code({ reviews: [{ id: 1, state: 'APPROVED', commitId: A, submittedAt: '2026-12-16T09:00:00Z', hasBody: false }] }), 'reviewed');
});

test('elegibilidade: commit novo, sem mudança efetiva, falhas com espera crescente e limite', () => {
  const old = [round({ headSha: B })];
  const none = { changed: [], added: [], removed: ['x.ts'], unchanged: ['y.ts'] };
  const some = { changed: ['y.ts'], added: [], removed: [], unchanged: [] };
  const noChange = evaluateEligibility(input({ rounds: old, change: none }));
  assert.equal(noChange.code, 'no-changes');
  assert.match(noChange.message, /Saíram da PR: x\.ts/);
  const changed = evaluateEligibility(input({ rounds: old, change: some }));
  assert.equal(changed.code, 'eligible');
  assert.equal(changed.incremental, true);
  assert.match(changed.message, /: 1 arquivo mudou\./);
  assert.equal(evaluateEligibility(input({ rounds: old, change: some, incrementalEnabled: false })).incremental, false);
  const failed = (n: number) => Array.from({ length: n }, (_, i) => round({ id: 10 + i, status: 'failed', finishedAt: `2026-12-16T11:5${i}:00Z` }));
  assert.equal(evaluateEligibility(input({ rounds: failed(1) })).retryAt, null, 'a espera já passou');
  const once = evaluateEligibility(input({ rounds: failed(1), now: new Date('2026-12-16T11:52:00Z') }));
  assert.equal(once.code, 'eligible');
  assert.equal(once.retryAt, '2026-12-16T11:55:00.000Z');
  assert.equal(evaluateEligibility(input({ rounds: failed(2) })).retryAt, '2026-12-16T12:01:00.000Z');
  assert.equal(evaluateEligibility(input({ rounds: failed(3) })).code, 'failed');
});

const hit = (over: Partial<SearchHit>): SearchHit => ({ repo: 'time/app', number: 1, title: 't', author: 'outra', labels: [], draft: false, updatedAt: null, url: '', ...over });

test('descoberta: consultas por critério, equipe separada do pedido direto e filtros locais', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  const d = normalizeSettings({ discovery: { ...defaultDiscovery, mentioned: true, participated: true, updatedWithinDays: 7, excludeLabels: ['não revisar'], repos: ['time/app'] } }).discovery;
  const queries = discoveryQueries(d, now);
  assert.deepEqual(queries.map((q) => q.source), ['direct', 'team', 'mentioned', 'reviewed', 'commented']);
  assert.ok(queries.every((q) => q.query.startsWith('is:pr is:open archived:false draft:false updated:>=2026-12-09 -label:"não revisar" repo:time/app ')));
  const merged = mergeHits(d, [
    { source: 'direct', hits: [hit({ number: 1 })] },
    { source: 'team', hits: [hit({ number: 1 }), hit({ number: 2 })] },
    { source: 'mentioned', hits: [hit({ number: 1 })] },
  ]);
  assert.deepEqual([...merged.get('time/app#1')!.sources], ['direct', 'mentioned']);
  assert.deepEqual([...merged.get('time/app#2')!.sources], ['team']);
  const multi = { ...d, orgs: ['acme'], repos: ['time/app'] };
  assert.ok(discoveryQueries(multi, now).every((q) => !/ (org|repo):/.test(q.query)), 'vários escopos são filtrados no app, não na busca');
  assert.equal(excludedBy(hit({ repo: 'acme/x' }), multi), null);
  assert.match(excludedBy(hit({ repo: 'outra/x' }), multi)!, /Fora das organizações/);
  assert.match(excludedBy(hit({ labels: ['Não Revisar'] }), d)!, /label excluída/);
  assert.match(excludedBy(hit({ draft: true }), d)!, /rascunhos de fora/);
  assert.equal(excludedBy(hit({ draft: true }), { ...d, drafts: true }), null);
  const summary = discoverySummary(d, 'all');
  assert.match(summary[0]!, /diretamente ou por uma das suas equipes/);
  assert.ok(summary.some((l) => /mencionam você/.test(l)));
});

test('configurações antigas de gatilhos viram critérios de descoberta', () => {
  const migrated = normalizeSettings({ triggers: { teamRequests: false, ownPullRequests: true, authors: ['ana'], labels: ['backend'] } });
  assert.deepEqual(
    [migrated.discovery.team, migrated.discovery.authored, migrated.discovery.authors, migrated.discovery.labels, migrated.discovery.direct],
    [false, true, ['ana'], ['backend'], true],
  );
  const invalid = normalizeSettings({ discovery: { orgs: ['ok', 'não ok', '../x'], repos: ['a/b', 'semdono'], updatedWithinDays: 9999 } });
  assert.deepEqual([invalid.discovery.orgs, invalid.discovery.repos, invalid.discovery.updatedWithinDays], [['ok'], ['a/b'], 365]);
  assert.equal(normalizeSettings({ providers: { claude: { path: '/opt/claude\n--x', seen: true } } }).providers.claude.path, '');
});

test('PATH: pastas de gerenciadores de versão entram, a mais nova primeiro', () => {
  const list = (dir: string) => (dir.endsWith(join('.nvm', 'versions', 'node')) ? ['v18.20.0', 'v24.15.0', 'v20.1.0'] : []);
  const dirs = knownToolDirs('linux', '/home/u', {}, list);
  const nvm = dirs.filter((d) => d.includes('.nvm'));
  assert.deepEqual(nvm, ['/home/u/.nvm/versions/node/v24.15.0/bin', '/home/u/.nvm/versions/node/v20.1.0/bin', '/home/u/.nvm/versions/node/v18.20.0/bin']);
  for (const expected of ['/home/u/.volta/bin', '/home/u/.local/share/pnpm', '/home/u/.bun/bin', '/home/u/.asdf/shims', '/home/u/.local/share/mise/shims', '/home/u/.claude/local', '/snap/bin'])
    assert.ok(dirs.includes(expected), expected);
  const win = knownToolDirs('win32', 'C:\\Users\\u', { LOCALAPPDATA: 'C:\\L', APPDATA: 'C:\\R' }, () => []);
  assert.ok(win.some((d) => d.includes('Volta')) && win.some((d) => d.includes('scoop')));
});

test('localiza o executável no PATH e só aceita arquivo executável', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lupa-bin-'));
  try {
    const name = 'lupa-ferramenta-de-teste';
    writeFileSync(join(dir, name), '#!/bin/sh\necho 1.0.0\n');
    assert.equal(locateExecutable(name, 'linux', { PATH: dir }), null, 'arquivo sem permissão de execução não conta');
    chmodSync(join(dir, name), 0o755);
    assert.deepEqual(locateExecutable(name, 'linux', { PATH: dir }), { path: join(dir, name), source: 'path' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('detecção de agentes: cada um isolado, com versão, login e motivo, sem vazar segredos', async () => {
  const run: Runner = async (command, args) => {
    if (command === '/bin/claude' && args[0] === '--version') return '2.1.354 (Claude Code)\n';
    if (command === '/bin/claude' && args[0] === 'auth')
      return JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'pessoa@example.com', orgName: 'Empresa', apiKey: 'sk-ant-abcdef123456' });
    if (command === '/bin/codex' && args[0] === '--version') throw new CommandError('TIMEOUT', '');
    throw new CommandError('MISSING_TOOL', command);
  };
  const fetchImpl = (async () => {
    throw new Error('ECONNREFUSED');
  }) as unknown as typeof fetch;
  const probes = await detectProviders({
    run,
    fetchImpl,
    locate: (name) => (name === 'claude' ? { path: '/bin/claude', source: 'shell' } : name === 'codex' ? { path: '/bin/codex', source: 'known' } : null),
  });
  const [claude, codex, ollama] = probes;
  assert.deepEqual([claude!.installed, claude!.version, claude!.authenticated, claude!.source, claude!.authDetail], [true, '2.1.354', true, 'shell', 'Login com conta Claude (claude.ai)']);
  assert.equal(codex!.installed, true, 'demorar no --version não é “não instalado”');
  assert.match(codex!.error!, /não respondeu ao --version em 20 s/);
  assert.equal(ollama!.installed, false);
  assert.match(ollama!.detail, /não responde/);
  const text = JSON.stringify(probes);
  assert.doesNotMatch(text, /pessoa@example\.com|Empresa|sk-ant/);
  const withPath = await detectProviders({ run, fetchImpl, providers: { claude: { path: '/nao/existe', seen: true } }, locate: () => null, check: () => 'O arquivo não existe.' });
  assert.match(withPath[0]!.error!, /Caminho informado para Claude Code: O arquivo não existe/);
});

test('codex: login por chave de API é reconhecido sem mostrar a chave', async () => {
  const run: Runner = async (command, args) => {
    if (args[0] === '--version') return 'codex-cli 0.80.0';
    if (args[0] === 'login') return 'Logged in using an API key - sk-proj-***ABCD';
    throw new CommandError('MISSING_TOOL', command);
  };
  const [, codex] = await detectProviders({ run, fetchImpl: (async () => Promise.reject(new Error('x'))) as unknown as typeof fetch, locate: (n) => (n === 'codex' ? { path: '/x/codex', source: 'path' } : null) });
  assert.deepEqual([codex!.authenticated, codex!.authDetail, codex!.version], [true, 'Login com chave de API', '0.80.0']);
  assert.doesNotMatch(JSON.stringify(codex), /sk-proj/);
});

test('redação de segredos em mensagens de erro', () => {
  const text = redact('falhou com token=abc123 Bearer eyJhbGciOiJIUzI1NiJ9.x ghp_0123456789abcdefABCDEF e sk-proj-abcdefghijkl de pessoa@empresa.com');
  assert.doesNotMatch(text, /abc123|eyJhbGci|ghp_0123|sk-proj-abc|pessoa@empresa/);
});
