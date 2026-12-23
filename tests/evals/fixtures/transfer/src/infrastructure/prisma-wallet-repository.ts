import type { PrismaClient } from '@prisma/client';
import type { Wallet, WalletRepository } from '../domain/wallet.ts';

export class PrismaWalletRepository implements WalletRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findById(id: string): Promise<Wallet | null> {
    return this.prisma.wallet.findUnique({ where: { id } });
  }

  async move(from: string, to: string, cents: number): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.wallet.update({ where: { id: from }, data: { balance: { decrement: cents } } }),
      this.prisma.wallet.update({ where: { id: to }, data: { balance: { increment: cents } } }),
    ]);
  }
}
