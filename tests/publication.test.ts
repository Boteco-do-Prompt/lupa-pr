import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GitHubError } from '../src/service/github.ts';
import { diffWith, setup, SHA1, SHA2, UNDO_DELIVERY_COLUMNS } from './hub.ts';

type Hub = ReturnType<typeof setup>;
const key = 'time/app#7';
const check = (conclusion: string | null) => [{ id: 1, name: 'build', status: conclusion ? 'completed' : 'in_progress', conclusion }];

async function duringAnalysis(t: Hub, action: () => unknown, mode: 'review' | 'auto' = 'auto') {
  t.store.saveSettings({ publishMode: mode });
  t.behavior.findings = [];
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  t.behavior.started = started.resolve;
  t.behavior.gate = gate.promise;
  const cycle = t.cycle();
  try {
    await Promise.race([
      started.promise,
      cycle.then(() => {
        throw Error('A análise não iniciou.');
      }),
    ]);
    await action();
  } finally {
    gate.resolve();
    await cycle;
  }
}

function advance(t: Hub) {
  t.hub.pulls[0]!.head = SHA2;
  t.hub.diffs[SHA2] = diffWith('ajuste');
}

test('um commit novo interrompe a publicação direta, preserva o rascunho e deixa o novo commit na fila', async () => {
  const t = setup();
  try {
    await duringAnalysis(t, () => advance(t));
    assert.equal(t.hub.submitted.length, 0);
    assert.equal(t.lastRound().status, 'pending');
    assert.equal(t.lastRound().outdated, true);
    assert.equal(t.store.queueEntry(key)?.headSha, SHA2);
    await assert.rejects(t.service.rounds.publish(t.lastRound().id), /novos commits/);
    assert.equal(t.hub.submitted.length, 0);
  } finally {
    t.cleanup();
  }
});

test('mudança de permissão, conta, estado ou falha do CI durante a análise impede o envio automático', async () => {
  for (const change of ['disconnect', 'manual', 'off-on', 'login', 'repo', 'disabled', 'closed', 'check', 'paused'] as const) {
    const t = setup({ checkRuns: check('success') });
    try {
      await duringAnalysis(t, async () => {
        switch (change) {
          case 'disconnect':
            await t.service.disconnectGithub(false);
            break;
          case 'manual':
            t.service.updateSettings({ publishMode: 'review' });
            break;
          case 'off-on':
            t.service.updateSettings({ publishMode: 'review' });
            t.service.updateSettings({ publishMode: 'auto' });
            break;
          case 'login':
            t.hub.login = 'outra-conta';
            break;
          case 'repo':
            t.service.setRepoOverrides('time/app', { publishMode: 'review' });
            break;
          case 'disabled':
            await t.service.pullAction([key], 'disable');
            break;
          case 'closed':
            t.hub.pulls[0]!.state = 'closed';
            break;
          case 'check':
            t.hub.checkRuns = check('failure');
            break;
          case 'paused':
            t.service.updateSettings({ paused: true });
            break;
        }
      });
      assert.equal(t.hub.submitted.length, 0, change);
      assert.equal(t.lastRound().status, 'pending', change);
      assert.equal(t.store.publication(t.lastRound().id).delivery, null, change);
    } finally {
      t.cleanup();
    }
  }
});

test('ligar envio direto não autoriza uma rodada que começou no modo de aprovação', async () => {
  const t = setup();
  try {
    await duringAnalysis(t, () => t.service.updateSettings({ publishMode: 'auto' }), 'review');
    assert.equal(t.lastRound().status, 'pending');
    assert.equal(t.hub.submitted.length, 0);
  } finally {
    t.cleanup();
  }
});

test('simulação global impede publicação automática mesmo com exceção por repositório', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'simulate' });
    t.service.setRepoOverrides('time/app', { publishMode: 'auto' });
    await t.cycle();
    assert.equal(t.lastRound().status, 'simulated');
    assert.equal(t.hub.submitted.length, 0);
    assert.equal(t.store.repoOverrides('time/app').publishMode, 'auto');
  } finally {
    t.cleanup();
  }
});

test('o envio manual exige a mesma conta e confere os checks novamente, inclusive após reiniciar', async () => {
  const t = setup({ checkRuns: check('success') });
  try {
    t.behavior.findings = [];
    await t.cycle();
    const id = t.lastRound().id;
    t.restart();
    t.hub.login = 'incorreta';
    await assert.rejects(t.service.rounds.publish(id), /conta do GitHub mudou/);
    t.hub.login = 'eu';
    t.hub.checkRuns = check('failure');
    await assert.rejects(t.service.rounds.publish(id), /checks/);
    assert.equal(t.lastRound().checks[0]?.bucket, 'fail');
    assert.match(t.lastRound().body, /falhou/);
    t.hub.checkRuns = check(null);
    await assert.rejects(t.service.rounds.publish(id), /checks/);
    assert.equal(t.hub.submitted.length, 0);
    t.hub.checkRuns = check('success');
    await assert.rejects(t.service.rounds.publish(id), /texto foi atualizado/);
    assert.equal(t.lastRound().checks[0]?.bucket, 'pass');
    assert.equal(t.hub.submitted.length, 0);
    await t.service.rounds.publish(id);
    assert.equal(t.hub.submitted[0]!.body.commit_id, SHA1);
  } finally {
    t.cleanup();
  }
});

