import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeRefund, isFinal } from '../src/domain/refund-status.ts';

const at = new Date('2026-01-02T00:00:00Z');

test('descreve cada situação do estorno', () => {
  assert.equal(describeRefund({ kind: 'none' }), 'Sem estorno');
  assert.equal(describeRefund({ kind: 'requested', at }), 'Pedido em 2026-01-02T00:00:00.000Z');
  assert.equal(describeRefund({ kind: 'done', at, reason: 'defeito' }), 'Estornado em 2026-01-02T00:00:00.000Z: defeito');
});

test('só o estorno concluído é final', () => {
  assert.equal(isFinal({ kind: 'none' }), false);
  assert.equal(isFinal({ kind: 'requested', at }), false);
  assert.equal(isFinal({ kind: 'done', at, reason: 'defeito' }), true);
});
