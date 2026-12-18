Imagine duas execuções do código alterado ao mesmo tempo (duas requisições, dois workers, duas abas, um retry) e verifique se o resultado continua certo.

Procure:
- Condições de corrida: leitura e escrita concorrentes sem trava ou sem operação atômica, verificação seguida de ação (check-then-act) sem atomicidade, contador incrementado em memória.
- Estado global ou compartilhado mutável entre requisições, usuários ou threads.
- Operações que precisam ser idempotentes e não são: webhooks, mensagens de fila, retries, cliques duplos em ações de pagamento ou criação.
- Deadlocks, locks mantidos durante chamadas lentas, ordem de aquisição de locks inconsistente.
- No front-end: efeitos que disparam fora de ordem, resposta antiga sobrescrevendo uma mais nova, atualização de estado depois de o componente ser desmontado, falta de cancelamento.

Não aponte:
- Riscos teóricos em código que, pelo diff, roda só uma vez ou numa única thread.
- Pedidos genéricos de lock ou fila sem uma sequência concreta que leve ao erro.

Severidade típica: `blocker` quando a corrida corrompe dados ou duplica cobranças; `major` nos demais casos.
