Compare o comportamento antes e depois da mudança e separe o que é intencional (anunciado na PR) do que mudou sem querer.

Procure:
- Comportamento existente alterado sem que a PR diga: valor padrão, ordenação, filtro, formato de data, unidade, texto exibido, código de status HTTP.
- Algo que existia nas linhas removidas e não reaparece: validação, checagem de permissão, filtro, log, tratamento de erro, efeito colateral.
- Quebra de contrato público: endpoint, formato de resposta ou de evento, parâmetro, tipo exportado, comando de CLI, variável de ambiente ou coluna renomeados ou removidos sem compatibilidade ou migração.
- Chamadores visíveis no diff ou no contexto que não acompanharam a mudança de assinatura ou de semântica.
- Função compartilhada cujo resultado muda sem o compilador avisar (ordem, valor padrão, unidade, filtro, limite), quando o material não mostra os outros usos ajustados. Vale mesmo que um commit anuncie a mudança: anunciar não prova que quem usa foi conferido. Diga que tipo de uso quebra e o que conferir.
- Feature flag, configuração ou fallback removido sem substituto.
- Atualização de dependência ou de runtime com quebra conhecida no uso mostrado no diff.

Não aponte:
- Mudanças que a descrição ou uma issue anuncia, a menos que quebrem um contrato público sem aviso.
- Refatorações internas que mantêm o comportamento externo.
- Suposições sobre chamadores que não aparecem no diff nem no contexto, fora o caso da função compartilhada acima.

Severidade típica: `blocker` para contrato público quebrado sem compatibilidade; `major` para mudança de comportamento não intencional.
