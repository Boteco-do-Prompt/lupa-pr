import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GitHubError } from '../src/service/github.ts';
import type { RoundDetail } from '../src/service/types.ts';
import { diffWith, setup, SHA1, SHA2 } from './hub.ts';

type Hub = ReturnType<typeof setup>;
const key = 'time/app#7';
const check = (conclusion: string | null) => [{ id: 1, name: 'build', status: conclusion ? 'completed' : 'in_progress', conclusion }];
const offline = () => new GitHubError('REMOTE', 'Falha ao falar com o GitHub.');

function auto(over: Parameters<typeof setup>[0] = {}) {
  const t = setup(over);
  t.store.saveSettings({ publishMode: 'auto' });
  t.behavior.findings = [];
  return t;
}

function failConfirmations(t: Hub, times: number) {
  const publication = t.service.rounds.publication as unknown as { confirmAccount: (attempt: unknown) => Promise<void> };
  const confirm = publication.confirmAccount.bind(publication);
  let left = times;
  publication.confirmAccount = async (attempt) => {
    if (left-- > 0) throw offline();
    return confirm(attempt);
  };
}

async function whileAnalyzing(t: Hub, action: () => unknown) {
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  t.behavior.started = started.resolve;
  t.behavior.gate = gate.promise;
  const cycle = t.cycle();
  try {
    await started.promise;
    await action();
  } finally {
    gate.resolve();
    await cycle;
  }
}

test('uma falha passageira antes do envio direto é repetida sem clique, sem nova análise e com um aviso só no fim', async () => {
  const t = auto();
  try {
    const events: [string, string | undefined][] = [];
    t.service.on('round', (round: RoundDetail) => events.push([round.status, round.delivery?.phase]));
    failConfirmations(t, 1);
    await t.cycle();
    const { id, status, delivery } = t.lastRound();
    assert.deepEqual([status, delivery?.phase, delivery?.automatic, t.hub.submitted.length], ['pending', 'checking', true, 0]);
    t.tick(60_000);
    await t.cycle();
    assert.equal(t.hub.submitted.length, 1);
    assert.equal(t.calls.length, 1);
    assert.deepEqual([t.store.round(id)!.status, t.store.round(id)!.delivery], ['published', null]);
    assert.deepEqual(events, [
      ['pending', 'checking'],
      ['published', undefined],
    ]);
  } finally {
    t.cleanup();
  }
});

test('o envio agendado sobrevive à reinicialização', async () => {
  const t = auto();
  try {
    failConfirmations(t, 1);
    await t.cycle();
    t.restart();
    assert.equal(t.lastRound().delivery?.phase, 'checking');
    t.tick(60_000);
    await t.cycle();
    assert.equal(t.hub.submitted.length, 1);
    assert.equal(t.calls.length, 1);
  } finally {
    t.cleanup();
  }
});

test('depois de quatro novas falhas o app para de insistir e espera o clique', async () => {
  const t = auto();
  try {
    failConfirmations(t, 5);
    await t.cycle();
    for (let i = 0; i < 4; i++) {
      assert.equal(t.lastRound().delivery?.phase, 'checking');
      t.tick(20 * 60_000);
      await t.cycle();
    }
    assert.deepEqual([t.lastRound().status, t.lastRound().delivery, t.hub.submitted.length], ['pending', null, 0]);
    t.tick(3_600_000);
    await t.cycle();
    assert.equal(t.hub.submitted.length, 0);
    await t.service.rounds.publish(t.lastRound().id);
    assert.equal(t.hub.submitted.length, 1);
  } finally {
    t.cleanup();
  }
});

test('a aprovação de um pedido manual sai sozinha quando os checks em andamento terminam', async () => {
  const t = auto({ checkRuns: check(null) });
  try {
    await t.service.rerun({ repo: 'time/app', number: 7 });
    await t.cycle();
    for (let i = 0; i < 6; i++) {
      assert.deepEqual([t.lastRound().status, t.lastRound().delivery?.phase, t.hub.submitted.length], ['pending', 'checking', 0]);
      t.tick(5 * 60_000);
      await t.cycle();
    }
    const waits = t.lastRound().steps.filter((s) => /ainda estão em andamento/.test(s.label));
    assert.equal(waits.length, 1);
    t.hub.checkRuns = check('success');
    t.tick(5 * 60_000);
    await t.cycle();
    assert.equal(t.hub.submitted[0]!.body.event, 'APPROVE');
    assert.equal(t.lastRound().status, 'published');
  } finally {
    t.cleanup();
  }
});

test('checks que falham ou nunca terminam devolvem a decisão ao usuário', async () => {
  for (const outcome of ['failure', 'forever'] as const) {
    const t = auto({ checkRuns: check(null) });
    try {
      await t.service.rerun({ repo: 'time/app', number: 7 });
      await t.cycle();
      if (outcome === 'failure') t.hub.checkRuns = check('failure');
      t.tick(outcome === 'failure' ? 5 * 60_000 : 25 * 3_600_000);
      await t.cycle();
      assert.deepEqual([t.lastRound().status, t.lastRound().delivery, t.hub.submitted.length], ['pending', null, 0], outcome);
    } finally {
      t.cleanup();
    }
  }
});

