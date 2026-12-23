import type { Payment } from './payment.ts';

export interface PaymentRepository {
  findById(id: string): Promise<Payment | null>;
  listByCustomer(customerId: string): Promise<Payment[]>;
  markRefunded(id: string, at: Date, reason: string): Promise<void>;
}

export interface PaymentGateway {
  refund(chargeId: string): Promise<void>;
}

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}
