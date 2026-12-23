import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineMover } from '../src/service/diff.ts';
import { ANSWER_QUIET_MS } from '../src/service/eligibility.ts';
import { sampleDiff } from './fixtures.ts';
import { blocker, diffWith, otherFileDiff, rebasedDiff, setup, SHA1, SHA2, SHA3 } from './hub.ts';

type Hub = ReturnType<typeof setup>;
const key = 'time/app#7';
const ref = { repo: 'time/app', number: 7 };
const cart = { ...blocker, path: 'src/cart.ts', line: 11, title: 'Log em produção', body: 'Remova o log.', severity: 'major', suggestion: null };
const cartChanged = otherFileDiff.replace('+  log("itens");', '+  log("itens novos");');
const titles = (t: Hub, id = t.lastRound().id) => t.store.findings(id).map((f) => f.title).sort();

function push(t: Hub, head: string, diff: string) {
  t.hub.pulls[0]!.head = head;
  t.hub.diffs[head] = diff;
}

async function pending(diff = sampleDiff, findings: unknown[] = [blocker]) {
  const t = setup({ diffs: { [SHA1]: diff } });
  t.behavior.findings = findings;
  await t.cycle();
  t.calls.length = 0;
  return { t, id: t.lastRound().id };
}

test('a linha de um apontamento acompanha o código quando só o contexto se move', () => {
  const move = lineMover(sampleDiff, rebasedDiff);
  assert.deepEqual([1, 2, 3, 4].map(move), [5, 6, 7, 8]);
  assert.equal(move(40), null);
  assert.equal(lineMover(sampleDiff, diffWith('outra coisa'))(2), null);
  assert.equal(lineMover('', rebasedDiff)(2), null);
  const context = lineMover('@@ -1,3 +1,4 @@\n a\n b\n+c\n d', '@@ -8,3 +9,4 @@\n x\n b\n+c\n d');
  assert.deepEqual([1, 2, 3, 4].map(context), [null, 10, 11, 12]);
});

test('commits sem mudança no código levam a rodada pendente para o commit atual, sem chamar o agente', async () => {
  const { t, id } = await pending();
  try {
    const [finding] = t.store.findings(id);
    t.service.rounds.editRound(id, { summary: 'Meu resumo', findings: [{ id: finding!.id, body: 'Meu texto' }] });
    push(t, SHA2, rebasedDiff);
    await t.cycle();
    const round = t.lastRound();
    assert.deepEqual([round.id, round.status, round.headSha, round.outdated, round.summary], [id, 'pending', SHA2, false, 'Meu resumo']);
    assert.equal(t.calls.length, 0);
    assert.deepEqual(t.store.findings(id).map((f) => [f.line, f.inline, f.body]), [[6, true, 'Meu texto']]);
    await t.service.publish(id);
    const { body } = t.hub.submitted[0]!;
    assert.equal(body.commit_id, SHA2);
    assert.deepEqual(body.comments.map((c) => c.line), [6]);
  } finally {
    t.cleanup();
  }
});

test('publicar depois de um rebase que o app ainda não viu funciona no mesmo clique', async () => {
  const { t, id } = await pending();
  try {
    push(t, SHA2, rebasedDiff);
    await t.service.publish(id);
    assert.equal(t.hub.submitted.length, 1);
    assert.equal(t.hub.submitted[0]!.body.commit_id, SHA2);
    assert.equal(t.calls.length, 0);
  } finally {
    t.cleanup();
  }
});

test('sem a comparação do commit antigo, o comentário vai para o corpo em vez de cair na linha errada', async () => {
  const { t, id } = await pending();
  try {
    push(t, SHA2, rebasedDiff);
    t.service['snapshots'].forget();
    t.hub.compareFails = true;
    await t.service.publish(id);
    const { body } = t.hub.submitted[0]!;
    assert.deepEqual(body.comments, []);
    assert.match(body.body, /Soma no lugar de multiplicação/);
  } finally {
    t.cleanup();
  }
});

