import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANSWER_QUIET_MS } from '../src/service/eligibility.ts';
import { Store } from '../src/service/store.ts';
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

test('uma resposta nova adia a avaliação e, com a rodada ainda pendente, refaz a avaliação com a conversa inteira', async () => {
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
    assert.equal(t.calls.length, 2);
    assert.ok(t.calls[1]!.prompt.includes('Mais uma coisa.'));
    assert.deepEqual([t.lastRound().status, t.lastRound().replies.length, t.rounds().filter((r) => r.status === 'pending').length], ['pending', 1, 1]);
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

test('retoma apenas a resposta recusada, sem repetir a análise nem publicar a revisão de novo', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]]);
    t.hub.failReply = true;
    await settle(t, 'accepted');
    const { id, replies, status } = t.lastRound();
    assert.deepEqual([status, replies[0]!.outcome, t.hub.events], ['published', 'failed', ['review']]);
    assert.equal(t.service.results(0).dismissed, 0);
    t.restart();
    t.hub.failReply = false;
    t.tick(120_000);
    await t.cycle();
    t.tick(3_600_000);
    await t.cycle();
    assert.deepEqual([t.hub.events, t.calls.length], [['review', 'reply', 'resolve'], 1]);
    assert.equal(t.service.results(0).dismissed, 1);
    assert.equal(t.store.publication(id).delivery, null);
    assert.equal(t.store.round(id)!.replies[0]!.outcome, 'sent');
  } finally {
    t.cleanup();
  }
});

test('um comentário confirmado sobrevive à reinicialização e só a resolução é repetida', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]]);
    t.hub.failApi = (path) => (path === 'resolve' ? 'gh: Forbidden (HTTP 403)' : null);
    await settle(t, 'accepted');
    const reply = t.lastRound().replies[0]!;
    assert.deepEqual(t.hub.events, ['review', 'reply']);
    assert.ok(reply.remoteId);
    assert.equal(reply.outcome, 'unresolved');
    t.restart();
    t.hub.failApi = () => null;
    t.tick(120_000);
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
    assert.equal(t.lastRound().replies[0]!.remoteId, reply.remoteId);
    assert.equal(t.lastRound().replies[0]!.outcome, 'sent');
  } finally {
    t.cleanup();
  }
});

test('recuperação de envio manual parcial exige outro clique mesmo se o modo direto for ligado', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    const { id } = t.lastRound();
    t.hub.failReply = true;
    await assert.rejects(t.service.rounds.publish(id), /respostas ou resoluções pendentes/);
    assert.equal(t.lastRound().status, 'pending');
    assert.throws(() => t.service.rounds.editRound(id, { summary: 'Outro texto' }), /envio/);
    t.restart();
    t.store.saveSettings({ publishMode: 'auto' });
    t.hub.failReply = false;
    t.tick(120_000);
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review']);
    await t.service.rounds.publish(id);
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
    assert.equal(t.store.round(id)!.status, 'published');
  } finally {
    t.cleanup();
  }
});

test('mensagem editada, substituída, de outro autor ou já resolvida impede responder com base no texto antigo', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    for (const change of [
      () => talk(t, [['outra', 'Editei o motivo.']]),
      () => talk(t, [['outra', REASON], ['outra', 'Outra mensagem.']]),
      () => talk(t, [['terceira', REASON]]),
      () => talk(t, [['outra', REASON]], { isResolved: true }),
    ]) {
      change();
      await assert.rejects(t.service.rounds.publish(t.lastRound().id), /conversa mudou/);
      assert.deepEqual(t.hub.events, []);
    }
  } finally {
    t.cleanup();
  }
});

test('uma resposta com confirmação perdida é localizada pelo autor e texto antes da resolução', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]]);
    const github = t.service['github'];
    const reply = github.reply.bind(github);
    github.reply = async (...args) => {
      await reply(...args);
      throw Error('Conexão interrompida');
    };
    await settle(t, 'accepted');
    assert.deepEqual(t.hub.events, ['review', 'reply']);
    assert.ok(t.lastRound().replies[0]!.sending);
    t.restart();
    t.tick(120_000);
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
    assert.equal(t.lastRound().replies[0]!.outcome, 'sent');
  } finally {
    t.cleanup();
  }
});

test('não resolve uma conversa que recebeu uma mensagem nova depois da resposta', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]]);
    const github = t.service['github'];
    const reply = github.reply.bind(github);
    github.reply = async (...args) => {
      const id = await reply(...args);
      talk(t, [['outra', REASON], ['eu', args[2]], ['outra', 'Ainda falta um teste.']]);
      return id;
    };
    await settle(t, 'accepted');
    t.tick(120_000);
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review', 'reply']);
    assert.equal(t.lastRound().replies[0]!.outcome, 'unresolved');
  } finally {
    t.cleanup();
  }
});

