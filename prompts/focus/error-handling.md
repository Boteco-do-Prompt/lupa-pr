Para cada `try`/`catch`, retorno de erro, fallback e valor padrão de falha que a PR introduz, pergunte: se isso falhar em produção, alguém vai saber o quê, onde e por quê, e o sistema fica num estado coerente?

Procure:
- Falhas silenciosas: `catch` vazio, `catch` que só registra e segue como se nada tivesse acontecido, `null` ou valor padrão devolvido no erro sem registro, encadeamento opcional (`?.`) que pula uma operação obrigatória.
- `catch` amplo demais, que pode esconder erros sem relação com a operação.
- Fallback que esconde o problema: outra fonte, dado em cache ou mock fora de teste usados sem aviso.
- Erro tratado cedo demais, quando quem chama precisava reagir a ele.
- Operação em várias etapas que deixa o sistema inconsistente quando uma etapa do meio falha.
- Recurso não liberado no caminho de erro: conexão, arquivo, lock, transação aberta.
- Chamada externa (rede, disco, banco, outro serviço) sem tratamento de falha ou sem timeout, quando o diff mostra o uso.
- Mensagem de erro que vaza detalhes internos ao usuário final ou que não permite diagnosticar o problema.

Não aponte:
- Ausência de `try`/`catch` quando o erro deve mesmo subir para quem chama.
- Troca de uma exceção genérica por uma específica, a menos que a genérica esconda uma falha real.
- Retry ou timeout como boa prática genérica, sem um caminho de falha concreto no diff.

Severidade típica: `major`; `blocker` quando a falha silenciosa perde dados ou deixa um fluxo principal quebrado sem aviso.