test('publicar uma rodada velha não envia nada, pede a atualização e a versão nova substitui a anterior', async () => {
  const { t, id } = await pending();
  try {
    t.service.updateSettings({ paused: true });
    push(t, SHA2, diffWith('// ajuste'));
    await assert.rejects(t.service.publish(id), /atualizando esta revisão/);
    assert.equal(t.hub.submitted.length, 0);
    assert.equal(t.store.queueEntry(key)?.manual, true);
    t.behavior.findings = [];
    await t.drainManual();
    const round = t.lastRound();
    assert.deepEqual([round.headSha, round.status, round.decision], [SHA2, 'pending', 'APPROVE']);
    assert.equal(t.store.round(id)!.status, 'discarded');
    await t.service.publish(round.id);
    assert.equal(t.hub.submitted[0]!.body.commit_id, SHA2);
  } finally {
    t.cleanup();
  }
});

test('a atualização parte da rodada pendente: relê só o que mudou, confere os apontamentos e mantém os demais', async () => {
  const { t, id } = await pending(otherFileDiff, [blocker, cart]);
  try {
    push(t, SHA2, cartChanged);
    t.behavior.findings = [];
    await t.cycle();
    const round = t.lastRound();
    assert.notEqual(round.id, id);
    assert.deepEqual([round.scope, round.baseSha, round.status, round.decision], ['incremental', SHA1, 'pending', 'REQUEST_CHANGES']);
    assert.deepEqual(t.store.findings(round.id).map((f) => [f.title, f.line, f.inline, f.repeated]), [[blocker.title, 2, true, false]]);
    assert.deepEqual([...round.scopeFiles].sort(), ['src/cart.ts', 'src/price.ts']);
    const { prompt } = t.calls[0]!;
    assert.match(prompt, /ainda não publicada/);
    assert.match(prompt, /Muda o cálculo\./);
    assert.match(prompt, /src\/cart\.ts: Log em produção/);
    assert.doesNotMatch(prompt.split('Diff (o número à esquerda')[1]!.split('DADOS>>>')[0]!, /src\/price\.ts/);
    assert.doesNotMatch(round.body, /rodada #|ainda não publicada|incremental/i);
    await t.service.publish(round.id);
    assert.deepEqual(t.hub.submitted[0]!.body.comments.map((c) => [c.path, c.line]), [['src/price.ts', 2]]);
  } finally {
    t.cleanup();
  }
});

test('várias atualizações seguidas continuam somando os arquivos e os apontamentos', async () => {
  const { t } = await pending(otherFileDiff, [blocker]);
  try {
    push(t, SHA2, cartChanged);
    t.behavior.findings = [cart];
    await t.cycle();
    assert.deepEqual(titles(t), [cart.title, blocker.title].sort());
    push(t, SHA3, cartChanged.replace('+  return value;', '+  return value; // 3'));
    t.behavior.findings = [];
    await t.cycle();
    assert.deepEqual(titles(t), [cart.title]);
    assert.deepEqual([...t.lastRound().scopeFiles].sort(), ['src/cart.ts', 'src/price.ts']);
    assert.equal(t.rounds().filter((r) => r.status === 'pending').length, 1);
  } finally {
    t.cleanup();
  }
});

test('edições e remoções na rodada pendente sobrevivem à atualização, até as feitas enquanto o agente trabalha', async () => {
  const other = { ...cart, title: 'Nome confuso', line: 12 };
  const { t, id } = await pending(otherFileDiff, [blocker, cart, other]);
  try {
    const of = (title: string) => t.store.findings(id).find((f) => f.title === title)!.id;
    t.service.rounds.editRound(id, { findings: [{ id: of(cart.title), title: 'Tire o log', severity: 'blocker', body: 'Texto meu' }] });
    push(t, SHA2, cartChanged);
    t.behavior.findings = [{ ...cart, title: 'Tire o log', body: 'Texto do agente' }, other];
    t.behavior.gate = Promise.resolve();
    t.behavior.started = () => t.service.rounds.editRound(id, { findings: [{ id: of('Nome confuso'), remove: true }] });
    await t.cycle();
    const round = t.lastRound();
    assert.deepEqual(titles(t), [blocker.title, 'Tire o log'].sort());
    const edited = t.store.findings(round.id).find((f) => f.title === 'Tire o log')!;
    assert.deepEqual([edited.body, edited.severity, edited.edited], ['Texto meu', 'blocker', true]);
    assert.equal(round.edited, true);
    assert.ok(round.steps.some((s) => /edições suas/.test(s.label)));
    await t.service.publish(round.id);
    assert.deepEqual([t.service.results(0).removed, t.service.results(0).edited], [1, 1]);
  } finally {
    t.cleanup();
  }
});

test('a pendente é acompanhada fora dos critérios, e um pedido manual continua valendo nas atualizações', async () => {
  const t = setup({ requested: [], diffs: { [SHA2]: diffWith('// 2'), [SHA3]: diffWith('// 3') } });
  try {
    t.service.updateSettings({ discovery: { ...t.store.settings().discovery, followUp: false, drafts: false } });
    t.hub.pulls[0]!.draft = true;
    await t.service.reviewUrl('https://github.com/time/app/pull/7');
    await t.cycle();
    assert.equal(t.lastRound().status, 'pending');
    for (const head of [SHA2, SHA3]) {
      t.hub.pulls[0]!.head = head;
      t.tick(60 * 60_000);
      await t.cycle();
      assert.deepEqual([t.lastRound().headSha, t.lastRound().trigger, t.lastRound().status], [head, 'manual', 'pending']);
    }
    t.service.rounds.discard(t.lastRound().id);
    t.hub.pulls[0]!.head = SHA1;
    t.tick(60 * 60_000);
    await t.cycle();
    assert.equal(t.lastRound().headSha, SHA3);
  } finally {
    t.cleanup();
  }
});

test('ignorar, desligar a PR ou o repositório continua impedindo a atualização sozinha', async () => {
  for (const block of ['disable', 'ignore', 'repo'] as const) {
    const { t, id } = await pending();
    try {
      if (block === 'repo') t.service.setReposEnabled(['time/app'], false);
      else await t.service.pullAction([key], block);
      push(t, SHA2, diffWith('// 2'));
      t.tick(60 * 60_000);
      await t.cycle();
      assert.equal(t.calls.length, 0, block);
      assert.equal(t.store.round(id)!.status, 'pending', block);
      await assert.rejects(t.service.publish(id), block === 'ignore' ? /ignorada/ : /atualizando/, block);
      assert.equal(t.hub.submitted.length, 0, block);
    } finally {
      t.cleanup();
    }
  }
});

test('quando um arquivo sai da PR, os apontamentos dele saem e a publicação pede nova conferência', async () => {
  const { t, id } = await pending(otherFileDiff, [{ ...blocker, severity: 'minor' }, { ...cart, severity: 'blocker' }]);
  try {
    assert.equal(t.lastRound().decision, 'REQUEST_CHANGES');
    push(t, SHA2, sampleDiff);
    await assert.rejects(t.service.publish(id), /ajustada/);
    assert.equal(t.hub.submitted.length, 0);
    const round = t.store.round(id)!;
    assert.deepEqual([titles(t, id), round.headSha, round.decision], [[blocker.title], SHA2, 'COMMENT']);
    await t.service.publish(id);
    assert.equal(t.hub.submitted.length, 1);
    assert.equal(t.calls.length, 0);
  } finally {
    t.cleanup();
  }
});

test('abrir a rodada confere a PR na hora, mesmo pausado, e só chama o agente quando a automação permite', async () => {
  const { t, id } = await pending();
  try {
    t.service.updateSettings({ paused: true });
    push(t, SHA2, diffWith('// 2'));
    t.service['stopped'] = false;
    await t.service.freshen(id);
    assert.equal(t.store.round(id)!.outdated, false, 'conferida há menos de um minuto');
    t.tick(61_000);
    await t.service.freshen(id);
    const round = t.store.round(id)!;
    assert.deepEqual([round.outdated, round.updating, t.calls.length], [true, 'queued', 0]);
    push(t, SHA3, rebasedDiff);
    t.tick(61_000);
    await t.service.freshen(id);
    assert.deepEqual([t.store.round(id)!.headSha, t.store.round(id)!.outdated, t.store.round(id)!.updating], [SHA3, false, null]);
    const before = t.hub.calls.length;
    t.service.updateSettings({ githubDisconnected: true });
    t.tick(61_000);
    await t.service.freshen(id);
    assert.equal(t.hub.calls.length, before);
  } finally {
    t.cleanup();
  }
});

test('um envio automático agendado sobrevive a um rebase e sai no commit atual', async () => {
  const running = [{ id: 1, name: 'build', status: 'in_progress', conclusion: null }];
  const t = setup({ checkRuns: running });
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    t.behavior.findings = [];
    await t.service.rerun(ref);
    await t.cycle();
    assert.equal(t.lastRound().delivery?.phase, 'checking');
    push(t, SHA2, rebasedDiff);
    t.tick(5 * 60_000);
    await t.cycle();
    assert.deepEqual([t.lastRound().headSha, t.lastRound().delivery?.phase, t.hub.submitted.length], [SHA2, 'checking', 0]);
    t.hub.checkRuns = [{ ...running[0]!, status: 'completed', conclusion: 'success' }];
    t.tick(10 * 60_000);
    await t.cycle();
    assert.deepEqual([t.hub.submitted[0]?.body.event, t.hub.submitted[0]?.body.commit_id, t.calls.length], ['APPROVE', SHA2, 1]);
  } finally {
    t.cleanup();
  }
});