test('voltar a aguardar uma correção recupera o bloqueio e atualiza a sugestão, o resumo e o texto', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    const { id, decision } = t.lastRound();
    assert.equal(decision, 'APPROVE');
    t.service.rounds.editRound(id, { replies: [{ threadId: 'T1', verdict: 'waiting' }] });
    const updated = t.lastRound();
    assert.equal(updated.decision, 'REQUEST_CHANGES');
    assert.match(updated.summary, /espera de correção/);
    assert.doesNotMatch(updated.body, /motivo aceito/i);
    assert.deepEqual(t.store.findings(id).map((f) => [f.title, f.repeated]), [[blocker.title, true]]);
    await t.service.rounds.publish(id);
    assert.deepEqual(t.hub.events, []);
  } finally {
    t.cleanup();
  }
});

test('desligar o envio direto revoga a retomada automática mesmo após religar e reiniciar', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]]);
    t.hub.failReply = true;
    await settle(t, 'accepted');
    const id = t.lastRound().id;
    t.service.updateSettings({ publishMode: 'review' });
    t.service.updateSettings({ publishMode: 'auto' });
    t.hub.failReply = false;
    t.restart();
    t.tick(120_000);
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review']);
    assert.equal(t.lastRound().status, 'pending');
    await t.service.rounds.publish(id);
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
  } finally {
    t.cleanup();
  }
});

test('a conta é conferida depois de ler a conversa e antes da primeira escrita', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    const github = t.service['github'];
    const read = github.conversation.bind(github);
    github.conversation = async (...args) => {
      const conversation = await read(...args);
      t.hub.login = 'outra-conta';
      return conversation;
    };
    await assert.rejects(t.service.rounds.publish(t.lastRound().id), /conta do GitHub mudou/);
    assert.deepEqual(t.hub.events, []);
  } finally {
    t.cleanup();
  }
});

test('uma resposta parcial não bloqueia uma revisão mais recente do mesmo commit', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    const first = t.lastRound();
    t.hub.failReply = true;
    await assert.rejects(t.service.rounds.publish(first.id), /respostas ou resoluções pendentes/);
    t.hub.failReply = false;
    t.hub.conversation = {};
    t.behavior.replies = [];
    await t.service.rerun(first, true);
    await t.cycle();
    const replacement = t.lastRound();
    assert.notEqual(replacement.id, first.id);
    assert.equal(t.store.publication(first.id).delivery, null);
    assert.equal(t.store.round(first.id)!.status, 'published');
    await t.service.rounds.publish(replacement.id);
    assert.deepEqual(t.hub.events, ['review', 'review']);
  } finally {
    t.cleanup();
  }
});

test('o banco no instante entre o recibo manual e a resposta reabre pendente sem repetir a revisão', async () => {
  const t = await published('review');
  try {
    talk(t, [['outra', REASON]]);
    await settle(t, 'accepted');
    const { id } = t.lastRound();
    const github = t.service['github'];
    const check = github.conversation.bind(github);
    const backup = t.file + '.interrupted';
    github.conversation = async (...args) => {
      if (t.hub.events.length === 1) t.store.db.prepare('vacuum into ?').run(backup);
      return check(...args);
    };
    await t.service.rounds.publish(id);
    const interrupted = new Store(backup, t.now);
    try {
      const saved = interrupted.round(id)!;
      assert.equal(saved.status, 'pending');
      assert.ok(saved.githubUrl);
      assert.equal(interrupted.publication(id).delivery?.phase, 'replies');
      assert.deepEqual(interrupted.deliveriesDue(), []);
    } finally {
      interrupted.close();
    }
  } finally {
    t.cleanup();
  }
});

