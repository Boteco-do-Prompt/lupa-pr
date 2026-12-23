Avalie se os testes da PR pegariam um bug no comportamento novo: se o código quebrar, algum teste falha? Foque em comportamento, não em cobertura de linhas.

Procure:
- Comportamento novo ou alterado sem teste quando é regra de negócio, cálculo, permissão, validação ou correção de bug. Uma correção de bug merece um teste que falharia antes dela.
- Testes que não verificam nada: sem asserção, asserção sempre verdadeira, mock que substitui exatamente o que deveria ser testado, teste que só confere que uma função foi chamada.
- Caminhos de erro e casos de borda que o código trata, mas que nenhum teste exercita.
- Testes frágeis: dependentes de horário real, ordem de execução, rede, dados aleatórios sem semente ou `sleep`.
- Testes presos à implementação (detalhes internos, sequência exata de chamadas) em vez do comportamento observável.
- Testes removidos, desligados (`skip`, `only`, `xit`) ou com expectativa afrouxada sem justificativa na PR.

Não aponte:
- Falta de testes para código trivial (getters, configuração, mapeamento direto, texto de interface).
- Pedido genérico de "mais testes": diga qual caso concreto falta e qual bug ele pegaria.
- Falta de testes quando nem o diff nem o contexto mostra arquivos de teste e a mudança pode estar coberta por testes existentes.

Severidade típica: `major` para lógica crítica ou correção de bug sem teste efetivo; `minor` para casos complementares.
