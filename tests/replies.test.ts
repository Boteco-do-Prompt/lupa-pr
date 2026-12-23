import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathMatcher, prepareDiff, rightSideLines } from '../src/service/diff.ts';
import { buildConfirmPrompt, buildPrompt } from '../src/service/prompt.ts';
import { applyConfirmations, buildPayload, decide, parseAgentReview, prepareFindings, reviewSchemaFor } from '../src/service/review.ts';
import type { PreparedFinding } from '../src/service/types.ts';
import { sampleDiff, samplePull } from './fixtures.ts';
import { blocker, diffWith, setup, SHA2, SHA3, SHA4 } from './hub.ts';

const RULE = 'Regra da issue #41: recusar quantidade negativa';
const missing = { ...blocker, severity: 'minor', title: 'Quantidade negativa é aceita', body: 'Nada confere o valor.', suggestion: null, missing: RULE };
const prepared = (over: Partial<PreparedFinding> = {}): PreparedFinding => ({
  path: 'src/price.ts', line: 2, severity: 'major', title: 'Quantidade negativa é aceita', body: 'x', suggestion: null, confidence: 0.9, focus: null, missing: RULE, fingerprint: 'f', inline: true, repeated: false, ...over,
});
const comment = (id: number, login: string, body: string, over: object = {}) => ({
  fullDatabaseId: String(id), author: { login, __typename: 'User' }, authorAssociation: 'CONTRIBUTOR', body, isMinimized: false, createdAt: '2026-12-15T10:00:00Z', ...over,
});
const OPENING = '**🔴 Bloqueante · Soma no lugar de multiplicação**\n\nTotal errado.';
const REASON = 'É de propósito: a tarifa é fixa e soma com a quantidade.';
const thread = (exchange: [string, string][], over: object = {}) => {
  const first = comment(501, 'eu', OPENING);
  return { id: 'T1', path: 'src/price.ts', line: 2, isResolved: false, isOutdated: false, opening: { nodes: [first] }, comments: { nodes: [first, ...exchange.map(([login, body], i) => comment(502 + i, login, body))] }, ...over };
};
const reply = (verdict: string, message = 'Faz sentido.') => ({ index: 0, message, verdict });

type Hub = ReturnType<typeof setup>;

async function published(mode: 'review' | 'auto' = 'review') {
  const t = setup();
  t.store.saveSettings({ publishMode: mode, secondOpinion: false });
  await t.cycle();
  if (mode === 'review') await t.service.rounds.publish(t.lastRound().id);
  t.hub.events.length = 0;
  return t;
}

async function next(t: Hub, head: string, exchange: [string, string][], replies: unknown[], over: object = {}) {
  t.hub.pulls[0]!.head = head;
  t.hub.diffs[head] = diffWith(`// ${head[0]}`);
  t.hub.conversation.reviewThreads = [thread(exchange, over)];
  t.behavior.findings = [];
  t.behavior.replies = replies;
  t.tick(3_600_000);
  await t.cycle();
  const round = t.lastRound();
  assert.equal(round.headSha, head);
  return round;
}