test('mudar o modo, editar ou publicar encerra o envio agendado', async () => {
  for (const action of ['mode', 'edit', 'publish', 'discard'] as const) {
    const t = auto();
    try {
      failConfirmations(t, 1);
      await t.cycle();
      const { id } = t.lastRound();
      if (action === 'mode') {
        t.service.updateSettings({ publishMode: 'review' });
        t.service.updateSettings({ publishMode: 'auto' });
      }
      if (action === 'edit') t.service.rounds.editRound(id, { summary: 'Outro texto' });
      if (action === 'publish') await t.service.rounds.publish(id);
      if (action === 'discard') t.service.rounds.discard(id);
      assert.equal(t.store.round(id)!.delivery, null, action);
      t.tick(3_600_000);
      await t.cycle();
      assert.equal(t.hub.submitted.length, action === 'publish' ? 1 : 0, action);
    } finally {
      t.cleanup();
    }
  }
});

test('mudar outro repositório ou um ajuste sem relação não interrompe a publicação direta', async () => {
  const changes: Record<string, (t: Hub) => void> = {
    repo: (t) => t.service.setReposEnabled(['time/outro'], false),
    owner: (t) => t.service.setOwnerEnabled('outra-org', false),
    overrides: (t) => t.service.setRepoOverrides('time/outro', { publishMode: 'review' }),
    pull: (t) => t.service.updateSettings({ maxComments: 5, answerReplies: true }),
    schedule: (t) => t.service.updateSettings({ schedule: { ...t.store.settings().schedule, start: '07:00' } }),
  };
  for (const [name, change] of Object.entries(changes)) {
    const t = auto();
    try {
      t.store.seeRepo('time/outro');
      await whileAnalyzing(t, () => change(t));
      assert.equal(t.hub.submitted.length, 1, name);
      assert.equal(t.lastRound().status, 'published', name);
    } finally {
      t.cleanup();
    }
  }
});

test('a regra do próprio repositório prevalece quando só o modo geral muda', async () => {
  const t = auto();
  try {
    t.service.setRepoOverrides('time/app', { publishMode: 'auto' });
    await whileAnalyzing(t, () => t.service.updateSettings({ publishMode: 'review' }));
    assert.equal(t.hub.submitted.length, 1);
  } finally {
    t.cleanup();
  }
});

test('cancelar outro pedido do mesmo commit não impede publicar a rodada pendente à mão', async () => {
  const t = setup();
  try {
    await t.cycle();
    const { id } = t.lastRound();
    await t.service.pullAction([key], 'review');
    t.service.cancel(key);
    assert.equal(t.store.facts(key)!.skipSha, SHA1);
    await t.service.rounds.publish(id);
    assert.equal(t.hub.submitted.length, 1);
  } finally {
    t.cleanup();
  }
});

test('limpar registros ou cache durante a revisão espera e deixa publicar; limpar o histórico interrompe', async () => {
  for (const scope of ['logs', 'cache', 'history'] as const) {
    const t = auto();
    try {
      let clearing: Promise<unknown> | undefined;
      await whileAnalyzing(t, () => {
        clearing = t.service.clearData(scope);
      });
      await clearing;
      assert.equal(t.hub.submitted.length, scope === 'history' ? 0 : 1, scope);
      if (scope !== 'history') assert.equal(t.lastRound().status, 'published', scope);
    } finally {
      t.cleanup();
    }
  }
});

test('descartar a simulação mais nova libera a publicação da anterior', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'simulate' });
    await t.cycle();
    const first = t.lastRound().id;
    await t.service.rerun({ repo: 'time/app', number: 7 }, true);
    await t.cycle();
    await assert.rejects(t.service.rounds.publish(first), /mais recente/);
    t.service.rounds.discard(t.lastRound().id);
    await t.service.rounds.publish(first);
    assert.equal(t.store.round(first)!.status, 'published');
  } finally {
    t.cleanup();
  }
});

test('um envio sem confirmação pode ser conferido e descartado mesmo depois de um commit novo', async () => {
  for (const arrived of [true, false]) {
    const t = setup();
    try {
      await t.cycle();
      const { id } = t.lastRound();
      const github = t.service['github'];
      const submit = github.submit.bind(github);
      github.submit = async (...args) => {
        if (arrived) await submit(...args);
        throw offline();
      };
      await assert.rejects(t.service.rounds.publish(id), /confirmar/);
      t.store.saveSettings({ paused: true });
      t.hub.pulls[0]!.head = SHA2;
      t.hub.diffs[SHA2] = diffWith('ajuste');
      await t.sync();
      const [row] = t.service.list('pending', { page: 1, pageSize: 5 })!.rows as RoundDetail[];
      assert.deepEqual([row!.outdated, row!.delivery?.phase, row!.delivery?.checkedMissing], [true, 'posting', false]);
      if (arrived) {
        await t.service.rounds.publish(id);
        assert.equal(t.store.round(id)!.status, 'published');
      } else {
        await assert.rejects(t.service.rounds.publish(id), /confirmar/);
        assert.equal(t.store.round(id)!.delivery?.checkedMissing, true);
        t.service.rounds.discard(id);
        assert.equal(t.store.round(id)!.status, 'discarded');
      }
    } finally {
      t.cleanup();
    }
  }
});
