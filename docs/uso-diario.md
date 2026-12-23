# Uso no dia a dia

[← Voltar ao README](../README.md)

- [A rotina](#a-rotina)
- [Conferir e publicar](#conferir-e-publicar)
- [Quando o autor responde com commits](#quando-o-autor-responde-com-commits)
- [A lista de PRs](#a-lista-de-prs)
- [O que significa cada situação](#o-que-significa-cada-situação)
- [Ações por PR](#ações-por-pr)
- [A fila](#a-fila)
- [A bandeja](#a-bandeja)
- [Todas as telas](#todas-as-telas)

## A rotina

Deixe o app na bandeja. Quando uma revisão fica pronta, chega uma notificação. Clique nela, confira e publique. O número ao lado de **Pendentes de você** mostra quantas esperam por você.

O **Painel** resume o resto: o que o app está fazendo, avisos com o botão que resolve cada um, e quatro números que abrem a lista já filtrada.

## Conferir e publicar

Abra a revisão por **Pendentes de você** ou pelo botão **Conferir e publicar**, na página da PR.

![Revisão pronta para publicar, com decisão, resumo e três apontamentos](imagens/revisao.png)

- **Decisão:** aprovar, pedir mudanças ou comentar. O app sugere, e você pode trocar.
- **Resumo:** o texto que abre a revisão no GitHub. Edite à vontade.
- **Apontamentos:** cada um vira um comentário na linha indicada. No menu **...** de cada linha, use **Editar** ou **Remover**.
- **Falta:** aparece no apontamento quando a PR descumpre uma regra da issue ou deixa de validar algo. Esses sempre pedem mudanças e abrem a revisão na lista **O que falta**. Se não concordar, apague o campo em **Editar**.
- **Texto que vai para o GitHub** mostra a última versão salva. Salve as edições para conferir o texto atualizado.

Depois, escolha:

- **Publicar:** envia a revisão na sua conta, depois de uma confirmação.
- **Descartar** encerra o rascunho. Se a revisão já chegou ao GitHub e faltaram respostas, o descarte interrompe só o que ainda falta enviar.

Um apontamento removido deixa de aparecer nas próximas revisões da mesma PR quando você publica a rodada. Se descartar o rascunho, ele pode voltar. Remover o último bloqueio muda a sugestão para comentar. Uma decisão que você escolheu é mantida.

Em **Pendentes de você** também dá para marcar várias e publicar ou descartar todas de uma vez. A publicação em lote pula rodadas com alterações sem salvar e informa o motivo. Para publicar uma delas, abra a rodada e use **Salvar e publicar**.

### A revisão se atualiza enquanto espera

Commits podem chegar antes da sua aprovação. Para você aprovar sempre a versão atual, o app confere a PR a cada verificação, quando você abre a revisão e quando você clica em **Publicar**:

| O que mudou na PR | O que o app faz |
| --- | --- |
| Nada no código (rebase, merge da base) | Passa a mesma revisão para o commit atual, sem gastar o agente |
| O código | Confere se os apontamentos ainda valem, revisa o que mudou e troca a revisão pela nova |
| Alguém respondeu a um apontamento | Avalia a resposta e atualiza a revisão |

Os apontamentos que você removeu continuam fora, e os que você editou mantêm o seu texto. A decisão e o resumo são refeitos, então confira os dois. Se você clicar em **Publicar** e o código tiver mudado, nada é enviado: o app avisa e prepara a versão nova.

Cada atualização por mudança no código ou por resposta usa o agente e conta para o limite por hora. Com o serviço pausado ou fora do horário, use **Atualizar agora**.

### As severidades

| Severidade | O que é | Efeito na decisão |
| --- | --- | --- |
| **Bloqueante** | Um problema que não deveria ser mesclado | Pedir mudanças |
| **Importante** | Vale corrigir, mas não impede | Nenhum, a menos que falte uma regra ou validação, ou que você mude a regra |
| **Menor** | Melhoria pequena | Nenhum |
| **Detalhe** | Estilo e preferência | Só aparece se você ligar **Aceitar detalhes** |

## Quando o autor responde com commits

Você pediu mudanças e o autor corrigiu? O app percebe sozinho e faz uma **nova rodada**, mesmo sem outro pedido de revisão, por até 14 dias.

![Página da PR com duas rodadas: a primeira pediu mudanças e a segunda sugere aprovar](imagens/nova-rodada.png)

- A nova rodada é **incremental**: olha só para os arquivos que mudaram desde a última revisão. Para analisar tudo de novo, use **Revisão completa**, no menu **...**.
- Comentários já publicados não são repetidos.
- Rebase, merge da base, commit vazio e revert não disparam revisão, porque o código da PR não mudou.
- O app reconhece as revisões que você fez à mão no GitHub e parte delas.
- Depois que você aprova, ele para. A PR só volta se alguém pedir a sua revisão de novo.

## Quando o autor responde com um motivo

O autor respondeu ao comentário em vez de mudar o código? O app espera 10 minutos sem mensagens novas, lê o motivo e avalia, sem refazer a revisão:

| Avaliação | O que acontece ao publicar |
| --- | --- |
| **Motivo aceito** | Responde que vai desconsiderar, marca a conversa como resolvida e não aponta de novo |
| **Corrigido** | Responde e marca como resolvida |
| **Ainda vale** | Responde com um contra-argumento, e o apontamento continua pendente |
| **Sem resposta** | Não comenta nada. É o caso de "vou corrigir", que não traz um motivo |

Tudo aparece em **Respostas aos apontamentos**, na tela da rodada. Em **Editar**, você troca a avaliação e o texto antes de publicar. Se voltar a aguardar uma correção, o apontamento volta a contar. Confira a **Decisão** e as etapas da rodada antes de publicar.

- Se um motivo aceito muda a decisão, o app publica também uma revisão nova, como uma aprovação. Senão, envia só as respostas.
- Prefere que as respostas esperem o próximo commit? Desligue **Avaliar respostas sem esperar um commit** em **Automação › Regras de revisão**.
- O app contra-argumenta no máximo duas vezes por conversa. Depois, a decisão é sua.
- Com **Publicar direto**, as respostas também podem ser enviadas automaticamente. Se a conversa mudou, faça uma nova revisão.
- Se a revisão chegou e faltou uma resposta ou uma resolução, use **Enviar o que falta** na rodada pendente.

## A lista de PRs

**Pull requests** mostra tudo o que o app acompanha, com o que precisa de você primeiro.

![Lista de PRs com situação, última revisão e tamanho](imagens/pull-requests.png)

Use a busca e os filtros no topo. Em **Mais filtros** ficam resultado, label, origem e prioridade. As PRs ignoradas e encerradas ficam fora da lista: o rodapé diz quantas são e traz o botão **Mostrar**.

Clique em uma PR para ver a situação, o próximo passo, o resultado e o histórico:

![Página de uma PR com a situação no topo, o resultado e os dados do GitHub](imagens/pr.png)

## O que significa cada situação

| Situação | O que quer dizer | O que fazer |
| --- | --- | --- |
| **Pendente de você** | A revisão está pronta | Conferir e publicar |
| **Falhou** | Três tentativas falharam neste commit | Ver o erro e [resolver](problemas-comuns.md#a-revisão-falhou) |
| **Em revisão** | O agente está analisando | Esperar |
| **Na fila** | Vai ser revisada em breve | Esperar, ou **Revisar agora** |
| **Esperando checks** | O CI ainda está rodando | Esperar, ou **Revisar sem esperar** |
| **Aguardando revisão** | Pode ser revisada e ainda não entrou na fila | Esperar |
| **Não avaliada** | Acabou de aparecer | Esperar a próxima sincronização |
| **Simulada** | Revisada no modo **Só simular** | Publicar, se gostar |
| **Revisada** | Você ou o app já revisaram este commit no GitHub | Nada |
| **Analisada** | O app já analisou este commit, e você não publicou | Nada, ou **Revisar de novo** |
| **Sem mudança nova** | Há commits novos, mas o código é o mesmo | Nada |
| **Cancelada** | Você cancelou a revisão deste commit | **Revisar agora**, se mudar de ideia |
| **Automação desligada** | Você desligou a revisão automática desta PR | Ligar de novo na página da PR |
| **Rascunho** | PR em draft | Esperar sair do rascunho, ou **Revisar agora** |
| **PR sua** | Foi aberta por você | Ligar **Abertas por você**, se quiser comentários nela |
| **Filtrada** | Um filtro seu a deixou de fora | [Ajustar os filtros](configuracao.md#quais-prs-entram) |
| **Fora dos critérios** | Nenhum critério a encontra hoje | Nada, ou **Revisar agora** |
| **Repositório desligado** | O repositório está desligado no app | Ligar em **Repositórios** |
| **Ignorada** | Você pediu para ignorar | **Restaurar**, se mudar de ideia |
| **Encerrada** | Foi mesclada ou fechada | Nada |

A página da PR sempre explica o motivo por extenso.

## Ações por PR

No menu **...** de cada PR, ou marcando várias na lista:

| Ação | O que faz |
| --- | --- |
| **Revisar agora** | Passa na frente da fila automática. Funciona com o app pausado, fora do horário, em rascunhos e em repositórios desligados. |
| **Revisão completa** | Como a anterior, mas analisa a PR inteira |
| **Tirar da fila** ou **Cancelar** | Para a revisão. O commit atual só volta se você pedir. |
| **Prioridade alta, normal ou baixa** | Muda a ordem na fila |
| **Desligar revisão automática** | O app só revisa esta PR quando você pedir |
| **Ignorar PR** | Sai da fila e da lista |

Nenhuma delas altera algo no GitHub.

## A fila

O app faz uma revisão por vez: primeiro o que você pediu, depois por prioridade e, por fim, por ordem de chegada.

![Fila com uma revisão em andamento, dois pedidos manuais e uma PR esperando os checks](imagens/fila.png)

A coluna **Espera** diz por que cada PR ainda não rodou. Se faltarem agentes disponíveis, o pedido aguarda sem consumir tentativas e volta a andar quando o app detectar um agente. A fila sobrevive a reinícios do app.

## A bandeja

Fechar a janela não fecha o app: ele continua na bandeja. Para encerrar de vez, use **Encerrar aplicativo**, no fim do menu lateral, ou **Encerrar**, no menu do ícone. Isso finaliza também os agentes que estiverem rodando; uma revisão interrompida volta para a fila na próxima abertura.

O rosto da lupa mostra o estado:

| Ícone | Estado |
| --- | --- |
| <img src="../assets/tray/active.svg" alt="Lupa sorrindo" width="32" /> | Tudo em dia, procurando PRs |
| <img src="../assets/tray/running.svg" alt="Lupa examinando" width="32" /> | Sincronizando ou revisando |
| <img src="../assets/tray/paused.svg" alt="Lupa dormindo" width="32" /> | Pausado |
| <img src="../assets/tray/waiting.svg" alt="Lupa sonolenta" width="32" /> | Fora do horário de revisão |
| <img src="../assets/tray/offline.svg" alt="Lupa triste" width="32" /> | GitHub desconectado, ou `gh` não encontrado |
| <img src="../assets/tray/error.svg" alt="Lupa tonta" width="32" /> | Algo deu errado: abra o Painel |

O menu também traz **Pendentes de você**, **Verificar agora** e **Pausar**.

## Todas as telas

| Grupo | Tela | Para que serve |
| --- | --- | --- |
| Revisão | **Painel** | O que está acontecendo e o que precisa de você |
| Revisão | **Pull requests** | Todas as PRs acompanhadas |
| Revisão | **Pendentes de você** | Revisões prontas para conferir |
| Revisão | **Fila** | O que está rodando e o que vem depois |
| Revisão | **Execuções** | Todas as rodadas já feitas, com o agente, a duração e o erro, se houve |
| Revisão | **Resultados** | [O que aconteceu com os apontamentos](agentes-e-prompts.md#quais-focos-valem-a-pena) e quantos tokens cada agente usou |
| Configuração | **Automação** | [Quais PRs entram, como e quando são revisadas](configuracao.md) |
| Configuração | **Repositórios** | [Onde o app revisa e regras próprias](configuracao.md#regras-por-repositório) |
| Configuração | **Agentes** | [As IAs que revisam](agentes-e-prompts.md) |
| Configuração | **Prompts** | [O que a IA procura](agentes-e-prompts.md#focos-o-que-a-ia-procura) |
| Configuração | **Conta GitHub** | Conectar, permissões e cota |
| Sistema | **Dados locais** | [Espaço usado e limpeza](configuracao.md#dados-e-limpeza) |
| Sistema | **Registro de atividade** | O que o app fez e os erros que encontrou |
| Sistema | **Preferências** | Tema, notificações, início com o sistema e atualizações |