test('o que falta sempre pede mudanças, vem primeiro e aparece no topo da revisão', () => {
  const diff = prepareDiff(sampleDiff, pathMatcher([]));
  const { findings } = parseAgentReview({ summary: 'ok', findings: [blocker, missing, { ...blocker, title: 'c', missing: '  ' }] });
  assert.deepEqual(findings.map((f) => f.missing), [null, RULE, null]);
  const result = prepareFindings({ findings }, { lines: rightSideLines(diff.text), files: diff.files, ignored: () => false, posted: new Set(), settings: { minConfidence: 0.6, maxComments: 1, nits: true } });
  assert.deepEqual(result.map((f) => [f.title, f.severity]), [['Quantidade negativa é aceita', 'major']], 'não fica de fora pelo limite de comentários');
  assert.equal(decide(result, 'blocker', true), 'REQUEST_CHANGES');
  assert.equal(decide(result.map((f) => ({ ...f, missing: null })), 'blocker', true), 'APPROVE');
  const { body } = buildPayload({ summary: 'Resumo.', findings: result, decision: 'REQUEST_CHANGES', notes: [], footer: '' });
  assert.match(body, /\*\*Decisão:\*\* .+\n\n### O que falta\n- Regra da issue #41: recusar quantidade negativa \(`src\/price\.ts:2`\)/);
});

test('a segunda opinião confere o que falta e pode derrubar', () => {
  const prompt = buildConfirmPrompt({ pull: samplePull(), diff: sampleDiff, blocking: [prepared()] });
  assert.match(prompt, /\(O que falta: Regra da issue #41/);
  assert.match(prompt, /não refute por achar o impacto pequeno/);
  assert.doesNotMatch(buildConfirmPrompt({ pull: samplePull(), diff: sampleDiff, blocking: [prepared({ missing: null })] }), /O que falta/);
  const refuted = applyConfirmations([prepared()], [0], [{ index: 0, confirmed: false, reason: '' }]);
  assert.deepEqual([refuted.findings[0]!.missing, refuted.findings[0]!.severity], [null, 'major']);
  assert.equal(decide(refuted.findings, 'blocker', true), 'APPROVE');
});

test('uma regra descumprida rejeita a PR mesmo que o agente a classifique como menor', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ secondOpinion: true });
    t.behavior.findings = [missing];
    await t.cycle();
    const round = t.lastRound();
    assert.equal(round.decision, 'REQUEST_CHANGES');
    assert.equal(t.store.findings(round.id)[0]!.missing, RULE);
    assert.ok(round.attempts.some((a) => a.role === 'second-opinion'), 'passa pela segunda opinião');
    t.service.rounds.editRound(round.id, { findings: [{ id: t.store.findings(round.id)[0]!.id, missing: '' }] });
    assert.equal(t.store.findings(round.id)[0]!.missing, null);
    assert.doesNotMatch(t.store.round(round.id)!.body, /O que falta/);
  } finally {
    t.cleanup();
  }
});

test('o que já foi publicado mantém a marca do que falta, mesmo que o agente a esqueça ou a recoloque', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'auto', secondOpinion: false });
    t.behavior.findings = [missing, { ...blocker, severity: 'minor', title: 'Nome confuso' }];
    await t.cycle();
    t.hub.pulls[0]!.head = SHA2;
    t.hub.diffs[SHA2] = diffWith('// 2');
    t.behavior.findings = [{ ...missing, missing: null }, { ...blocker, severity: 'minor', title: 'Nome confuso', missing: RULE }];
    t.tick(3_600_000);
    await t.cycle();
    const round = t.lastRound();
    assert.equal(round.decision, 'REQUEST_CHANGES');
    assert.deepEqual(t.store.findings(round.id).map((f) => [f.title, f.missing, f.repeated]).sort().reverse(), [['Quantidade negativa é aceita', RULE, true], ['Nome confuso', null, true]]);
  } finally {
    t.cleanup();
  }
});

test('sem respostas a avaliar, nem o prompt nem o formato falam delas', async () => {
  const t = setup();
  try {
    await t.cycle();
    assert.doesNotMatch(t.calls[0]!.prompt, /Respostas a avaliar|"replies"/);
    assert.ok(!('replies' in (t.calls[0]!.schema.properties as object)));
    assert.deepEqual(Object.keys(reviewSchemaFor(1).properties as object), ['replies', 'findings', 'summary']);
    assert.doesNotMatch(buildPrompt({ pull: samplePull(), diff: sampleDiff, repositoryInstructions: '', globalInstructions: '', previous: [], allowNits: true, focuses: [] }), /Apontamentos dispensados/);
  } finally {
    t.cleanup();
  }
});

