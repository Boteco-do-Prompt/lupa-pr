import type { Payment } from '../domain/payment.ts';

export function refundNotice(payment: Payment): string | null {
  if (!payment.isRefunded()) return null;
  return `Estornado em ${payment.refundedAt!.toISOString()}: ${payment.refundReason!}`;
}
