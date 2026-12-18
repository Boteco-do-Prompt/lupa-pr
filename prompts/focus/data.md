Verifique o que acontece com os dados já existentes e com os dados novos quando a mudança for para produção.

Procure:
- Migrações: perda de dados, coluna obrigatória sem valor padrão em tabela com linhas, mudança de tipo que trunca valores, operação que trava tabela grande, `drop` sem cópia, migração sem volta quando o projeto exige.
- Atomicidade: escritas relacionadas fora de transação, leitura seguida de escrita que pode ver dado desatualizado.
- Consultas: filtro removido ou trocado, `join` que duplica linhas, ordenação perdida, paginação sem ordem estável, consulta sem `where` em `update` ou `delete`.
- Índices: consulta nova sobre coluna sem índice em tabela grande, índice único que falha com dados já existentes.
- Cache: dado desatualizado após escrita, chave de cache que mistura usuários ou tenants diferentes.
- Formatos persistidos (JSON, filas, arquivos) alterados sem compatibilidade com o que já está gravado.

Não aponte:
- Ausência de índice quando o diff não mostra o volume nem a consulta.
- Preferências de modelagem que não causam perda nem inconsistência.

Severidade típica: `blocker` para perda ou corrupção de dados; `major` para inconsistência recuperável.