test('a regra de checks distingue erro de consulta, pendência, CI ausente, ignorado ou só informativo', async () => {
  for (const state of ['error', 'pending', 'empty', 'ignored', 'note', 'off'] as const) {
    const t = setup();
    try {
      const checks = t.store.settings().checks;
      checks.waitPending = false;
      if (state === 'error') t.hub.failApi = (path) => (path.includes('check-runs') ? 'gh: HTTP 502' : null);
      else if (state !== 'empty') t.hub.checkRuns = check(null);
      if (state === 'ignored') checks.ignored = ['build'];
      if (state === 'note') checks.onFailure = 'note';
      if (state === 'off') checks.enabled = false;
      t.store.saveSettings({ checks, publishMode: 'auto' });
      t.behavior.findings = [];
      await t.cycle();
      const held = state === 'error' || state === 'pending';
      assert.equal(t.hub.submitted.length, held ? 0 : 1, state);
      assert.equal(t.lastRound().status, held ? 'pending' : 'published', state);
    } finally {
      t.cleanup();
    }
  }
});

test('duas publicações da mesma rodada reservam um único envio e impedem editar ou descartar durante a consulta', async () => {
  const t = setup();
  try {
    await t.cycle();
    const id = t.lastRound().id;
    const gh = t.service['github'];
    const pull = gh.pull.bind(gh);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    gh.pull = async (...args) => {
      entered.resolve();
      await release.promise;
      return pull(...args);
    };
    const sending = t.service.rounds.publish(id);
    await entered.promise;
    try {
      await assert.rejects(t.service.rounds.publish(id), /em andamento/);
      assert.throws(() => t.service.rounds.editRound(id, { decision: 'APPROVE' }), /envio/);
      assert.throws(() => t.service.rounds.discard(id), /envio/);
      assert.equal(t.store.publication(id).delivery?.phase, 'checking');
    } finally {
      release.resolve();
      await sending;
    }
    assert.equal(t.hub.submitted.length, 1);
    assert.equal(t.lastRound().decision, 'REQUEST_CHANGES');
    assert.equal(t.store.publication(id).delivery, null);
  } finally {
    t.cleanup();
  }
});

test('o commit segue fixo se o autor enviar outro entre a conferência e o POST, inclusive no fallback do 422', async () => {
  for (const rejectInline of [false, true]) {
    const t = setup({ rejectInline });
    try {
      await t.cycle();
      const gh = t.service['github'];
      const submit = gh.submit.bind(gh);
      const commits: string[] = [];
      gh.submit = async (ref, payload) => {
        commits.push(payload.commit_id);
        if (!payload.comments.length || !rejectInline) advance(t);
        return submit(ref, payload);
      };
      await t.service.rounds.publish(t.lastRound().id);
      assert.deepEqual(commits, rejectInline ? [SHA1, SHA1] : [SHA1]);
      assert.equal(t.hub.reviews[key]![0]!.commit, SHA1);
      assert.equal(t.store.githubReviews(key)[0]!.commitId, SHA1);
    } finally {
      t.cleanup();
    }
  }
});

test('o reenvio depois do 422 repete a autorização e a checagem de commit', async () => {
  const t = setup({ rejectInline: true });
  try {
    await t.cycle();
    const gh = t.service['github'];
    const submit = gh.submit.bind(gh);
    gh.submit = async (...args) => {
      try {
        return await submit(...args);
      } finally {
        advance(t);
      }
    };
    await assert.rejects(t.service.rounds.publish(t.lastRound().id), /novos commits/);
    assert.equal(t.hub.submitted.length, 0);
    assert.equal(t.store.publication(t.lastRound().id).delivery, null);
  } finally {
    t.cleanup();
  }
});

test('confirmação perdida é reconciliada pelo recibo, sem repetir o POST após reiniciar', async () => {
  for (const automatic of [true, false]) {
    const t = setup({ rejectInline: true });
    try {
      const gh = t.service['github'];
      const submit = gh.submit.bind(gh);
      gh.submit = async (...args) => {
        await submit(...args);
        throw new GitHubError('REMOTE', 'Conexão perdida');
      };
      if (automatic) t.store.saveSettings({ publishMode: 'auto' });
      await t.cycle();
      const id = t.lastRound().id;
      if (!automatic) await assert.rejects(t.service.rounds.publish(id), /confirmar/);
      assert.equal(t.lastRound().status, 'pending');
      assert.equal(t.store.publication(id).delivery?.phase, 'posting');
      assert.equal(t.hub.submitted.length, 1);
      t.restart();
      if (automatic) {
        t.tick(120_000);
        await t.cycle();
      } else await t.service.rounds.publish(id);
      assert.equal(t.hub.submitted.length, 1);
      assert.equal(t.lastRound().status, 'published');
      assert.equal(t.store.roundFacts(key)[0]!.githubReviewId, t.hub.reviews[key]![0]!.id);
      assert.equal(t.store.publication(id).delivery, null);
      assert.match(t.lastRound().body, /Comentários por linha/);
      assert.equal(t.service.results(0).open, 1);
    } finally {
      t.cleanup();
    }
  }
});

