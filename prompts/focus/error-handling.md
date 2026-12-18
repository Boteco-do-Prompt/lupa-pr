Para cada `try`/`catch`, retorno de erro, fallback e valor padrão usado em caso de falha introduzido pela PR, pergunte: se isso falhar em produção, alguém vai saber o quê, onde e por quê?

Procure:
- Falhas silenciosas: `catch` vazio, `catch` que só registra e segue como se nada tivesse acontecido, retorno de `null` ou valor padrão em caso de erro sem registro, encadeamento opcional (`?.`) que pula uma operação obrigatória.
- `catch` amplo demais que pode esconder erros não relacionados (por exemplo, envolvendo um bloco grande ou capturando qualquer exceção).
- Fallback que esconde o problema: tentar outra fonte, usar dado em cache ou um mock fora de teste sem avisar.
- Erro que deveria subir e é tratado cedo demais, impedindo quem chama de reagir.
- Recursos não liberados no caminho de erro: conexão, arquivo, lock, transação aberta.
- Operação em várias etapas que deixa o sistema inconsistente quando uma etapa do meio falha.
- Chamadas externas (rede, disco, banco, outro serviço) sem tratamento de falha ou sem timeout, quando o diff mostra o uso.
- Mensagens de erro que vazam detalhes internos ao usuário final ou que não permitem diagnosticar o problema.

Não aponte:
- Tratamento de erro ausente quando o erro deve mesmo subir para quem chama.
- Pedido para trocar uma exceção genérica por uma mais específica, a menos que a genérica esconda uma falha real.
- Retry ou timeout como boa prática genérica, sem um caminho de falha concreto no diff.

Severidade típica: `major`; `blocker` quando a falha silenciosa causa perda de dados ou deixa um fluxo principal quebrado sem aviso.
