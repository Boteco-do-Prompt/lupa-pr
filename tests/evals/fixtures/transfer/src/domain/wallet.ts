export type Wallet = { id: string; customerId: string; balance: number };

export interface WalletRepository {
  findById(id: string): Promise<Wallet | null>;
  move(from: string, to: string, cents: number): Promise<void>;
}
