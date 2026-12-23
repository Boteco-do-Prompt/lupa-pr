import type { Payment } from '../domain/payment.ts';
import type { PaymentRepository } from '../domain/ports.ts';

export class LastPayment {
  constructor(private readonly payments: PaymentRepository) {}

  async execute(customerId: string): Promise<Payment | null> {
    const payments = await this.payments.listByCustomer(customerId);
    return payments.at(-1) ?? null;
  }
}