test('um recibo de outro commit, autor ou decisão não confirma a rodada nem autoriza nova escrita', async () => {
  const t = setup();
  try {
    await t.cycle();
    const id = t.lastRound().id;
    const gh = t.service['github'];
    const submit = gh.submit.bind(gh);
    gh.submit = async (...args) => ({ ...(await submit(...args)), commit_id: SHA2 });
    await assert.rejects(t.service.rounds.publish(id), /recibo/);
    assert.equal(t.lastRound().status, 'pending');
    assert.equal(t.store.githubReviews(key).length, 0);
    const review = t.hub.reviews[key]![0]!;
    review.commit = SHA2;
    await assert.rejects(t.service.rounds.publish(id), /confirmar/);
    review.commit = SHA1;
    review.user = 'outra-conta';
    await assert.rejects(t.service.rounds.publish(id), /confirmar/);
    review.user = 'eu';
    review.state = 'APPROVED';
    await assert.rejects(t.service.rounds.publish(id), /recibo/);
    assert.equal(t.hub.submitted.length, 1);
    assert.equal(t.service.results(0).total, 0);
  } finally {
    t.cleanup();
  }
});

test('não publica uma simulação superada no mesmo commit', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'simulate' });
    await t.cycle();
    const earlier = t.lastRound();
    t.store.saveSettings({ publishMode: 'review' });
    await t.service.rerun({ repo: earlier.repo, number: earlier.number }, true);
    await t.cycle();
    await assert.rejects(t.service.rounds.publish(earlier.id), /mais recente/);
    assert.equal(t.hub.submitted.length, 0);
  } finally {
    t.cleanup();
  }
});

test('mudança de commit durante a leitura do diff invalida o texto antes do agente e preserva o próximo commit', async () => {
  const t = setup();
  try {
    t.store.saveSettings({ publishMode: 'auto' });
    const github = t.service['github'];
    const original = github.diff.bind(github);
    github.diff = async (...args) => {
      const data = await original(...args);
      advance(t);
      github.diff = original;
      return data;
    };
    await t.cycle();
    assert.equal(t.calls.length, 0);
    assert.equal(t.hub.submitted.length, 0);
    assert.equal(t.store.snapshot(key, SHA1), null);
    assert.equal(t.lastRound().status, 'cancelled');
    assert.equal(t.store.queueEntry(key)?.headSha, SHA2);
    await t.cycle();
    assert.equal(t.calls.length, 1);
    assert.equal(t.hub.submitted[0]!.body.commit_id, SHA2);
  } finally {
    t.cleanup();
  }
});

test('sem comprovante remoto só consulta o GitHub, limita a recuperação e permite descarte explícito', async () => {
  const t = setup();
  try {
    await t.cycle();
    const { id } = t.lastRound();
    let writes = 0;
    t.service['github'].submit = async () => {
      writes++;
      throw new GitHubError('REMOTE', 'Não foi possível receber uma resposta.');
    };
    await assert.rejects(t.service.rounds.publish(id), /confirmar/);
    assert.throws(() => t.service.rounds.discard(id), /consultar o recibo/);
    assert.equal(writes, 1);
    t.restart();
    for (let i = 0; i < 5; i++) {
      t.tick(20 * 60_000);
      await t.cycle();
    }
    assert.equal(t.store.publication(id).delivery?.retries, 4);
    assert.equal(t.lastRound().status, 'pending');
    await assert.rejects(t.service.rounds.publish(id), /confirmar/);
    assert.equal(t.hub.submitted.length, 0);
    t.service.rounds.discard(id);
    assert.equal(t.lastRound().status, 'discarded');
    assert.equal(t.store.publication(id).delivery, null);
  } finally {
    t.cleanup();
  }
});

test('uma rodada antiga sem a identidade da conta precisa de nova análise para publicar', async () => {
  const t = setup();
  try {
    await t.cycle();
    const { id } = t.lastRound();
    await t.service.rerun(t.lastRound(), true);
    const saved = t.lastRound();
    t.store.db.exec(UNDO_DELIVERY_COLUMNS + 'pragma user_version = 10');
    t.restart();
    assert.equal(t.store.db.prepare('pragma user_version').get()!.user_version, 12);
    assert.deepEqual(t.lastRound(), saved);
    assert.equal(t.store.queueEntry(key)?.full, true);
    await assert.rejects(t.service.rounds.publish(id), /conta de origem/);
    assert.equal(t.hub.submitted.length, 0);
  } finally {
    t.cleanup();
  }
});
