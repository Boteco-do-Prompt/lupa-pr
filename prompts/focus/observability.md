Pergunte: se o código alterado der problema em produção, o time vai conseguir perceber e diagnosticar?

Procure:
- Fluxos novos importantes (pagamento, integração externa, job, fila) sem log, métrica ou rastreamento de sucesso e falha.
- Logs sem contexto (qual operação, qual ID, qual estado) ou com nível errado: erro registrado como `info`, ruído registrado como `error`.
- Dados sensíveis em logs, métricas ou traces: senhas, tokens, documentos, dados de pagamento ou pessoais.
- Logs dentro de laços quentes, que geram volume excessivo.
- Erros capturados sem registro, ou registrados mais de uma vez em camadas diferentes.
- Contexto de rastreamento (correlation ID, span) perdido em chamadas assíncronas ou entre serviços.

Não aponte:
- Logs em código trivial ou interno sem efeito colateral.
- Ferramentas ou formatos de observabilidade que o projeto não usa.

Severidade típica: `minor`; `major` para dado sensível em log ou fluxo crítico sem nenhum sinal de falha.
