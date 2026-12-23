Confira se o código alterado é o mais simples que resolve o problema atual, sem repetir o que já existe e sem antecipar necessidades que ainda não existem.

Procure:
- Lógica duplicada dentro da própria PR, ou de algo que o diff ou o contexto mostra que já existe.
- Código morto: funções, ramos, variáveis, parâmetros e imports que a PR deixa sem uso; código comentado.
- Excesso de engenharia: abstração, configuração ou camada genérica criada para um único uso ou para um caso futuro hipotético.
- Efeitos colaterais inesperados (uma função que parece só consultar e também grava), parâmetros booleanos que mudam o comportamento, listas longas de parâmetros.
- Tipos frouxos (`any`, cast forçado, `!` sem justificativa) onde um tipo preciso evitaria um erro.
- Tratamento de erro ou detalhe técnico misturado à regra de negócio a ponto de esconder o fluxo principal.

Não aponte:
- Duplicação pequena (duas ou três linhas) em que extrair uma função pioraria a leitura.
- Refatoração de código que a PR não alterou.
- Escolhas de estilo que o diff ou o contexto mostra serem o padrão do projeto.

Severidade típica: `minor`; `major` quando a duplicação ou o tipo frouxo já esconde um erro.