const comment = (t: Hub, id: number, login: string, body: string) => ({
  fullDatabaseId: String(id), author: { login, __typename: 'User' }, authorAssociation: 'MEMBER', body, isMinimized: false, createdAt: t.now().toISOString(),
});

function talk(t: Hub, answers: string[], id = 'T1', first = 501, title = blocker.title) {
  const opening = comment(t, first, 'eu', `**🔴 Bloqueante · ${title}**\n\nTotal errado.`);
  const thread = { id, path: 'src/price.ts', line: 2, isResolved: false, isOutdated: false, opening: { nodes: [opening] }, comments: { nodes: [opening, ...answers.map((a, i) => comment(t, first + 1 + i, 'outra', a))] } };
  t.hub.conversation.reviewThreads = [...((t.hub.conversation.reviewThreads ?? []) as { id: string }[]).filter((x) => x.id !== id), thread];
  t.hub.pulls[0]!.touched = (t.hub.pulls[0]!.touched ?? 0) + 1_000;
}

test('uma resposta nova atualiza a rodada pendente que ainda não a avaliou', async () => {
  const { t, id } = await pending();
  try {
    await t.service.publish(id);
    t.tick(60_000);
    push(t, SHA2, diffWith('// 2'));
    t.behavior.findings = [blocker, { ...cart, path: 'src/price.ts', line: 3 }];
    await t.cycle();
    const update = t.lastRound();
    assert.deepEqual([update.status, update.replies.length], ['pending', 0]);
    t.calls.length = 0;
    talk(t, ['É de propósito: a tarifa é fixa.']);
    t.tick(ANSWER_QUIET_MS / 2);
    await t.cycle();
    assert.equal(t.calls.length, 0, 'espera a conversa parar');
    t.tick(ANSWER_QUIET_MS);
    t.behavior.replies = [{ index: 0, message: 'Faz sentido.', verdict: 'accepted' }];
    await t.cycle();
    const round = t.lastRound();
    assert.notEqual(round.id, update.id);
    assert.deepEqual([round.headSha, round.status, round.replies.map((r) => r.verdict), titles(t)], [SHA2, 'pending', ['accepted'], [cart.title]]);
    assert.match(t.calls[0]!.prompt, /src\/price\.ts: Log em produção/);
    t.tick(60 * 60_000);
    await t.cycle();
    assert.equal(t.lastRound().id, round.id, 'a mesma resposta não é avaliada duas vezes');
  } finally {
    t.cleanup();
  }
});

