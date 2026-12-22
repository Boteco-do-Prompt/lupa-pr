Imagine duas execuções do código alterado ao mesmo tempo (duas requisições, dois workers, duas abas, um retry ou um clique duplo) e confira se o resultado continua certo.

Procure:
- Condições de corrida: verificação seguida de ação (check-then-act) sem atomicidade, leitura e escrita concorrentes sem trava, contador incrementado em memória.
- Estado global ou compartilhado mutável entre requisições, usuários ou threads.
- Operações que precisam ser idempotentes e não são: webhooks, mensagens de fila, retries, ações repetidas de pagamento ou de criação.
- Deadlocks, lock mantido durante chamada lenta, ordem inconsistente de aquisição de locks.
- No front-end: efeitos fora de ordem, resposta antiga sobrescrevendo uma mais nova, atualização de estado depois de o componente desmontar, falta de cancelamento.

Não aponte:
- Riscos teóricos em código que, pelo diff, roda uma vez só ou numa única thread.
- Pedidos genéricos de lock ou fila sem uma sequência concreta que leve ao erro.

Severidade típica: `blocker` quando a corrida corrompe dados ou duplica cobranças; `major` nos demais casos.
