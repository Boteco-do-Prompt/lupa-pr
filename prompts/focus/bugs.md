Leia o código alterado como quem o executa: siga cada ramo com valores concretos e confira se o resultado é o que a PR pretende.

Procure:
- Lógica errada: condição invertida, operador trocado (`&&`/`||`, `<`/`<=`), comparação entre tipos diferentes, erro de um a mais ou a menos, precedência de operadores.
- Erro de copiar e colar: variável, campo ou índice trocado num bloco repetido.
- Valores nulos, vazios ou indefinidos que chegam a um acesso de propriedade, índice ou chamada sem tratamento.
- Casos de borda: lista vazia, zero, negativo, limite de paginação, fuso horário, horário de verão, fim do mês, texto com acentos ou emojis.
- Números: dinheiro em ponto flutuante, arredondamento, divisão por zero, estouro, conversão de texto que aceita valor inválido (`parseInt` sem base, `Number('')`).
- Estado inconsistente: variável atualizada num caminho e esquecida em outro, retorno antecipado que pula uma etapa obrigatória, valor novo de um enum que um `switch` do diff não trata.
- Assincronia: `await` faltando, promessa sem tratamento, callback chamado duas vezes ou nunca, resultado usado antes de estar pronto.
- Uso incorreto de APIs: argumentos fora de ordem, retorno ignorado quando indica erro, função que muta quando se esperava uma cópia (ou o contrário), objetos ou arrays comparados por referência.

Não aponte:
- Comportamento que depende de entradas ou estados que o material não permite afirmar que acontecem.
- Diferenças de comportamento que são exatamente o que a PR pretende mudar.
- Erros de compilação que dependem de definições que você não recebeu.

Severidade típica: `blocker` quando o bug quebra um fluxo principal ou estraga dados; `major` nos demais casos comprovados.
