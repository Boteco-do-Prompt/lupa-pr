Pergunte se outra pessoa do time entenderia o código alterado sem precisar perguntar ao autor. Aponte só o que realmente atrapalha a leitura ou pode levar a um erro.

Procure:
- Nomes que enganam: o nome diz uma coisa e o código faz outra, ou o mesmo nome é usado para conceitos diferentes.
- Funções longas ou com várias responsabilidades em que fica difícil seguir o fluxo.
- Condições complexas que ficariam claras extraídas para uma variável ou função com bom nome.
- Números e textos mágicos repetidos ou com significado não óbvio.
- Fluxo difícil: aninhamento profundo, retornos espalhados, efeitos colaterais escondidos em funções que parecem só consultar.
- Inconsistência com as convenções que o próprio diff mostra no restante do código.

Não aponte:
- Formatação, espaçamento, ordem de imports e qualquer coisa que um formatador ou linter resolve.
- Preferências pessoais de estilo (aspas, `function` ou arrow, ternário ou `if`) que o projeto não define.
- Renomeações de gosto, quando o nome atual não engana.

Severidade típica: `minor` ou `nit`; `major` só quando a confusão é provável de causar um bug.
