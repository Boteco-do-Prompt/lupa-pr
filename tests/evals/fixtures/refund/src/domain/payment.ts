import type { Money } from './money.ts';

export type Charge = { readonly id: string; readonly installment: number; readonly amount: Money };

export type PaidPayment = Payment & { readonly paidAt: Date; readonly receiptUrl: string };

export type PaymentProps = {
  id: string;
  customerId: string;
  amount: Money;
  charges: readonly Charge[];
  paidAt: Date | null;
  receiptUrl: string | null;
  refundedAt: Date | null;
  refundReason: string | null;
};

export class Payment {
  readonly id: string;
  readonly customerId: string;
  readonly amount: Money;
  readonly charges: readonly Charge[];
  readonly paidAt: Date | null;
  readonly receiptUrl: string | null;
  readonly refundedAt: Date | null;
  readonly refundReason: string | null;

  constructor(props: PaymentProps) {
    this.id = props.id;
    this.customerId = props.customerId;
    this.amount = props.amount;
    this.charges = props.charges;
    this.paidAt = props.paidAt;
    this.receiptUrl = props.receiptUrl;
    this.refundedAt = props.refundedAt;
    this.refundReason = props.refundReason;
  }

  isPaid(): this is PaidPayment {
    return this.paidAt !== null && this.receiptUrl !== null;
  }

  belongsTo(customerId: string): boolean {
    return this.customerId === customerId;
  }

  installments(): number {
    return this.charges.length;
  }

  isRefunded(): boolean {
    return this.refundedAt !== null && this.refundReason !== null;
  }
}
