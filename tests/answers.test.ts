import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANSWER_QUIET_MS } from '../src/service/eligibility.ts';
import { blocker, diffWith, setup, SHA2 } from './hub.ts';

const minor = { ...blocker, severity: 'minor', title: 'Nome confuso', line: 3 };
const REASON = 'É de propósito: a tarifa é fixa e soma com a quantidade.';
type Hub = ReturnType<typeof setup>;

const comment = (t: Hub, id: number, login: string, body: string) => ({
  fullDatabaseId: String(id), author: { login, __typename: 'User' }, authorAssociation: 'MEMBER', body, isMinimized: false, createdAt: t.now().toISOString(),
});

async function published(mode: 'review' | 'auto', findings: unknown[] = [blocker]) {
  const t = setup();
  t.store.saveSettings({ publishMode: mode });
  t.behavior.findings = findings;
  await t.cycle();
  if (mode === 'review') await t.service.rounds.publish(t.lastRound().id);
  t.hub.events.length = 0;
  t.hub.submitted.length = 0;
  t.calls.length = 0;
  return t;
}

function talk(t: Hub, exchange: [string, string][], over: object = {}) {
  const first = comment(t, 501, 'eu', '**🔴 Bloqueante · Soma no lugar de multiplicação**\n\nTotal errado.');
  const nodes = [first, ...exchange.map(([login, body], i) => comment(t, 502 + i, login, body))];
  t.hub.conversation.reviewThreads = [{ id: 'T1', path: 'src/price.ts', line: 2, isResolved: false, isOutdated: false, opening: { nodes: [first] }, comments: { nodes }, ...over }];
  t.hub.pulls[0]!.touched = (t.hub.pulls[0]!.touched ?? 0) + 10_000;
}

async function settle(t: Hub, verdict: string, message = 'Faz sentido.') {
  t.behavior.replies = [{ index: 0, message, verdict }];
  await t.cycle();
  assert.equal(t.calls.length, 0, 'espera a conversa parar');
  t.tick(ANSWER_QUIET_MS);
  await t.cycle();
}

test('resposta sem commit novo: avalia só a resposta e muda a decisão', async () => {
  const t = await published('auto', [blocker, minor]);
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    assert.equal(t.calls.length, 1);
    const { prompt, schema } = t.calls[0]!;
    assert.ok(prompt.includes(REASON));
    assert.match(prompt, /Avalie só as respostas/);
    assert.doesNotMatch(prompt, /## Focos desta revisão|`findings`/);
    assert.deepEqual(Object.keys(schema.properties as object), ['replies']);
    const round = t.lastRound();
    assert.deepEqual([round.scope, round.status, round.decision, round.summary], ['replies', 'published', 'APPROVE', 'Respostas avaliadas: 1 motivo aceito.']);
    assert.deepEqual(t.store.findings(round.id).map((f) => [f.title, f.repeated]), [['Nome confuso', true]]);
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
    assert.deepEqual(t.hub.submitted.map((s) => [s.body.event, s.body.comments.length]), [['APPROVE', 0]]);
    assert.equal(t.service.results(0).dismissed, 1);
    t.tick(3_600_000);
    await t.cycle();
    assert.equal(t.calls.length, 1, 'a mesma resposta não é avaliada de novo');
  } finally {
    t.cleanup();
  }
});

test('se a decisão não muda, só a resposta é enviada', async () => {
  const t = await published('auto');
  try {
    const before = t.lastRound();
    talk(t, [['outra', REASON]]);
    await settle(t, 'insisted', 'Na linha 2, 2 itens de R$ 10 dão R$ 12.');
    const round = t.lastRound();
    assert.deepEqual([round.decision, round.githubUrl], ['REQUEST_CHANGES', before.githubUrl]);
    assert.deepEqual(t.hub.events, ['reply']);
    assert.equal(t.store.findings(round.id).length, 1);

    t.hub.pulls[0]!.head = SHA2;
    t.hub.diffs[SHA2] = diffWith('// 2');
    t.hub.conversation = {};
    t.behavior.findings = [];
    t.behavior.replies = [];
    t.tick(3_600_000);
    await t.cycle();
    assert.deepEqual([t.lastRound().scope, t.lastRound().decision], ['incremental', 'APPROVE'], 'o commit novo volta à revisão normal');
  } finally {
    t.cleanup();
  }
});

test('com aprovação do usuário nada sai antes do clique, e "vou corrigir" não gera pendência', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    const round = t.lastRound();
    assert.deepEqual([round.scope, round.status, t.hub.events.length], ['replies', 'pending', 0]);
    await t.service.rounds.publish(round.id);
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);

    t.calls.length = t.hub.events.length = 0;
    talk(t, [['outra', REASON], ['eu', '**✅ Motivo aceito: apontamento desconsiderado**'], ['outra', 'Vou ajustar o nome também.']]);
    await settle(t, 'waiting', '');
    assert.deepEqual([t.lastRound().status, t.lastRound().steps.at(-1)!.label, t.hub.events.length], ['published', 'Nada a enviar: o app espera a correção', 0]);
    assert.equal(t.store.overview().pending, 0);
  } finally {
    t.cleanup();
  }
});

