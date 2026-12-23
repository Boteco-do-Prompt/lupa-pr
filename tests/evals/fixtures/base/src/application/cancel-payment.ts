import { daysBetween, type Clock } from '../domain/clock.ts';
import { PaymentNotFoundError, CancelWindowExpiredError } from '../domain/errors.ts';
import type { PaymentRepository } from '../domain/ports.ts';

const CANCEL_WINDOW_DAYS = 2;

export class CancelPayment {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly clock: Clock,
  ) {}

  async execute(paymentId: string): Promise<void> {
    const payment = await this.payments.findById(paymentId);
    if (!payment) throw new PaymentNotFoundError(paymentId);
    const now = this.clock.now();
    if (payment.isPaid() && daysBetween(payment.paidAt, now) > CANCEL_WINDOW_DAYS) throw new CancelWindowExpiredError(paymentId);
    await this.payments.markRefunded(paymentId, now, 'cancelamento');
  }
}