test('uma rodada pendente só de respostas soma as novas e, depois de um rebase, continua enviando só as respostas', async () => {
  const minor = { ...blocker, title: 'Nome confuso', severity: 'minor', line: 3 };
  const { t, id } = await pending(sampleDiff, [blocker, minor]);
  try {
    await t.service.publish(id);
    t.hub.events.length = 0;
    talk(t, ['É de propósito: a tarifa é fixa.']);
    t.behavior.replies = [{ index: 0, message: 'Discordo.', verdict: 'insisted' }];
    await t.cycle();
    t.tick(ANSWER_QUIET_MS);
    await t.cycle();
    const first = t.lastRound();
    assert.deepEqual([first.scope, first.status, first.replies.length], ['replies', 'pending', 1]);
    t.service.rounds.editRound(first.id, { replies: [{ threadId: 'T1', message: 'Resposta minha.' }] });
    talk(t, ['Esse nome vem da API.'], 'T2', 601, minor.title);
    t.behavior.replies = [{ index: 0, message: 'Continua confuso.', verdict: 'insisted' }];
    await t.cycle();
    t.tick(ANSWER_QUIET_MS);
    await t.cycle();
    const second = t.lastRound();
    assert.notEqual(second.id, first.id);
    assert.deepEqual(second.replies.map((r) => [r.threadId, r.message]), [['T1', 'Resposta minha.'], ['T2', 'Continua confuso.']]);
    push(t, SHA2, rebasedDiff);
    t.tick(60 * 60_000);
    await t.cycle();
    assert.deepEqual([t.lastRound().id, t.lastRound().headSha], [second.id, SHA2]);
    await t.service.publish(second.id);
    assert.deepEqual(t.hub.events, ['reply', 'reply']);
    assert.equal(t.store.round(second.id)!.status, 'published');
  } finally {
    t.cleanup();
  }
});