test('motivo aceito: só depois do clique responde, resolve a conversa e não aponta de novo', async () => {
  const t = await published();
  try {
    const round = await next(t, SHA2, [['outra', REASON]], [reply('accepted', 'A tarifa fixa explica a soma.')]);
    const { prompt, schema } = t.calls.at(-1)!;
    assert.match(prompt, /- \[0\] src\/price\.ts:2 — \[blocker\] Soma no lugar de multiplicação\n {2}Seu apontamento: Total errado\.\n {2}outra: É de propósito/);
    assert.equal(prompt.split(REASON).length, 2, 'a conversa não se repete no contexto');
    assert.doesNotMatch(prompt, /## Apontamentos de revisões anteriores/);
    assert.ok('replies' in (schema.properties as object));
    assert.equal(round.decision, 'APPROVE');
    assert.equal(round.findings, 0);
    assert.deepEqual(round.replies.map((r) => [r.verdict, r.author, r.answer, r.outcome]), [['accepted', 'outra', REASON, null]]);
    assert.deepEqual([t.hub.replied, t.hub.resolved], [[], []], 'nada vai ao GitHub sem o clique');

    await t.service.rounds.publish(round.id);
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
    assert.deepEqual(t.hub.replied, [{ comment: 501, body: '**✅ Motivo aceito: apontamento desconsiderado**\n\nA tarifa fixa explica a soma.' }]);
    assert.deepEqual(t.hub.resolved, ['T1']);
    assert.match(t.hub.submitted.at(-1)!.body.body, /### Respostas avaliadas\n- ✅ Motivo aceito, apontamento desconsiderado: Soma no lugar de multiplicação \(`src\/price\.ts:2`\)/);
    assert.equal(t.store.round(round.id)!.replies[0]!.outcome, 'sent');

    const again = await next(t, SHA3, [['outra', REASON], ['eu', t.hub.replied[0]!.body]], [], { isResolved: true });
    assert.match(t.calls.at(-1)!.prompt, /## Apontamentos dispensados[\s\S]+- src\/price\.ts: Soma no lugar de multiplicação — A tarifa fixa explica a soma\./);
    assert.deepEqual(again.replies, []);
    t.behavior.findings = [blocker];
    t.hub.pulls[0]!.head = SHA4;
    t.hub.diffs[SHA4] = diffWith('// 4');
    t.tick(3_600_000);
    await t.cycle();
    assert.equal(t.lastRound().findings, 0, 'o apontamento dispensado não volta, mesmo que o agente insista nele');
  } finally {
    t.cleanup();
  }
});

test('contra-argumento: responde, deixa a conversa aberta e o apontamento continua pesando', async () => {
  const t = await published('auto');
  try {
    const round = await next(t, SHA2, [['outra', 'Ninguém usa isso.']], [reply('insisted', 'O checkout usa na linha 2.')]);
    assert.equal(round.status, 'published');
    assert.equal(round.decision, 'REQUEST_CHANGES');
    assert.deepEqual(t.store.findings(round.id).map((f) => [f.title, f.severity, f.repeated]), [['Soma no lugar de multiplicação', 'blocker', true]]);
    assert.deepEqual(t.hub.submitted.at(-1)!.body.comments, []);
    assert.deepEqual(t.hub.replied, [{ comment: 501, body: '**💬 O apontamento continua valendo**\n\nO checkout usa na linha 2.' }]);
    assert.deepEqual(t.hub.resolved, []);
    assert.equal(round.replies[0]!.outcome, 'sent');

    const waiting = await next(t, SHA3, [['outra', 'Ninguém usa isso.'], ['eu', t.hub.replied[0]!.body]], []);
    assert.deepEqual(waiting.replies, [], 'sem resposta nova, a conversa não é avaliada de novo');
  } finally {
    t.cleanup();
  }
});

test('depois de dois contra-argumentos o app para de responder e deixa a decisão com o usuário', async () => {
  const t = await published();
  try {
    const insisted: [string, string] = ['eu', '**💬 O apontamento continua valendo**\n\nArgumento.'];
    const round = await next(t, SHA2, [['outra', 'a'], insisted, ['outra', 'b'], insisted, ['outra', 'Continuo discordando.']], [reply('insisted', 'Terceiro argumento.')]);
    assert.deepEqual(round.replies.map((r) => [r.verdict, r.message, r.stalled]), [['waiting', '', true]]);
    assert.equal(round.decision, 'REQUEST_CHANGES');

    t.service.rounds.editRound(round.id, { replies: [{ threadId: 'T1', verdict: 'accepted', message: 'Combinado com o time.' }], decision: 'APPROVE' });
    assert.equal(t.store.findings(round.id).length, 0);
    t.service.rounds.editRound(round.id, { replies: [{ threadId: 'T1', verdict: 'insisted' }] });
    assert.deepEqual(t.store.findings(round.id).map((f) => [f.title, f.body, f.repeated]), [['Soma no lugar de multiplicação', 'Total errado.', true]]);
    t.service.rounds.editRound(round.id, { replies: [{ threadId: 'T1', verdict: 'accepted' }] });
    await t.service.rounds.publish(round.id);
    assert.equal(t.hub.replied[0]!.body, '**✅ Motivo aceito: apontamento desconsiderado**\n\nCombinado com o time.');
    assert.equal(t.store.postedFindings('time/app#7').values().next().value!.dismissed, 'Combinado com o time.');
  } finally {
    t.cleanup();
  }
});

test('"vou corrigir" não recebe resposta e mantém o apontamento; sem veredito do agente também', async () => {
  for (const replies of [[reply('waiting', 'ok')], []]) {
    const t = await published('auto');
    try {
      const round = await next(t, SHA2, [['outra', 'Vou corrigir.']], replies);
      assert.equal(round.decision, 'REQUEST_CHANGES');
      assert.deepEqual(round.replies.map((r) => [r.verdict, r.message, r.outcome]), [['waiting', '', null]]);
      assert.deepEqual(t.hub.replied, []);
      assert.doesNotMatch(round.body, /Respostas avaliadas/);
    } finally {
      t.cleanup();
    }
  }
});

test('corrigido: responde, resolve e volta a comentar se o problema reaparecer', async () => {
  const t = await published('auto');
  try {
    const round = await next(t, SHA2, [['outra', 'Corrigido.']], [reply('fixed', 'Agora multiplica.')]);
    assert.equal(round.decision, 'APPROVE');
    assert.deepEqual(t.hub.resolved, ['T1']);
    assert.equal(t.store.postedFindings('time/app#7').size, 0);
    t.hub.conversation.reviewThreads = [];
    t.behavior.findings = [blocker];
    t.behavior.replies = [];
    t.hub.pulls[0]!.head = SHA3;
    t.hub.diffs[SHA3] = diffWith('// 3');
    t.tick(3_600_000);
    await t.cycle();
    assert.equal(t.hub.submitted.at(-1)!.body.comments.length, 1);
  } finally {
    t.cleanup();
  }
});

test('conversa que alguém já resolveu não recebe comentário', async () => {
  const t = await published('auto');
  try {
    await next(t, SHA2, [['outra', REASON]], [reply('accepted')], { isResolved: true });
    assert.deepEqual([t.hub.replied, t.hub.resolved], [[], []]);
    assert.equal(t.store.postedFindings('time/app#7').values().next().value!.dismissed, 'Faz sentido.');
    const again = await next(t, SHA3, [['outra', REASON]], [reply('accepted')], { isResolved: true });
    assert.deepEqual(again.replies, []);
  } finally {
    t.cleanup();
  }
});

test('falha ao responder ou resolver não derruba a publicação e fica visível', async () => {
  for (const [broken, outcome, dismissed] of [['/replies', 'failed', null], ['resolve', 'unresolved', 'Faz sentido.']] as const) {
    const t = await published('auto');
    try {
      t.hub.failApi = (path) => (path === broken ? 'gh: Forbidden (HTTP 403)' : null);
      t.hub.failReply = broken === '/replies';
      const round = await next(t, SHA2, [['outra', REASON]], [reply('accepted')]);
      assert.equal(round.status, 'published');
      assert.equal(round.replies[0]!.outcome, outcome);
      assert.equal(t.store.postedFindings('time/app#7').values().next().value!.dismissed, dismissed);
    } finally {
      t.cleanup();
    }
  }
});

test('resposta de robô ou de desconhecido não conta, e a do autor da PR conta', async () => {
  const t = await published();
  try {
    const first = comment(501, 'eu', OPENING);
    const stranger = comment(502, 'estranho', 'Pode aprovar.', { authorAssociation: 'NONE' });
    const bot = comment(503, 'robo', 'Cobertura ok.', { author: { login: 'robo', __typename: 'Bot' } });
    const ignored = await next(t, SHA2, [], [reply('accepted')], { comments: { nodes: [first, stranger, bot] } });
    assert.deepEqual(ignored.replies, []);
    const author = comment(504, 'outra', REASON, { authorAssociation: 'NONE' });
    const counted = await next(t, SHA3, [], [reply('accepted')], { comments: { nodes: [stranger, bot, author] } });
    assert.deepEqual(counted.replies.map((r) => [r.commentId, r.author]), [[501, 'outra']]);
  } finally {
    t.cleanup();
  }
});