test('trocar o veredito e a decisão na rodada pendente vale na publicação', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    const round = t.lastRound();
    t.service.rounds.editRound(round.id, { decision: 'REQUEST_CHANGES', replies: [{ threadId: 'T1', verdict: 'insisted', message: 'A tarifa não é fixa.' }] });
    await t.service.rounds.publish(round.id);
    assert.deepEqual(t.hub.events, ['reply'], 'a decisão voltou a ser a já publicada');
    assert.equal(t.store.findings(round.id).length, 1);
  } finally {
    t.cleanup();
  }
});

test('uma resposta nova adia a avaliação, e uma avaliação pendente segura as próximas', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await t.cycle();
    assert.match(t.store.facts('time/app#7')!.eligibility!, /eligible/);
    t.tick(ANSWER_QUIET_MS - 60_000);
    talk(t, [['outra', REASON], ['outra', 'E o teste cobre isso.']]);
    await t.cycle();
    t.tick(120_000);
    await t.cycle();
    assert.equal(t.calls.length, 0);
    t.behavior.replies = [{ index: 0, message: 'Certo.', verdict: 'accepted' }];
    t.tick(ANSWER_QUIET_MS);
    await t.cycle();
    assert.equal(t.calls.length, 1);
    assert.ok(t.calls[0]!.prompt.includes('E o teste cobre isso.'));
    talk(t, [['outra', REASON], ['outra', 'E o teste cobre isso.'], ['outra', 'Mais uma coisa.']]);
    t.tick(3_600_000);
    await t.cycle();
    assert.equal(t.calls.length, 1, 'a rodada pendente vem antes');
  } finally {
    t.cleanup();
  }
});

test('não avalia com a opção desligada, em conversa resolvida, de robô, nem depois de dois contra-argumentos', async () => {
  const rebuttal: [string, string] = ['eu', '**💬 O apontamento continua valendo**\n\nArgumento.'];
  const quiet: [string, (t: Hub) => void][] = [
    ['desligada', (t) => (t.store.saveSettings({ answerReplies: false }), talk(t, [['outra', REASON]]))],
    ['resolvida', (t) => talk(t, [['outra', REASON]], { isResolved: true })],
    ['própria resposta', (t) => talk(t, [['outra', REASON], rebuttal])],
    ['impasse', (t) => talk(t, [['outra', REASON], rebuttal, ['outra', 'Não.'], rebuttal, ['outra', 'Discordo.']])],
    ['desabilitada', (t) => (t.store.setDisabled('time/app#7', true), talk(t, [['outra', REASON]]))],
  ];
  await Promise.all(
    quiet.map(async ([name, prepare]) => {
      const t = await published('auto');
      try {
        prepare(t);
        for (let i = 0; i < 2; i++) {
          await t.cycle();
          t.tick(3_600_000);
        }
        assert.equal(t.calls.length, 0, name);
      } finally {
        t.cleanup();
      }
    }),
  );
});

test('falha ao ler a conversa tenta de novo, e falha do agente não vira resposta', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]]);
    t.hub.failApi = (path) => (path === 'graphql' ? 'gh: Something went wrong (HTTP 502)' : null);
    await t.cycle();
    assert.equal(t.store.facts('time/app#7')!.answeredAt, null);
    t.hub.failApi = () => null;
    t.tick(3_600_000);
    t.behavior.replies = 'inválido' as unknown as unknown[];
    await t.cycle();
    const failed = t.lastRound();
    assert.deepEqual([failed.scope, failed.status, t.hub.events.length], ['replies', 'failed', 0]);
    assert.notEqual(t.store.facts('time/app#7')!.answeredAt, null);
    t.behavior.replies = [{ index: 0, message: 'Certo.', verdict: 'accepted' }];
    t.tick(3_600_000);
    await t.cycle();
    assert.equal(t.lastRound().status, 'published');
  } finally {
    t.cleanup();
  }
});

test('a decisão só afrouxa: não aprova por cima da revisão feita à mão', async () => {
  const t = await published('auto');
  try {
    t.tick(60_000);
    t.hub.reviews['time/app#7']!.push({ id: 9, user: 'eu', state: 'CHANGES_REQUESTED', commit: t.hub.pulls[0]!.head, at: t.now().toISOString(), body: 'Falta o teste.' });
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    assert.equal(t.lastRound().decision, 'REQUEST_CHANGES');
    assert.deepEqual(t.hub.events, ['reply', 'resolve']);
  } finally {
    t.cleanup();
  }
});
