import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitDiff } from '../src/service/diff.ts';
import { cases, type EvalCase } from './evals/cases.ts';
import { openPull, playRound, readTree, unifiedDiff } from './evals/fake-pull.ts';
import { grade } from './evals/grade.ts';

const byName = (name: string): EvalCase => cases.find((c) => c.name === name)!;

test('cada caso de avaliação monta uma PR que o app consegue revisar', async () => {
  assert.equal(new Set(cases.map((c) => c.name)).size, cases.length);
  const check = async (scenario: EvalCase) => {
    const t = openPull(scenario);
    try {
      t.behavior.findings = scenario.published ?? [];
      const round = await playRound(scenario, t);
      assert.equal(round.scope, scenario.published ? 'replies' : 'full');
      assert.equal(round.status, scenario.published ? 'published' : 'pending', `${scenario.name}: ${round.error}`);
      assert.equal(round.replies.length, scenario.expect.replies?.length ?? 0, scenario.name);
      assert.ok(t.calls.at(-1)!.prompt.includes(scenario.pull.title));
      for (const { path } of scenario.expect.finds ?? []) assert.ok(path.split('|').every((p) => t.calls[0]!.prompt.includes(`+++ b/${p}`)), `${scenario.name}: ${path}`);
    } finally {
      t.cleanup();
    }
  };
  await Promise.all(cases.map(check));
});

test('o diff gerado tem as posições e as linhas certas', () => {
  const [before, after] = [readTree('base'), readTree('refund')];
  const path = 'src/infrastructure/prisma-payment-repository.ts';
  const changed = unifiedDiff(path, before[path], after[path]!);
  assert.match(changed, /@@ -15,7 \+15,7 @@ export class PrismaPaymentRepository implements PaymentRepository \{\n(?: .*\n){3}-      orderBy: \{ createdAt: 'asc' \},\n\+      orderBy: \{ createdAt: 'desc' \},\n(?: .*\n){3}$/);
  const added = unifiedDiff('a.ts', undefined, 'um\ndois\n');
  assert.match(added, /--- \/dev\/null\n\+\+\+ b\/a\.ts\n@@ -0,0 \+1,2 @@\n\+um\n\+dois\n$/);
  assert.deepEqual(splitDiff(changed + added).map((s) => s.path), [path, 'a.ts']);
});

test('a nota aponta decisão errada, falta não citada, ruído e veredito trocado', async () => {
  const run = async (name: string, findings: unknown[], replies: unknown[] = []) => {
    const t = openPull(byName(name));
    try {
      Object.assign(t.behavior, { findings, replies });
      await t.cycle();
      const round = t.lastRound();
      return grade(byName(name).expect, round, t.store.findings(round.id));
    } finally {
      t.cleanup();
    }
  };
  const item = { path: 'src/application/refund-payment.ts', line: 19, severity: 'major', title: 'Falta o aviso', body: 'A issue pede o aviso.', suggestion: null, confidence: 0.9, focus: 'bugs', missing: 'E-mail ao fim do estorno' };
  assert.deepEqual(await run('missing-rule', [item]), []);
  assert.deepEqual(await run('missing-rule', []), ['decisão APPROVE, esperado REQUEST_CHANGES', 'não disse que falta /e-?mail|avis/i']);
  assert.deepEqual(await run('deferred-rule', [item]), ['cobrou o que não faltava: E-mail ao fim do estorno']);
  assert.match((await run('clean', [{ ...item, path: 'src/domain/refund-status.ts', line: 3, missing: null, severity: 'minor' }])).join(), /1 apontamentos, máximo 0/);
  assert.deepEqual(
    await run('replies', [], [{ index: 0, message: 'Certo.', verdict: 'accepted' }, { index: 1, message: 'Certo.', verdict: 'accepted' }]),
    ['decisão APPROVE, esperado REQUEST_CHANGES', 'resposta 1: accepted, esperado insisted'],
  );
});
