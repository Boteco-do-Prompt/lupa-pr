export type RefundStatus = { kind: 'none' } | { kind: 'requested'; at: Date } | { kind: 'done'; at: Date; reason: string };

export function isFinal(status: RefundStatus): boolean {
  return status.kind === 'done';
}

export function describeRefund(status: RefundStatus): string {
  switch (status.kind) {
    case 'none':
      return 'Sem estorno';
    case 'requested':
      return `Pedido em ${status.at.toISOString()}`;
    case 'done':
      return `Estornado em ${status.at.toISOString()}: ${status.reason}`;
  }
}
