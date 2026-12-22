Pense no que acontece com os dados já gravados e com os novos quando a mudança chegar a produção, inclusive durante o deploy.

Procure:
- Migrações: perda de dados, coluna obrigatória sem valor padrão em tabela com linhas, mudança de tipo que trunca valores, operação que trava tabela grande, `drop` sem cópia, migração sem volta quando o projeto exige.
- Ordem do deploy: código novo que lê ou grava uma coluna que a migração ainda não criou, ou versão antiga do código convivendo com a nova durante o deploy.
- Atomicidade: escritas relacionadas fora de transação, leitura seguida de escrita que pode ver dado desatualizado.
- Consultas: filtro removido ou trocado, `join` que duplica linhas, paginação sem ordem estável, `update` ou `delete` sem `where` adequado.
- Índices: consulta nova sobre coluna sem índice em tabela grande, índice único que falha com os dados já existentes.
- Cache: dado desatualizado depois de uma escrita, chave de cache que mistura usuários ou tenants.
- Formatos persistidos (JSON, mensagens de fila, arquivos) alterados sem compatibilidade com o que já está gravado.

Não aponte:
- Falta de índice quando o diff não mostra o volume nem a consulta.
- Preferências de modelagem que não causam perda nem inconsistência.

Severidade típica: `blocker` para perda ou corrupção de dados; `major` para inconsistência recuperável.