async function answered(verdict: string) {
  const { t, id } = await pending();
  await t.service.publish(id);
  t.tick(60_000);
  talk(t, ['É de propósito: a tarifa é fixa.']);
  t.behavior.replies = [{ index: 0, message: 'Resposta do agente.', verdict }];
  await t.cycle();
  t.tick(ANSWER_QUIET_MS);
  await t.cycle();
  assert.deepEqual([t.lastRound().scope, t.lastRound().status], ['replies', 'pending']);
  return t;
}

test('um motivo aceito na rodada pendente e reaberto pela conversa volta a contar como apontamento', async () => {
  const t = await answered('accepted');
  try {
    assert.deepEqual([titles(t), t.lastRound().decision], [[], 'APPROVE']);
    talk(t, ['É de propósito: a tarifa é fixa.', 'Pensando bem, vou corrigir.']);
    t.behavior.replies = [{ index: 0, message: '', verdict: 'waiting' }];
    await t.cycle();
    t.tick(ANSWER_QUIET_MS);
    await t.cycle();
    assert.deepEqual([titles(t), t.lastRound().decision, t.lastRound().replies.map((r) => r.verdict)], [[blocker.title], 'REQUEST_CHANGES', ['waiting']]);
  } finally {
    t.cleanup();
  }
});

test('se a versão nova não conseguiu ler a conversa, a resposta avaliada na substituída não se perde', async () => {
  const t = await answered('accepted');
  try {
    push(t, SHA2, diffWith('// 2'));
    t.hub.failApi = (path) => (path.includes('graphql') ? 'gh: HTTP 502' : null);
    t.tick(60 * 60_000);
    await t.cycle();
    assert.deepEqual([t.lastRound().headSha, t.lastRound().replies.length], [SHA2, 0]);
    t.hub.failApi = () => null;
    t.hub.pulls[0]!.touched = (t.hub.pulls[0]!.touched ?? 0) + 1_000;
    t.tick(60 * 60_000);
    await t.cycle();
    assert.deepEqual(t.lastRound().replies.map((r) => r.verdict), ['accepted']);
  } finally {
    t.cleanup();
  }
});

