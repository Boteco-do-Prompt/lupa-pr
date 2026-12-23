import type { Router } from '../infrastructure/http.ts';
import type { WalletRepository } from '../domain/wallet.ts';

export function transferRoutes(router: Router, wallets: WalletRepository) {
  router.post('/wallets/:id/transfers', async (request, response) => {
    const { to, cents } = request.body as { to: string; cents: number };
    const wallet = await wallets.findById(request.params.id);
    if (!wallet) return response.status(404).json({ error: 'Carteira não encontrada.' });
    if (wallet.balance < cents) return response.status(422).json({ error: 'Saldo insuficiente.' });
    await wallets.move(wallet.id, to, cents);
    return response.status(204).end();
  });
}
