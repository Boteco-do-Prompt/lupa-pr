import type { PrismaClient } from '@prisma/client';
import type { Payment } from '../domain/payment.ts';
import type { PaymentRepository } from '../domain/ports.ts';
import { toPayment } from './payment-mapper.ts';

export class PrismaPaymentRepository implements PaymentRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<Payment | null> {
    const row = await this.prisma.payment.findUnique({ where: { id }, include: { charges: true } });
    return row ? toPayment(row) : null;
  }

  async listByCustomer(customerId: string): Promise<Payment[]> {
    const rows = await this.prisma.payment.findMany({
      where: { customerId },
      include: { charges: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(toPayment);
  }

  async markRefunded(id: string, at: Date, reason: string): Promise<void> {
    await this.prisma.payment.update({ where: { id }, data: { refundedAt: at, refundReason: reason } });
  }
}
