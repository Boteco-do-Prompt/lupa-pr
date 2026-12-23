import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Payment } from '../src/domain/payment.ts';
import { refundNotice } from '../src/application/refund-notice.ts';

const base = { id: 'p1', customerId: 'c1', amount: { cents: 1000, currency: 'BRL' as const }, charges: [], paidAt: null, receiptUrl: null, refundedAt: null, refundReason: null };

test('sem estorno não há aviso', () => {
  assert.equal(refundNotice(new Payment(base)), null);
});

test('o aviso traz a data e o motivo', () => {
  const payment = new Payment({ ...base, refundedAt: new Date('2026-01-02T00:00:00Z'), refundReason: 'defeito' });
  assert.equal(refundNotice(payment), 'Estornado em 2026-01-02T00:00:00.000Z: defeito');
});
