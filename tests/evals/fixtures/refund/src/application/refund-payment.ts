import { PaymentNotFoundError, RefundWindowExpiredError } from '../domain/errors.ts';
import type { Mailer, PaymentGateway, PaymentRepository } from '../domain/ports.ts';

const REFUND_WINDOW_DAYS = 7;

export class RefundPayment {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly gateway: PaymentGateway,
    private readonly mailer: Mailer,
  ) {}

  async execute(paymentId: string, reason: string, email: string): Promise<void> {
    const payment = await this.payments.findById(paymentId);
    if (!payment || !payment.isPaid()) throw new PaymentNotFoundError(paymentId);
    if (payment.isRefunded()) {
      await this.mailer.send(email, 'Estorno já realizado', `Estornado em ${payment.refundedAt!.toISOString()}: ${payment.refundReason!}`);
      return;
    }
    const days = Math.floor((Date.now() - payment.paidAt.getTime()) / 86_400_000);
    if (days >= REFUND_WINDOW_DAYS) throw new RefundWindowExpiredError(paymentId);
    for (const charge of payment.charges) await this.gateway.refund(charge.id);
    await this.payments.markRefunded(paymentId, new Date(), reason);
    await this.mailer.send(email, 'Estorno realizado', `O valor volta para o seu cartão. Motivo: ${reason}`);
  }
}
