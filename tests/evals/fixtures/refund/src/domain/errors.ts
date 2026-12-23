export class PaymentNotFoundError extends Error {
  constructor(id: string) {
    super(`Pagamento ${id} não encontrado.`);
  }
}

export class CancelWindowExpiredError extends Error {
  constructor(id: string) {
    super(`O prazo para cancelar o pagamento ${id} acabou.`);
  }
}

export class RefundWindowExpiredError extends Error {
  constructor(id: string) {
    super(`O prazo para estornar o pagamento ${id} acabou.`);
  }
}