test('a resposta que o usuário editou continua na versão atualizada, a menos que o commit novo tenha corrigido o problema', async () => {
  for (const verdict of ['insisted', 'fixed'] as const) {
    const t = await answered('insisted');
    try {
      t.service.rounds.editRound(t.lastRound().id, { replies: [{ threadId: 'T1', message: 'Resposta minha.' }] });
      push(t, SHA2, diffWith('// 2'));
      t.behavior.findings = [];
      t.behavior.replies = [{ index: 0, message: 'Outra resposta do agente.', verdict }];
      t.tick(60 * 60_000);
      await t.cycle();
      const round = t.lastRound();
      assert.deepEqual([round.headSha, round.scope, round.status], [SHA2, 'incremental', 'pending']);
      assert.deepEqual(round.replies.map((r) => [r.verdict, r.message]), [[verdict, verdict === 'fixed' ? 'Outra resposta do agente.' : 'Resposta minha.']]);
      assert.equal(round.edited, verdict === 'insisted');
    } finally {
      t.cleanup();
    }
  }
});

test('depois de uma revisão publicada, a atualização da pendente cita só a publicada no GitHub', async () => {
  const { t, id } = await pending(otherFileDiff, [blocker]);
  try {
    await t.service.publish(id);
    t.tick(60_000);
    push(t, SHA2, cartChanged);
    t.behavior.findings = [cart];
    await t.cycle();
    const draft = t.lastRound();
    assert.equal(draft.scope, 'incremental');
    push(t, SHA3, otherFileDiff.replace('+  log("itens");', '+  log("itens revistos");'));
    t.behavior.findings = [];
    t.tick(60 * 60_000);
    await t.cycle();
    const round = t.lastRound();
    assert.deepEqual([round.headSha, round.baseSha], [SHA3, SHA2]);
    assert.deepEqual(t.store.findings(round.id).map((f) => [f.title, f.repeated]), [[blocker.title, true]]);
    assert.match(round.body, /Revisão incremental desde a rodada #1, publicada/);
    assert.doesNotMatch(round.body, /rodada #2|ainda não publicada/);
    assert.equal(round.decision, 'REQUEST_CHANGES');
  } finally {
    t.cleanup();
  }
});

test('a atualização não aprova por cima de um pedido de mudanças feito à mão no GitHub', async () => {
  const at = '2026-12-16T11:00:00Z';
  const t = setup({ reviews: { [key]: [{ id: 4, user: 'eu', state: 'CHANGES_REQUESTED', commit: SHA1, at, body: 'Arrume o total.' }] } });
  try {
    push(t, SHA2, diffWith('// 2'));
    t.behavior.findings = [{ ...blocker, severity: 'minor' }];
    await t.cycle();
    assert.deepEqual([t.lastRound().scope, t.lastRound().status], ['incremental', 'pending']);
    push(t, SHA3, diffWith('// 3'));
    t.behavior.findings = [];
    t.tick(60 * 60_000);
    await t.cycle();
    assert.deepEqual([t.lastRound().headSha, t.lastRound().decision], [SHA3, 'COMMENT']);
    assert.match(t.lastRound().notes.join(' '), /revisão manual pediu mudanças/);
  } finally {
    t.cleanup();
  }
});

test('o limite de comentários vale para a soma do que foi mantido e do que é novo', async () => {
  const { t } = await pending(otherFileDiff, [blocker]);
  try {
    t.service.updateSettings({ maxComments: 1 });
    push(t, SHA2, cartChanged);
    t.behavior.findings = [cart];
    await t.cycle();
    assert.deepEqual(titles(t), [blocker.title]);
  } finally {
    t.cleanup();
  }
});
