Pergunte: se o código alterado der problema em produção, o time vai perceber e conseguir diagnosticar?

Procure:
- Fluxos novos importantes (pagamento, integração externa, job, fila) sem log, métrica ou rastreamento de sucesso e de falha.
- Logs sem contexto (qual operação, qual ID, qual estado) ou com nível errado: erro registrado como `info`, ruído registrado como `error`.
- Dados pessoais, tokens ou dados de pagamento em logs, métricas ou traces.
- Logs dentro de laços quentes, que geram volume excessivo.
- O mesmo erro registrado várias vezes em camadas diferentes.
- Contexto de rastreamento (correlation ID, span) perdido em chamadas assíncronas ou entre serviços.

Não aponte:
- Logs em código trivial ou interno sem efeito colateral.
- Ferramentas ou formatos de observabilidade que o projeto não usa.

Severidade típica: `minor`; `major` para dado sensível em log ou fluxo crítico sem nenhum sinal de falha.
