Compare o comportamento antes e depois da mudança e separe o que é intencional (anunciado na PR) do que mudou sem querer.

Procure:
- Comportamento existente alterado sem que a PR diga: valor padrão, ordenação, filtro, formato de data, unidade, texto exibido, código de status HTTP.
- Algo que existia nas linhas removidas e não reaparece: validação, checagem de permissão, filtro, log, tratamento de erro, efeito colateral.
- Quebra de contrato público: endpoint, formato de resposta ou de evento, parâmetro, tipo exportado, comando de CLI, variável de ambiente ou coluna renomeados ou removidos sem compatibilidade ou migração.
- Chamadores visíveis no diff que não acompanharam a mudança de assinatura ou de semântica.
- Feature flag, configuração ou fallback removido sem substituto.
- Atualização de dependência ou de runtime com quebra conhecida no uso mostrado no diff.

Não aponte:
- Mudanças que a descrição da PR anuncia, a menos que quebrem um contrato público sem aviso.
- Refatorações internas que mantêm o comportamento externo.
- Suposições sobre chamadores que não aparecem no diff.

Severidade típica: `blocker` para contrato público quebrado sem compatibilidade; `major` para mudança de comportamento não intencional.
