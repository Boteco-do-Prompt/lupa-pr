Leia o código alterado como quem o executa: siga cada ramo com valores reais e verifique se o resultado é o esperado pela intenção da PR.

Procure:
- Lógica errada: condição invertida, operador trocado (`&&`/`||`, `<`/`<=`), comparação com tipo errado, erro de um a mais ou a menos, precedência de operadores, arredondamento e precisão numérica (dinheiro em ponto flutuante).
- Valores nulos, vazios ou indefinidos que chegam a um acesso de propriedade, índice ou chamada sem tratamento.
- Casos de borda: lista vazia, zero, negativo, limite de paginação, fuso horário, horário de verão, datas no fim do mês, texto com acentos ou emojis.
- Estado inconsistente: variável atualizada em um caminho e esquecida em outro, retorno antecipado que pula uma etapa obrigatória, efeito colateral esquecido.
- Assincronia: `await` faltando, promessa não tratada, callback chamado duas vezes ou nunca, resultado usado antes de estar pronto.
- Uso incorreto de APIs: argumentos na ordem errada, valor de retorno ignorado quando indica erro, função que muta quando se esperava uma cópia (ou o contrário).
- Código que não compila ou não roda: nome inexistente, import faltando, assinatura incompatível com a chamada mostrada no diff.

Não aponte:
- Comportamento que depende de entradas ou estados que o diff não permite afirmar que acontecem.
- Diferenças de comportamento que são exatamente o que a PR pretende mudar.
- Bugs em código que a PR não alterou.

Severidade típica: `blocker` quando o bug afeta um fluxo principal ou dados; `major` nos demais casos comprovados.