test('duas conversas, só a ação recusada é repetida e os desfechos anteriores ficam intactos', async () => {
  const t = await published('auto', [blocker, minor]);
  try {
    talk(t, [['outra', REASON]]);
    const opening = comment(t, 601, 'eu', '**🟡 Menor · Nome confuso**');
    t.hub.conversation.reviewThreads!.push({
      id: 'T2', path: 'src/price.ts', line: 3, isResolved: false, isOutdated: false,
      opening: { nodes: [opening] }, comments: { nodes: [opening, comment(t, 602, 'outra', 'O projeto usa esse nome.')] },
    });
    t.behavior.replies = [0, 1].map((index) => ({ index, message: 'Entendi.', verdict: 'accepted' }));
    t.hub.failApi = (path) => path.endsWith('/comments/601/replies') ? 'gh: Forbidden (HTTP 403)' : null;
    await t.cycle();
    t.tick(ANSWER_QUIET_MS);
    await t.cycle();
    assert.deepEqual(t.lastRound().replies.map((r) => r.outcome), ['sent', 'failed']);
    assert.equal(t.service.results(0).dismissed, 1);
    t.restart();
    t.hub.failApi = () => null;
    t.tick(120_000);
    await t.cycle();
    assert.deepEqual(t.hub.replied.map((r) => r.comment), [501, 601]);
    assert.deepEqual(t.hub.resolved, ['T1', 'T2']);
    assert.equal(t.hub.submitted.length, 1);
    assert.equal(t.service.results(0).dismissed, 2);
    assert.equal(t.calls.length, 1);
  } finally {
    t.cleanup();
  }
});

test('a correção num commit novo publica a revisão, responde e resolve mesmo com a conversa desatualizada', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', 'Corrigido.']], { isOutdated: true, line: null });
    t.hub.pulls[0]!.head = SHA2;
    t.hub.diffs[SHA2] = diffWith('ajuste');
    t.behavior.findings = [];
    t.behavior.replies = [{ index: 0, message: 'Confere.', verdict: 'fixed' }];
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
    assert.equal(t.hub.submitted[0]!.body.event, 'APPROVE');
    assert.equal(t.lastRound().status, 'published');
  } finally {
    t.cleanup();
  }
});

test('comentário de robô, oculto ou de alguém sem vínculo depois da resposta não impede publicar nem resolver', async () => {
  for (const over of [{ author: { login: 'ci', __typename: 'Bot' } }, { isMinimized: true }, { authorAssociation: 'NONE' }]) {
    const t = await published('auto');
    try {
      talk(t, [['outra', REASON]]);
      const thread = t.hub.conversation.reviewThreads![0] as { comments: { nodes: object[] } };
      thread.comments.nodes.push({ ...comment(t, 503, 'visitante', 'Também vi isso.'), ...over });
      await settle(t, 'accepted');
      assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
      assert.equal(t.lastRound().status, 'published');
    } finally {
      t.cleanup();
    }
  }
});

test('o contra-argumento é enviado mesmo quando o autor já resolveu a conversa', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]], { isResolved: true, isOutdated: true });
    t.hub.pulls[0]!.head = SHA2;
    t.hub.diffs[SHA2] = diffWith('ajuste');
    t.behavior.findings = [];
    t.behavior.replies = [{ index: 0, message: 'Continua errado.', verdict: 'insisted' }];
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review', 'reply']);
    assert.match(t.hub.replied[0]!.body, /Continua errado/);
    assert.equal(t.lastRound().replies[0]!.outcome, 'sent');
  } finally {
    t.cleanup();
  }
});

test('uma leitura atrasada depois da resposta não conta como conversa alterada', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]]);
    const github = t.service['github'];
    const read = github.conversation.bind(github);
    github.conversation = async (...args) => {
      const conversation = await read(...args);
      for (const thread of conversation.threads) thread.comments = thread.comments.filter((c) => c.id < 2000);
      return conversation;
    };
    await settle(t, 'accepted');
    const { id, replies } = t.lastRound();
    assert.deepEqual([t.hub.events, replies[0]!.outcome], [['review', 'reply'], 'unresolved']);
    assert.equal(t.store.publication(id).delivery?.automatic, true);
    github.conversation = read;
    t.tick(120_000);
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
    assert.equal(t.store.publication(id).delivery, null);
  } finally {
    t.cleanup();
  }
});

test('fechar o app durante a conferência do envio não faz a resposta ser esquecida', async () => {
  const t = await published('auto');
  try {
    talk(t, [['outra', REASON]]);
    t.behavior.replies = [{ index: 0, message: 'Faz sentido.', verdict: 'accepted' }];
    await t.cycle();
    t.tick(ANSWER_QUIET_MS);
    const publication = t.service.rounds.publication as unknown as { confirmAccount: (attempt: unknown) => Promise<void> };
    const confirm = publication.confirmAccount.bind(publication);
    publication.confirmAccount = async (attempt) => {
      void t.service.stop();
      return confirm(attempt);
    };
    await t.cycle();
    assert.equal(t.lastRound().status, 'cancelled');
    assert.deepEqual(t.hub.events, []);
    t.restart();
    await t.cycle();
    await t.cycle();
    assert.deepEqual(t.hub.events, ['review', 'reply', 'resolve']);
  } finally {
    t.cleanup();
  }
});
