Considere o volume real que o código alterado vai processar (linhas no banco, itens na lista, requisições por segundo) e aponte só o que tem custo perceptível nesse volume.

Procure:
- Consultas N+1, consultas ou chamadas de rede dentro de laços, falta de paginação ou de limite em listas que crescem com o uso.
- Algoritmos com custo desnecessário: laço aninhado sobre listas grandes, ordenação repetida, busca linear onde caberia um mapa ou conjunto.
- Trabalho pesado no caminho crítico de uma requisição ou da renderização que poderia ser feito antes, depois, em lote ou em cache.
- Chamadas em série que poderiam ser agrupadas ou paralelizadas.
- Vazamentos: listeners, timers, conexões, assinaturas ou caches sem limite que nunca são liberados.
- No front-end: re-renderizações em cascata, biblioteca grande importada inteira, imagem sem dimensão ou otimização, trabalho síncrono pesado na thread principal.

Não aponte:
- Micro-otimizações sem impacto mensurável (trocar `forEach` por `for`, criar uma variável a menos).
- Custo em listas ou tabelas que, pelo diff, são pequenas e limitadas.
- Cache ou memoização como preferência, sem um custo concreto identificado.

Severidade típica: `major` quando o impacto é visível com o volume atual; `minor` quando é preventivo.
