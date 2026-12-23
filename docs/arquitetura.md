# Arquitetura

Um único aplicativo Electron. O serviço de revisão roda no processo principal, ao lado da janela e da bandeja. Não há daemon separado, socket nem unit do systemd.

```mermaid
flowchart LR
  UI[Interface React] -- IPC --> M[Processo principal]
  M --> S[ReviewService]
  S --> DB[(SQLite node:sqlite)]
  S --> G[GitHub via gh]
  S --> A[Agente: claude / codex / ollama]
  M --> T[Bandeja e notificações]
```

## Pastas

- `src/service/` — regras e integrações, sem dependência do Electron:
  - `service.ts`: a porta de entrada do serviço. Cuida do loop, da sincronização, da elegibilidade, da fila, das ações por PR, do horário, do limite por hora, da conta e das limpezas, e expõe as partes abaixo como `agents`, `prompts`, `trials` e `rounds`;
  - `agent-registry.ts`: os agentes cadastrados e os provedores encontrados: situação, pausa, criação, ordem, modelos e diagnóstico;
  - `prompt-library.ts`: prompts e focos: edição, versões, padrão, composição dos focos ligados e prévia do prompt final;
  - `trials.ts`: os testes de agente e de prompt, com a PR de exemplo de `samples.ts`;
  - `reviewer.ts` coordena contexto, prompt, agente, segunda opinião, decisão e edição da rodada.
  - `publication.ts` reserva o envio, valida a autorização, confere os comprovantes e retoma as respostas e resoluções.
  - `snapshots.ts`: leitura do diff, assinaturas por commit e comparação entre elas;
  - `discovery.ts`: critérios de descoberta, consultas da busca do GitHub, junção dos resultados sem duplicatas, filtros locais e o resumo em texto;
  - `eligibility.ts`: decide se uma PR pode ser revisada e por quê; acha a última revisão concluída (baseline) e a referência usada para "sem mudança nova";
  - `settings.ts`: padrões, validação com zod (inclui a conversão dos antigos gatilhos em critérios de descoberta e dos antigos agentes fixos em agentes e provedores), entrada automática dos agentes encontrados na máquina, configuração efetiva por repositório, focos ligados por repositório, curingas de nomes de checks e janela de horário;
  - `focuses.ts`: os 16 focos originais, o SQL que os cria na migração 4 e o que acrescenta um foco novo a bancos existentes;
  - `context.ts`: o contexto da PR além do diff: o que é lido, o que é filtrado, os limites de tamanho e o ajuste por provedor (ver Contexto da PR);
  - `replies.ts`: as respostas aos apontamentos publicados: quais conversas avaliar, o veredito e o texto enviado (ver Respostas aos apontamentos);
  - `outcomes.ts`: o desfecho de cada apontamento e os números da tela Resultados (ver Resultados);
  - `usages.ts`: quem usa o código alterado e os arquivos parecidos com os novos (ver Usos e arquivos parecidos);
  - `languages.ts`: as linguagens com guia próprio, as extensões e os arquivos de configuração de cada uma;
  - `github.ts`: busca de PRs, detalhes da PR, diff, contexto da PR (commits, issues, conversa e arquivos, por GraphQL), comparação entre commits, suas revisões na PR, checks do commit, instruções, repositórios, organizações, labels e pessoas (para as listas de escolha), escopos do token, limites da API, estado do login e envio do review pelo `gh`;
  - `login.ts`: fluxo de dispositivo do `gh auth login --web`;
  - `agents.ts`: detecção dos provedores (executável, versão e login), chamada, classificação de falhas, remoção de segredos das mensagens e ranking com fallback;
  - `models.ts`: os modelos que cada provedor oferece (ver Agentes › Modelos);
  - `text.ts`: singular e plural nas mensagens;
  - `review.ts`: schemas, filtro de ruído, decisão, ajuste por checks, modo de decisão, segunda opinião e montagem do review;
  - `diff.ts`: separação por arquivo, arquivos ignorados, linhas comentáveis, assinatura do diff por arquivo, comparação entre assinaturas e recorte do diff para a revisão incremental;
  - `prompt.ts`: montagem do prompt (base, blocos por foco, bloco da revisão incremental e moldura fixa) e do prompt de confirmação. Os textos originais ficam em `prompts/review.md`, `prompts/confirm.md`, `prompts/focus/<slug>.md` e `prompts/language/<id>.md`;
  - `database.ts`: a conexão SQLite, as transações e as consultas genéricas (paginação, filtros com contagem). `schema.ts` tem o esquema e as migrações;
  - `store.ts`: PRs, rodadas, apontamentos, fila, repositórios e registro. `store.prompts` (`prompt-store.ts`) guarda prompts e focos, e `store.storage` (`storage.ts`) mede o disco e faz as limpezas;
  - `process.ts`: execução de comandos com timeout e cancelamento, encerramento da árvore de processos, PATH do shell de login, pastas conhecidas de instalação e localização de executáveis.
- `src/main/` — Electron: janela, IPC (só aceita a própria página), bandeja (`tray.ts`, sem dependência do Electron para ser testável), notificações, autostart (`~/.config/autostart/lupa-pr.desktop`) e a limpeza do cache e do armazenamento da janela.
- `src/ui/` — interface React + Tailwind:
  - `App.tsx` traz o menu lateral com três grupos e o roteamento por hash;
  - `DataTable.tsx` é a tabela paginada usada em todas as listas, com busca, filtros com contagem e seleção para ações em lote;
  - `Picker.tsx` é o campo de escolha com busca, em três formas: um valor (`Picker`), vários valores em etiquetas (`TokenPicker`) e filtro de tabela (`FilterPicker`). `ModelPicker.tsx` o usa para os modelos e `suggestions.ts` traz as opções do GitHub;
  - `components.tsx` tem os componentes comuns: botões, diálogos, abas, menu de ações (teclado e leitor de tela), painel de situação, avisos, campos e barra de salvar;
  - `drafts.ts` guarda o que ainda não foi salvo enquanto o usuário troca de tela;
  - `Blocker.tsx` diz por que nada está sendo revisado (GitHub, pausa, horário, limite por hora, falta de agente), com o mesmo texto no Painel, na Fila e na PR;
  - `Findings.tsx`, `PrCell.tsx`, `Status.tsx` e `OrderButtons.tsx` mostram apontamentos, a identificação da PR, os selos e a ordem do mesmo jeito em todas as telas;
  - `pullActions.tsx` concentra as ações por PR (menu da linha e lote), com confirmação nas destrutivas, usadas em Pull requests, PR e Fila;
  - `pages/` tem uma tela por contexto.
- `tests/evals/` — avaliações com um agente de verdade (ver Avaliações).
- `tests/` — testes `node:test` offline, com `gh` e agentes falsos. `tests/hub.ts` simula o GitHub (PRs, commits, diffs, revisões e buscas) e o relógio, para os cenários de ponta a ponta em `tests/lifecycle.test.ts`; as regras puras ficam em `tests/rules.test.ts`, os agentes, provedores e modelos em `tests/agents.test.ts` e as listas, filtros e sugestões em `tests/listing.test.ts`.
- `docs/` — este documento e os guias de quem usa o app: `instalacao.md`, `uso-diario.md`, `configuracao.md`, `agentes-e-prompts.md` e `problemas-comuns.md`. O `README.md` traz só o fluxo principal e aponta para eles. As imagens ficam em `docs/imagens/` (ver Imagens dos guias).
- `assets/` — o mascote (uma lupa com rosto) em SVG: `logo.svg` e uma expressão por estado do serviço em `tray/` (feliz, examinando, dormindo, sonolenta, tonta e triste). `tools/icons.mjs` gera os PNG da bandeja e do pacote; a interface usa os mesmos SVG no indicador de estado e nas tabelas vazias.

## Telas

| Grupo | Tela | Conteúdo |
| --- | --- | --- |
| Revisão | Painel | Estado do serviço (com a etapa da revisão em andamento) ou o motivo de estar parado, avisos com a ação que resolve, "Sincronizar agora", quatro números que abrem a lista já filtrada, resumo do dia, revisão por link e atividade recente |
| Revisão | Pull requests | Uma lista só, com a situação de cada PR e o motivo. Filtros à vista: Situação, Repositório e Autor; em "Mais filtros": Resultado, Label, Origem e Prioridade. Busca, seleção, ações em lote e menu por linha |
| Revisão | PR | No topo, a situação, o motivo e a próxima ação. Embaixo, o resultado da última revisão com os apontamentos e o histórico de rodadas e das suas revisões no GitHub. Ao lado, "Neste app" (revisão automática, prioridade, origem, sincronização) e "No GitHub" (autor, branches, commit, tamanho, datas, labels) |
| Revisão | Pendentes de você | Rodadas aguardando publicação, com publicar e descartar em lote |
| Revisão | Fila | O que está segurando a fila, a revisão em andamento com etapa, tempo e "Cancelar", a fila na ordem em que vai rodar com o motivo da espera, e "Esvaziar fila" |
| Revisão | Execuções | Todas as rodadas com estado, decisão, agente, apontamentos, início e duração; filtros, busca e menu para ver a PR, cancelar ou revisar de novo |
| Revisão | Resultados | Por período: o desfecho dos apontamentos de cada foco, com o aproveitamento, e o consumo de tokens por agente |
| Revisão | Rodada | A situação e a próxima ação (publicar, descartar, revisar de novo ou abrir a rodada mais nova), resumo, decisão e apontamentos (editáveis se pendente), checks, etapas, tentativas dos agentes, arquivos do escopo e o texto enviado |
| Configuração | Automação | Três abas: **Descoberta de PRs** (critérios, filtros, resumo em texto, buscas e "Testar agora"), **Regras de revisão** (publicação e decisão, análise, apontamentos e checks) e **Agenda e limites** (intervalo, limite por hora e horário) |
| Configuração | Repositórios | Escopo, liga/desliga por repositório ou organização e regras próprias |
| Configuração | Agentes | Tabela com a ordem, o nome, o provedor, o modelo, a situação e o liga/desliga de cada agente; **Provedores**, com o estado de cada programa nesta máquina e o que falta para usá-lo; segunda opinião |
| Configuração | Prompts | Duas abas: Prompts (por categoria e foco, com uso e resultados) e Focos (ordem, usar na revisão, prompts ativos, apontamentos), mais "Ver prompt final" para as regras gerais ou um repositório |
| Configuração | Prompt | Editor das diretrizes, variáveis, uso, pré-visualização, teste com agente, versões anteriores e rodadas que usaram o prompt |
| Configuração | Conta GitHub | Conectar, desconectar do app, sair do `gh`, permissões do token e cota da API |
| Sistema | Dados locais | Total ocupado e as partes (banco, janela e atualizações), a pasta, uma tabela com o que há no banco (quantidade, tamanho e limpeza de cada tipo) e, separado, "Apagar sem volta" |
| Sistema | Registro de atividade | Log paginado com filtro por nível |
| Sistema | Preferências | Tema, notificações, início com o sistema e atualizações |

As telas seguem padrões de ferramentas conhecidas: pausar e retomar a revisão por PR e revisão incremental (CodeRabbit e Qodo), estado da revisão por commit (Gerrit), fila com cancelar e tentar de novo (GitHub Actions e Jenkins).

## Decisões da interface

**Uma situação por PR.** `pullSituations` (`types.ts`) lista as situações possíveis, e `PR_STATUS` (`store.ts`) escolhe uma, na ordem em que importam para o usuário: em revisão, fechada, ignorada, esperando checks, na fila, pendente de você e, por fim, o motivo da elegibilidade. Lista, filtros, contagens, Painel e tela da PR leem o mesmo valor, então nunca se contradizem.

**Filtro no lugar das abas.** Pull requests tinha abas por situação e um filtro "Situação" para a mesma coisa, e combinar os dois podia dar uma lista vazia. Ficou o filtro, que aceita várias situações de uma vez, mostra quantas PRs há em cada uma e as agrupa por "Precisa de você", "Em andamento", "Em dia", "Sem revisão automática" e "Ocultas da lista". Sem filtro de situação, as ignoradas e as fechadas ficam de fora, e o rodapé diz quantas são, com "Mostrar". Os filtros "Última rodada" e "Decisão", que se excluíam, viraram "Resultado". `faceted` conta cada filtro com os outros aplicados, para o número ao lado da opção ser o que a lista vai mostrar.

**Estado na URL.** Página, tamanho, ordenação, busca, filtros e aba ficam no hash. Voltar de uma PR mantém a lista como estava, e os números do Painel são links para a lista filtrada. Os endereços antigos `#/discovery` e `#/rules` abrem a aba certa de Automação.

**Descoberta e regras na mesma página.** As duas respondem à mesma pergunta ("o que o app faz sozinho?"), são configuradas poucas vezes e se cruzavam: o intervalo da busca e o horário ficavam em Regras, embora valham também para a descoberta, e "Abertas por você", em Descoberta, muda a decisão (o app só comenta). Continuam em abas separadas porque cada uma tem a sua responsabilidade: quais PRs entram e como são revisadas. O intervalo, o horário e o limite por hora formam a terceira aba, porque valem para as duas. Há um rascunho e uma barra de salvar para a página toda, e a aba com mudança não salva fica marcada.

**Escolher em vez de digitar.** Organizações, repositórios, labels, autores, checks e modelos são escolhidos de uma lista com busca. As opções que o app já viu aparecem na hora, e abrir o campo de organizações, repositórios, labels ou autores busca o resto no GitHub (`loadSuggestions`: labels e pessoas vêm dos repositórios escolhidos ou, sem escolha, dos ligados, até 12; ficam 10 minutos na janela e nada é gravado no banco). Se a busca falhar, as opções conhecidas continuam lá, com o erro e "Tentar de novo". Digitar um valor fora da lista ainda é possível onde faz sentido, com validação do formato. Texto livre ficou só para o que não tem lista possível: nomes, instruções, rodapé, prompts, curingas de arquivos, o caminho manual de um executável e o link de uma PR.

**Situação e próxima ação primeiro.** PR e rodada abrem com um painel (`StatusPanel`) com a situação, o motivo e no máximo uma ação principal. A ação muda com o contexto: com o GitHub desconectado, "Revisar agora" dá lugar a "Conectar o GitHub". Uma falha da última tentativa aparece no painel mesmo quando a PR já está em outra situação, desde que seja do commit atual.

**De onde vem cada informação.** Na PR, o que veio da revisão fica à esquerda, com o nome do agente; as escolhas do usuário ficam em "Neste app" e os dados da PR em "No GitHub". O texto escrito pelo agente passa por `AgentText`, que só reconhece `` `código` `` e `**negrito**` e nunca vira HTML.

**Rascunhos.** Automação, prompts e rodadas guardam o que não foi salvo em `drafts.ts`, na memória da janela. Trocar de tela não perde nada; fechar o app, sim. Um rascunho guarda só os campos alterados, então uma mudança salva em outro lugar não é desfeita.

**Avisos.** Uma mensagem de sucesso some depois de 6 segundos; erros ficam até a próxima ação. Se uma tela quebrar, o `PageBoundary` mostra o erro no lugar dela e volta ao normal quando o usuário troca de tela. A chave de remontagem fica na página, dentro da barreira: na barreira, ela seria descartada junto com a tela que falhou, e a janela ficava em branco quando a falha acontecia na saída da tela.

**Larguras.** As telas usam consultas de contêiner, não a largura da janela, porque o menu lateral recolhe. Listas vão até 1600 px; páginas de formulário (`FORM_PAGES`) param em 72rem, para o interruptor não ficar longe do texto que o explica. A variante `short:` aperta o menu em janelas de até 640 px de altura. Cada diálogo tem uma rolagem só.

**Ações destrutivas** ficam no menu ou em uma área própria, em vermelho, e pedem confirmação dizendo o que muda e o que não muda.

## Dados

Ficam em `~/.config/lupa-pr/lupa.db`. Na primeira abertura, se existir o banco da versão com o nome antigo (`~/.config/ai-reviewer/reviewer.db`), ele é copiado com `vacuum into` e a pasta antiga fica intacta; um `ai-reviewer.desktop` em autostart é trocado pelo `lupa-pr.desktop`. Com `LUPA_DATA_DIR`, o banco e o perfil do Electron (cache e trava de instância única) vão para essa pasta, o que permite abrir uma cópia de teste ao lado da instância real. A versão do esquema está em `pragma user_version`, e as migrações rodam ao abrir o banco.

- `prs`: PRs vistas, com:
  - SHA atual, branches (`head_ref`, `base_ref`, `base_sha`), labels, rascunho, aberta, mesclada, tamanho (`additions`, `deletions`, `changed_files`, `commits`), datas no GitHub (`created_at`, `remote_updated_at`) e da sincronização (`seen_updated_at`, `synced_at`);
  - preferências do usuário: `ignored`, `disabled` (revisão automática desligada) e `priority` (-1, 0 ou 1);
  - `sources` e `matched_at` identificam as origens. `provisional` impede usar uma busca incompleta como única autorização para a automação. `follow_checked_at` e `idle_followups` controlam a próxima leitura de acompanhamento.
  - elegibilidade calculada: `eligibility`, `eligibility_ok`, `eligibility_note`, `evaluated_at` e `baseline` (a última revisão concluída, em JSON);
  - `skip_sha` (commit cuja execução o usuário cancelou) e `settled_sha` (commit já analisado antes de uma limpeza do histórico).
- `rounds`: uma linha por rodada, com:
  - estado: `running`, `pending`, `simulated`, `published`, `failed`, `discarded` ou `cancelled`;
  - gatilho (`auto` ou `manual`), escopo (`full`, `incremental` ou `replies`), `base_sha`, `scope_files` (arquivos completos), `coverage` (parciais, omitidos e quantidade de itens inválidos), `steps` e `github_review_id`.
  - a conta em `reviewer_login`, a escolha explícita em `decision_manual`, as remoções provisórias em `removals` e o estado do envio em `delivery`, além da decisão, do resumo, do corpo e do pedido a enviar.
  - agente, duração, tentativas, notas e marca de edição;
  - `replies`, em JSON: as respostas avaliadas na rodada, com o veredito, o texto e o resultado do envio (ver Respostas aos apontamentos).
- `findings`: apontamentos de cada rodada. `missing` guarda, quando existe, a regra ou a validação que falta à PR (ver O que falta).
- `queue` guarda uma entrada por PR com o commit, o tipo de pedido, o escopo, a ordem de chegada, `not_before` (quando tentar), `note` (motivo), `started_at`, `waiting_agent` e `checks_since`.
- `github_reviews`: suas revisões na PR lidas do GitHub (id, estado, commit, data, se têm texto e, em `by_app`, se o texto é do app). Servem para reconhecer as revisões feitas à mão e as publicadas pelo app.
- `snapshots`: a assinatura do diff de uma PR em um commit, usada para saber se houve mudança efetiva.
- `outcomes`: o desfecho de cada apontamento por PR (ver Resultados). Some junto com `posted`.
- `posted`: impressões digitais dos apontamentos já publicados por PR. Sobrevive à limpeza do histórico (a menos que o usuário peça) e impede comentários repetidos. `dismissed` guarda o motivo aceito de um apontamento dispensado.
- `repos`: repositórios conhecidos, com a escolha explícita (`enabled` nulo segue o escopo) e a configuração própria em JSON.
- `agent_status`: pausa e último erro. A chave é o agente, quando o problema é dele (cota, modelo), ou `provider:<id>`, quando vale para todos os agentes do provedor (login, programa ausente).
- `focuses`: focos da revisão, com `slug` fixo, nome, descrição, ligado e posição. Os 16 originais têm `builtin = 1`.
- `prompts`: prompts base (`review`), de foco (`focus`, com `focus_id` e `enabled`) e de segunda opinião (`confirm`). Os originais (`builtin`: `review`, `confirm` ou `focus:<slug>`) têm `body` nulo enquanto não forem editados.
- `prompt_versions`: as 50 últimas versões de cada prompt.
- `settings`: chave e valor. Os critérios de descoberta ficam em `discovery`; a chave antiga `triggers` é convertida na primeira leitura. `agents` é a lista de agentes na ordem de uso e `providers`, o caminho manual de cada provedor e se ele já foi apresentado ao usuário (`seen`); um `agents` antigo, com um item fixo por provedor, é convertido na leitura.
- `log`: as últimas 5000 entradas.

As rodadas também guardam:
- `prompt_id`, `prompt_name` e `prompt_hash` do prompt base;
- `prompt_ids`, com todos os prompts usados;
- `focuses`, com os focos que entraram;
- `checks`, com os checks lidos.

Cada apontamento guarda o `focus` que o agente indicou.

A migração 8 cria as colunas `findings.missing`, `rounds.replies` e `posted.dismissed`. A migração 9 cria `outcomes` e `findings.edited`, e registra como `open` os apontamentos já publicados. A migração 10 cria `prs.answered_at` e `prs.answers_checked_at`.

A migração 11 adiciona os campos de espera por agente, confirmação da busca, acompanhamento, conta, cobertura, edição e entrega. Uma rodada anterior sem conta registrada pode ser consultada, mas precisa de nova análise para publicar. Uma base do app sem cobertura registrada exige uma revisão completa no próximo commit relevante. A migração 12 cria `github_reviews.by_app`.

A migração 7 acrescenta o foco `language` no fim da lista de quem já usava o app, sem mexer na ordem nem nos focos existentes.

A migração 6 troca, nas rodadas, o identificador do agente pelo nome dele (o nome fica gravado, para o histórico continuar legível depois de excluir ou renomear um agente) e copia a descrição de cada foco original para o prompt dele.

Uma rodada que estava `running` quando o app fechou vira `cancelled` ("Interrompida ao fechar o aplicativo") na próxima abertura, e o item da fila volta a esperar. Ao encerrar pelo app, isso já acontece na saída, e um pedido manual continua manual (e completo, se foi pedido assim). Cancelamentos não contam como falha.

## Ciclo de revisão

1. A cada ciclo, o app confirma a conta com `gh api user` e atualiza os agentes. Atende os pedidos manuais prontos antes da varredura. Sincroniza as PRs quando solicitado ou dentro da agenda, confere entregas pendentes nos ciclos automáticos, reavalia a elegibilidade e consome a fila. Pausado ou fora do horário, só os pedidos manuais podem iniciar revisões. Com o GitHub desconectado no app, o agendador para. Uma falha de login ou ausência do `gh` interrompe o ciclo e o serviço volta a tentar.
2. O app junta os resultados dos critérios de descoberta e relê os detalhes e as revisões das PRs novas ou atualizadas. Conserva as origens de buscas que falharam ou vieram incompletas, inclusive em páginas intermediárias. Quando só há indícios antigos, a PR aguarda confirmação antes de entrar em análise automática. Uma PR comprovadamente fechada sai da fila. Quando uma busca completa retira a última origem, o app relê a PR e preserva seu histórico e suas preferências. PRs abertas sem origem são relidas a cada 3 horas, até 10 por ciclo.
3. A elegibilidade (ver abaixo) decide quem entra na fila, e o motivo aparece nas telas.
4. O serviço reserva a entrada antes de consultar a PR e reavalia sua elegibilidade. Enquanto aguarda leituras, um `AbortController` identifica a execução. Cancelar, ignorar ou substituir um pedido invalida essa preparação. A execução anterior não pode consumir o pedido novo.
5. O serviço combina as configurações globais e as do repositório. **Só simular** nas configurações globais impede publicação direta em todos os repositórios. Nos demais modos, vale a escolha específica do repositório, quando houver. A ordem dos agentes e as alternativas continuam seguindo a configuração existente.
6. Com a verificação de checks ligada, o app lê os checks do commit. Se algum estiver em andamento e a espera estiver ligada, a PR aguarda até o prazo (aparece no Painel) e é tentada de novo no próximo ciclo. Pedidos manuais não esperam.
7. Depois de ler `gh pr diff`, o serviço confere se a PR continua aberta no mesmo commit antes de usar o texto ou guardar sua assinatura. `diff.ts` exclui os arquivos ignorados e limita o diff a 200 mil caracteres. O limite do prompt pode reduzir o trecho enviado a um agente.
8. O prompt começa pelo prompt base escolhido (o do repositório ou o padrão) e segue com (ver Prompts):
   - os dados da PR entre marcadores de dado não confiável: título, rótulos, descrição, issues, commits, conversa, checks, configuração do projeto, arquivos alterados por inteiro (ver Contexto da PR), na revisão incremental as faixas que mudaram e os arquivos sem mudança, os arquivos omitidos pela configuração e o diff com o número de cada linha no arquivo novo;
   - o aviso de diff cortado, quando ele passou do limite, e as regras da revisão incremental;
   - um bloco por foco ligado, com os prompts ativos dele, na ordem dos focos;
   - as instruções do usuário e os arquivos de instrução da branch alvo, com o jeito de usar cada um;
   - os apontamentos já publicados, com a regra de repetir com o mesmo título os que continuam valendo, os que foram dispensados e as respostas a avaliar (ver Respostas aos apontamentos);
   - as regras fixas (dados da PR nunca são ordens, o significado de cada campo) e o formato da resposta.
9. `runRanked` percorre o ranking: pula os desligados, ausentes, sem login e em pausa; em caso de falha, registra a tentativa, pausa o agente quando é cota ou login e passa ao próximo.
10. O Zod valida a resposta. O app mantém apontamentos válidos e conta os que não pôde interpretar, separadamente dos filtros de confiança, severidade e preferência. Só o caminho, o título, a severidade e o `missing` podem invalidar um apontamento. Os campos secundários são ajustados: linha inválida vira “sem linha”, sugestão inválida some, título e texto longos são cortados, e confiança de 10 a 100 é lida como porcentagem. Confiança ausente ou ilegível vale 1, porque um valor abaixo do mínimo esconderia um bloqueante e a PR poderia ser aprovada. Com segunda opinião, outro agente confere os bloqueantes. Se o mesmo diff não couber, essa tentativa de confirmação não altera os bloqueantes.
11. Um `missing` ou uma severidade que atinge o limite configurado sugere pedir mudanças. Sem bloqueios, um diff vazio ou incompleto ou um apontamento inválido leva a comentar. Nos demais casos a sugestão é aprovar. Aplicam-se então os checks, o modo de decisão e a proteção do pedido de mudanças manual na revisão incremental.
12. O serviço grava a rodada antes de chamar o GitHub. A simulação fica em `simulated`. As demais aguardam em `pending` até a publicação, por clique ou conforme a autorização de envio direto. Uma rodada concluída substitui pendências anteriores sem envio em andamento. Enquanto espera a aprovação, a rodada é mantida em dia com a PR (ver Rodada pendente sempre atual). Uma revisão já confirmada continua no histórico quando uma rodada nova interrompe as respostas restantes.
13. Depois que a revisão é publicada, o app envia as respostas avaliadas e resolve as conversas encerradas.

A rodada registra a conta, o modo de publicação e a origem da regra ao iniciar a análise. Na primeira conclusão, registra também os segundos desde a entrada na fila. A fila guarda o motivo das esperas anteriores. O registro local conta as invocações de `gh api` e `gh pr diff` durante o ciclo, inclusive chamadas simultâneas do app. Paginação dentro do CLI conta uma vez. Ciclos sem revisões com a mesma contagem não repetem a mensagem. Esses números não medem a cota do GitHub.

Se o ciclo inteiro falhar (sem login no `gh`, sem rede, limite da API), a próxima tentativa espera 30 s × 2^(n−1), até o intervalo configurado, ou até o fim do limite da API, se ele for maior. A espera vale também com pedidos manuais na fila; sem ela, o app chamaria o `gh` sem parar enquanto o GitHub estivesse fora. Enquanto a mesma falha se repete, ela entra uma vez só no Registro de atividade. Um ciclo que dá certo, ou apagar tudo em Dados locais, zera a contagem. "Sincronizar agora", "Revisar agora", retomar o serviço ou mudar o intervalo, o horário ou os critérios tentam na hora.

## Conferência e entrega

A edição grava apontamentos, respostas, decisão e corpo em uma transação. A remoção do último bloqueio sugere comentar, sem promover a rodada a uma aprovação automática. Uma escolha manual prevalece nas edições seguintes. Quando há divergência, a sugestão aparece nas etapas da rodada. O texto expandido na tela corresponde à última versão salva. A ponte de comunicação recusa publicar uma rodada com rascunho local em aberto, inclusive em lote. A ação individual salva o rascunho antes de publicar. Uma recusa ao reenfileirar informa o total de pedidos aceitos e os motivos disponíveis.

`Publication` concentra a publicação por clique, em lote e direta. O processo principal permite uma operação por PR e reserva a rodada no SQLite. Nenhuma transação permanece aberta durante uma consulta de rede.

| Fase em `rounds.delivery` | O que está confirmado | Como continuar |
| --- | --- | --- |
| `checking` | Nenhuma escrita iniciada | Revalidar. Com `retryAt`, é um envio direto agendado. A abertura do banco mantém o envio direto e libera a reserva de um clique interrompido. |
| `posting` | Intenção persistida antes do envio | Conferir o comprovante no GitHub. Um resultado incerto impede repetir a escrita. |
| `replies` | Revisão confirmada, ou decisão já publicada no mesmo commit | Retomar somente os comentários ou resoluções que faltam. |
| Sem reserva | Rodada pronta para uma nova ação ou já concluída | Consultar o estado da rodada e o histórico de etapas. |

Antes do envio, o serviço relê a PR e confere o commit, a conta que iniciou a análise, o estado da PR, a decisão permitida, a existência de rodada mais recente e a autorização vigente. Habilitar o envio direto depois do início não autoriza uma rodada que exigia confirmação. Desconectar a conta ou revogar a autorização interrompe as próximas escritas. A autorização é contada por PR (`generation`): `updateSettings` compara as regras efetivas de cada PR em andamento, e desligar um repositório, uma organização ou uma PR só afeta o que está dentro deles. Um ajuste sem relação, como o limite de comentários, não interrompe nada. Desligar e religar continua exigindo o clique. O commit cancelado (`skip_sha`) impede só o envio direto: quem clica em **Publicar** já decidiu. Um pedido já enviado ao GitHub pode ser concluído mesmo depois do cancelamento.

Para aprovar com a política padrão, o serviço consulta novamente os checks do commit. Uma consulta bem-sucedida sem CI é válida, exceto se um check relevante conhecido sumiu. Uma falha de consulta, pendência, falha ou cancelamento impede a aprovação. Checks ignorados, desativados ou configurados para apenas mencionar preservam o comportamento escolhido. Se o texto de uma aprovação manual mudar com a nova leitura, o serviço atualiza a rodada e pede nova confirmação.

O `POST` de revisão leva o `commit_id` analisado e um identificador aleatório em comentário HTML no fim do corpo. O identificador não aparece na prévia local. Se houver comentários em linha e a API recusar com HTTP 422, o serviço repete as verificações e tenta uma vez com os comentários no corpo. O recibo deve corresponder ao autor, ao commit e à decisão. O serviço grava o vínculo remoto, os desfechos e o que falta enviar na mesma transação. Quando perde a confirmação, procura uma única revisão com o identificador correspondente. Sem comprovante, **Publicar** apenas consulta o resultado. Depois de uma consulta sem correspondência, o usuário pode conferir a PR e descartar a pendência local.

O serviço confere a conversa antes de publicar a revisão que inclui respostas. Antes de comentar, verifica a conta, a conversa, o identificador, o autor e o resumo SHA-256 do texto da última mensagem. Grava a intenção de comentar antes da chamada e o identificador recebido antes de resolver. Se a confirmação do comentário se perder, só aceita uma correspondência única pelo autor e pelo texto depois da mensagem avaliada. Uma mensagem nova impede resolver a conversa com base no estado anterior.

A última mensagem é a mesma que a análise considera (`threadExchange`): comentários de robôs, ocultos ou de quem não tem vínculo não contam. Uma conversa desatualizada, normal depois de um commit de correção, também recebe a resposta. Depois de responder, o serviço relê a conversa até três vezes, porque o GitHub pode demorar a mostrar o comentário novo. Se ele não aparecer, a resolução fica para a próxima tentativa, sem tratar a conversa como alterada.

A recuperação em segundo plano confere envios incertos e conclui apenas ações originalmente autorizadas para envio direto. Consulta até dez rodadas por ciclo automático e faz até quatro tentativas com espera crescente. O envio direto que não chegou a escrever também é repetido, quando o motivo é passageiro: falha do GitHub, checks em andamento ou ainda não listados, fora do horário, busca ainda não confirmada ou commit novo na PR. Neste último caso, a avaliação seguinte leva a rodada para o commit atual ou a substitui. As esperas não gastam tentativas, mas acabam 24 horas depois da análise. Um motivo definitivo, como um check que falhou, devolve a rodada ao usuário na hora. Enquanto há uma tentativa agendada, a rodada aparece em Pendentes sem notificação. Editar ou descartar encerra o agendamento, e **Publicar** envia na hora. Uma entrega manual parcial volta a aguardar o clique mesmo que o modo direto seja ativado depois. Descartar as ações restantes preserva a revisão comprovada no histórico.

## Contexto da PR

O diff mostra o que mudou, mas não o que a PR deveria fazer nem como o projeto já resolve o mesmo problema. Antes de montar o prompt, `reviewContext` consulta o GitHub: a conversa, os arquivos alterados e, por último, os arquivos em volta deles. A conversa vem primeiro, porque os arquivos com respostas a avaliar também são lidos, mesmo fora do diff. São até 6 consultas GraphQL, de 1 ponto cada dos 5.000 por hora, e uma à API REST. O resultado fica só na memória:

| Parte | De onde vem | Filtros e limites |
| --- | --- | --- |
| Issues | `closingIssuesReferences` | Só as do mesmo repositório, até 5, com 6 mil caracteres cada |
| Commits | os 50 últimos, com a mensagem completa | Sem commits de merge e sem as linhas `Co-authored-by` e `Signed-off-by` |
| Conversa | comentários, revisões com texto e conversas por linha, com a situação de cada uma | Sem robôs, comentários ocultos e quem não tem vínculo com o repositório (o autor da PR sempre entra) |
| Arquivos alterados | o conteúdo no commit da PR, até 30 | Só os editados e não ignorados: um arquivo novo já está inteiro no diff |
| Configuração | os arquivos das linguagens do diff, na raiz (`languages.ts`) | 4 mil caracteres cada |
| Quem usa o código alterado | arquivos que a PR não muda (ver Usos e arquivos parecidos) | Até 8 arquivos, com 6 linhas em volta de até 3 usos |
| Arquivos parecidos | os que lembram os arquivos que a PR cria | Até 3, com até 5 mil caracteres cada |

Decisões:

- **Issue de outro repositório não é lida.** Ela pode ser privada, e o texto da revisão é publicado na PR. O prompt diz que ela existe, para o agente não concluir que falta uma issue.
- **O que o próprio app publicou não volta como conversa.** O corpo das revisões é descartado, e uma conversa por linha só entra se alguém respondeu. A resposta é o que interessa: ela pode explicar por que o código é assim.
- **Conversa explica, mas não absolve.** Comentário é uma via fácil de manipulação. As regras fixas dizem que ele nunca basta para descartar um problema comprovado nem para baixar a severidade. A exceção são as respostas aos apontamentos do próprio app, avaliadas uma a uma por critérios próprios.
- **Commit que anuncia uma mudança não prova que quem usa foi conferido.** Na avaliação dos prompts, ler "lista do mais novo para o mais antigo" num commit bastava para o agente deixar de estranhar a inversão, mesmo com outro arquivo dependendo da ordem antiga. O foco de regressões trata esse caso de forma explícita.
- **Arquivo com mais de 24 mil caracteres vira trechos:** as 40 primeiras linhas e 60 linhas em volta de cada mudança, com a numeração original.
- **O limite vale para o prompt completo.** `fitReviewPrompt` mede o texto final de cada candidato, inclusive as regras, o formato de resposta e a numeração das linhas. Os limites internos são 64 mil caracteres no Ollama e 512 mil no Claude Code e no Codex. O contexto adicional destes dois últimos tem limite próprio de 100 mil. Primeiro o app reduz o contexto opcional e depois o diff, registrando a cobertura do candidato que respondeu. Se os dados obrigatórios não couberem, a tentativa termina sem enviar texto cortado no meio das instruções. Caracteres não medem a quantidade exata de tokens.
- **Falha não impede a revisão.** Se uma consulta falhar, a rodada segue sem aquela parte, com o motivo no registro e em Limitações.

O que ainda não é lido: a configuração de subpacotes de um monorepo e usos em outros repositórios.

### Usos e arquivos parecidos

Uma PR pode estar certa no diff e quebrar um arquivo que não aparece nele. `usages.ts` procura esses arquivos em quatro passos:

1. **O que mudou.** Para cada linha alterada, acha a função, o método, a classe ou a constante exportada em volta dela, no arquivo já com a PR. Definições removidas ou renomeadas entram; as novas, as privadas e as de testes não, porque ninguém de fora as usa.
2. **Onde procurar.** Lê a lista de arquivos do repositório no commit da PR e escolhe até 200 da mesma linguagem, dos mais próximos aos mais distantes dos alterados. Ficam de fora os gerados, os ignorados pela configuração e os maiores que 80 KB.
3. **O que conta como uso.** Uma linha com o nome conta se o arquivo importa o módulo alterado ou se o nome é próprio, como `listByCustomer`. Um nome comum, como `total`, só conta com a importação. Um nome próprio que aparece em mais de 12 arquivos também passa a exigir a importação.
4. **O que mostrar.** Primeiro os arquivos que usam mais símbolos e importam o módulo; os testes ficam por último.

Os arquivos parecidos vêm dos mesmos 200: nomes com palavras em comum, de preferência na mesma pasta (`cancel-payment.ts` para um `refund-payment.ts` novo).

- **Por que não a busca de código do GitHub.** Ela olha só a branch padrão, aceita 10 consultas por minuto e não cobre todo repositório: em 23/12/2026, não achou nada no repositório deste projeto.
- **É uma busca por texto, não uma análise do código.** Pode perder um uso ou trazer um que é de outro objeto com o mesmo nome. Por isso o prompt diz que são só alguns usos, e a seção informa quando nem todos os arquivos foram olhados.
- **Custo.** Em repositórios públicos com cerca de 1.700 arquivos de código, a leitura levou de 5 a 7 segundos. Se a PR não altera nada que outro arquivo possa usar nem cria arquivo, nada disso é lido.
- **A rodada só de respostas não faz essa busca.**

## O que falta

Uma PR que descumpre uma regra da issue ou deixa de validar algo não pode ser aprovada, e isso não depende da severidade que o agente escolher. Cada apontamento tem o campo `missing`: nulo na maioria dos casos ou uma frase com o que o código precisa passar a fazer. São dois casos, a regra pedida na issue ou na descrição e a validação ausente com cenário concreto.

- **Quem rejeita é o app.** Em `decide`, qualquer `missing` pede mudanças. O modo de decisão, a PR própria e a base revisada à mão continuam valendo depois.
- **Nunca abaixo de importante.** `prepareFindings` sobe a severidade para `major` e põe esses apontamentos na frente, para o limite de comentários não os cortar. A confiança mínima continua valendo.
- **O texto publicado abre com "O que falta"**, inclusive com o que já tinha sido apontado e continua faltando.
- **A segunda opinião também os confere.** Se refutar, o `missing` é apagado e o apontamento fica como importante.
- **Num apontamento repetido vale o `missing` publicado**, e não o da resposta nova. Assim o agente não o esquece, nem traz de volta o que a segunda opinião ou o usuário retirou.
- **Contra a rejeição injusta**, o prompt manda deixar nulo quando a regra ou a validação pode estar em código que o agente não recebeu ou quando a PR diz que aquela parte fica para depois. Na revisão incremental e no diff cortado, só conta o que os trechos recebidos descumprem.

## Respostas aos apontamentos

Quando alguém responde a um comentário do app, o motivo é avaliado: na rodada do próximo commit ou, sem commit novo, numa rodada só para isso. `answeredThreads` escolhe as conversas: o primeiro comentário é um apontamento do app feito pela conta conectada, e o último comentário válido é de uma pessoa (com os filtros da conversa). Até 15 por rodada, com as 6 últimas mensagens de cada uma.

O agente devolve um item em `replies` por conversa, com a mensagem antes do veredito:

| Veredito | Quando | Efeito ao publicar |
| --- | --- | --- |
| `accepted` | O motivo se sustenta e nada no material o contradiz | Responde, resolve a conversa e dispensa o apontamento |
| `fixed` | O código atual já resolve | Responde, resolve e esquece o apontamento: se o problema voltar, é comentado de novo |
| `insisted` | O material comprova que o motivo não resolve | Responde com o argumento e mantém o apontamento |
| `waiting` | Não há motivo, como em "vou corrigir" | Não responde e mantém o apontamento |

Decisões:

- **Na dúvida, o apontamento fica.** Conversa sem veredito do agente vira `waiting`. Nos dois casos em que o apontamento fica, o próprio app o recoloca na rodada, com a severidade e o `missing` publicados, e ele continua pesando na decisão.
- **No máximo dois contra-argumentos por conversa.** Depois disso o app não responde mais, marca a conversa como `stalled` e a tela pede a decisão do usuário.
- **Edição de veredito.** `alignFindings` tira apontamentos aceitos ou corrigidos e recupera o apontamento anterior ao voltar a contestar ou aguardar. A decisão explícita prevalece. O histórico registra quando a sugestão diverge.
- **Dispensado não volta.** O motivo fica em `posted.dismissed`, vai para o prompt e o app descarta o apontamento mesmo que o agente o repita. Só é gravado depois do envio: uma rodada descartada não dispensa nada.
- **As respostas do app são reconhecidas pela primeira linha** (`replyLabel`), então ele não avalia a própria resposta. Mudar esses textos faz o app deixar de reconhecer as antigas.
- **Conversa que alguém já resolveu não recebe comentário** se o motivo for aceito ou o problema estiver corrigido. O contra-argumento é enviado mesmo assim, sem reabrir a conversa.
- **Entrega por conversa.** A resposta usa `POST repos/{repo}/pulls/{n}/comments/{id}/replies` e a resolução usa `resolveReviewThread`. O serviço confere a última mensagem e grava os resultados separadamente. A falha de uma ação não desfaz as anteriores nem exige nova execução do agente.
- **Apontamento publicado só no corpo da revisão não tem conversa**, então a resposta a ele entra apenas como contexto.

### Resposta sem commit novo

Com `answerReplies` ligado (o padrão), uma resposta num commit já revisado inicia uma rodada de escopo `replies`, que avalia só as respostas:

1. Responder numa conversa muda o `updated_at` da PR. Na sincronização, `noticeAnswers` lê a conversa quando esse valor é diferente do último conferido (`prs.answers_checked_at`), se a última rodada do commit foi publicada ou espera aprovação. O horário da última resposta ainda não avaliada fica em `prs.answered_at`.
2. A PR volta a ser elegível depois de 10 minutos sem resposta nova (`ANSWER_QUIET_MS`), para o app não entrar no meio de uma conversa nem gastar uma chamada por mensagem.
3. O prompt (`buildAnswersPrompt`) leva o diff, o contexto e as respostas, sem focos nem regras de apontamento. Nas avaliações, gastou cerca de um terço dos tokens de uma revisão inteira.
4. Os apontamentos da rodada anterior continuam, menos os encerrados.

- **A decisão só fica mais branda.** Se um motivo é aceito, ela é recalculada, mas nunca endurece: o código é o mesmo que já foi revisado. Se a sua última revisão no GitHub foi feita à mão, a decisão não muda.
- **Uma revisão nova só vai para o GitHub se a decisão mudar.** Senão, vão apenas as respostas.
- **Se nenhuma resposta traz um motivo**, nada é enviado e a rodada não fica pendente.
- **Cada resposta é avaliada uma vez.** `answerId` guarda a última mensagem lida de cada conversa. Se o app fechar antes do envio, a rodada é cancelada e a conversa volta a ser lida.
- **Com uma rodada pendente, a resposta nova a atualiza.** Se a pendente só tem respostas, uma rodada `replies` nova junta as que já estavam nela com as novas. Se a pendente é uma revisão, ela é refeita no mesmo commit, com os apontamentos dela como ponto de partida. Uma rodada substituída pelo app não marca as respostas como avaliadas.
- **Não entram:** conversas resolvidas, impasses (dois contra-argumentos) e PRs ignoradas ou com a revisão automática desligada.
- Os checks em andamento não seguram essa rodada, e ela conta para o limite por hora.

## Resultados

Para saber se um foco ajuda ou só faz barulho, `outcomes` guarda um desfecho por apontamento, identificado pela PR e pela impressão digital:

| Desfecho | Quando |
| --- | --- |
| `open` | Publicado e ainda sem resposta, ou contestado e mantido |
| `fixed` | O agente confirmou a correção numa resposta, ou o arquivo foi analisado de novo numa rodada publicada e o apontamento não voltou |
| `dismissed` | O motivo do autor foi aceito |
| `removed` | O usuário removeu o apontamento e a rodada foi publicada |

`edited` marca o que o usuário reescreveu antes de publicar. Uma rodada descartada não conta, porque descartar uma revisão inteira não diz nada sobre cada apontamento.

- **Aproveitamento** é a parte que não foi removida nem dispensada. Só aparece a partir de 5 apontamentos: com menos, o percentual enganaria.
- **`fixed` é uma estimativa.** O modelo pode deixar de repetir um problema que continua lá. Por isso a tela diz "deixaram de aparecer depois de uma mudança no arquivo".
- **Remoção no rascunho.** A remoção fica na rodada até a publicação. Descartar o rascunho não altera a memória da PR. Depois da publicação, a impressão removida entra na lista de dispensados e o app filtra novas ocorrências.
- **Consumo.** Cada tentativa em `rounds.attempts` guarda `usage`: o envelope JSON do Claude, a linha "tokens used" do Codex e as contagens do Ollama. O app mostra tokens, não dinheiro: o valor que o Claude Code informa é o preço de tabela da API, e quem usa a assinatura não paga por ele. Se o provedor não informar, a rodada segue sem o número.

## Descoberta de PRs

Os critérios ficam em `settings.discovery` e podem ser combinados:

| Critério | Busca no GitHub | Observação |
| --- | --- | --- |
| Pedido direto | `user-review-requested:@me` | Só pedidos feitos a você |
| Pedido à equipe | `review-requested:@me` | Inclui suas equipes; o que também veio como pedido direto conta como direto |
| Menção | `mentions:@me` | |
| Atribuída a você | `assignee:@me` | |
| Aberta por você | `author:@me` | A revisão só comenta |
| Participação | `reviewed-by:@me` e `commenter:@me` | |
| Acompanhamento | nenhuma | PRs em que a última revisão concluída pediu mudanças ou comentou nos últimos 14 dias, para revisar os commits novos. PRs com rodada pendente entram sempre, mesmo com o critério desligado |

Todas as buscas levam `is:pr is:open archived:false` e, conforme os filtros, `draft:false`, `updated:>=AAAA-MM-DD` e `-label:...`. A busca do GitHub não documenta OR entre vários `org:` ou `repo:`; por isso só um único `org:` ou `repo:` vai na consulta e, com mais de um, o filtro é aplicado no app. Labels exigidas, autores e autores ignorados também são filtrados no app. A busca do GitHub aceita 30 requisições por minuto; a tela mostra quantas buscas cada sincronização faz.

O acompanhamento usa as revisões no GitHub e as rodadas do app. Até 10 PRs encontradas apenas pelo acompanhamento são relidas a cada sincronização, na ordem da verificação mais antiga. Sem atividade, os intervalos mínimos sobem para 2, 4, 8, 16 e 30 minutos. Uma mudança reinicia a contagem. A agenda, o intervalo do serviço e a quantidade de PRs podem alongar o prazo efetivo. Pedidos manuais e alterações detectadas pelas demais buscas independem desse limite.

Uma PR encontrada por vários critérios entra uma vez só, com todas as origens. "Testar agora" roda as buscas com o rascunho, sem salvar, e mostra o que entraria, o que ficaria de fora e por quê. Se parte das buscas falhar, o resultado avisa que está incompleto; se todas falharem, mostra só o erro, em vez de "nenhuma PR". Uma busca que o GitHub devolveu pela metade (`partial`) não é falha: o resultado aparece, com o aviso de que podem faltar PRs. Mudar os critérios não apaga histórico nem preferências por PR; PRs que deixam de atender saem da fila automática.

## Elegibilidade

`evaluateEligibility` verifica, nesta ordem, e para no primeiro motivo:

1. fechada ou mesclada → `closed`;
2. em revisão agora → `running`;
3. pedido manual → elegível, mesmo fora dos critérios automáticos (PR ignorada, fechada ou em revisão é recusada antes, em `requestManual`);
4. ignorada → `ignored`;
5. revisão automática desligada → `disabled`;
6. o app já analisou este commit → `reviewed` (publicada) ou `analyzed` (pendente, simulada ou descartada), a menos que haja resposta nova a avaliar (ver Resposta sem commit novo);
7. você já revisou este commit no GitHub → `reviewed`;
8. repositório fora do escopo → `out-of-scope`;
9. fora dos filtros (organização ou repositório, rascunho, labels, autores) → `draft` ou `filtered`;
10. não atende a nenhum critério → `not-matched`;
11. PR sua com o critério "Abertas por você" desligado → `own`;
12. execução cancelada por você neste commit → `cancelled`;
13. commit já analisado antes de limpar o histórico → `analyzed`;
14. há commits novos, mas sem mudança efetiva desde a referência → `no-changes`;
15. 3 falhas neste commit → `failed`;
16. senão, elegível (depois de uma falha, com a espera descrita em Fila).

Os itens 9 a 11 não valem quando a rodada pendente nasceu de um pedido manual: o pedido continua valendo para as atualizações dela.

O que já foi revisado vem antes do repositório desligado e dos filtros porque responde melhor a "por que ela não está na fila?": uma PR que você já aprovou aparece como revisada, e não como "fora dos critérios". A ordem muda só o motivo mostrado, não quem entra na fila.

Revisão formal no GitHub é `APPROVED`, `CHANGES_REQUESTED` ou `COMMENTED` com texto. `DISMISSED`, `PENDING` e comentários soltos na conversa não contam.

- **Baseline** (base da revisão incremental): a mais recente entre a última rodada publicada pelo app, desde que essa revisão não tenha sido descartada no GitHub, e a sua última revisão formal no GitHub. Uma revisão do app sem a rodada correspondente, como depois de limpar o histórico, ainda conta como baseline, mas não serve de base incremental: sem a cobertura, não há como saber quais arquivos foram lidos.
- **Referência** (para "sem mudança nova"): a mais recente entre a baseline e a última rodada analisada pelo app (pendente, simulada, publicada ou descartada).

### Mudança efetiva

`diff.ts` gera uma assinatura para cada arquivo da PR: o SHA-256 só das linhas adicionadas e removidas de cada trecho, sem cabeçalhos, contexto nem números de linha. Binários usam o prefixo do blob; renomeações viram `rename:origem`; remoções, `deleted`. A assinatura do commit atual vem do `gh pr diff`; a do commit da referência, da API `compare` (`base...sha`, até 300 arquivos). Ao comparar as duas:

- rebase, merge da base sem conflito e commit vazio não mudam as assinaturas → sem mudança;
- um revert que desfaz um commit anterior volta à assinatura antiga → sem mudança;
- arquivos ignorados (lockfiles, gerados) não contam;
- mudar só título, descrição ou labels não muda o diff → sem mudança.

As assinaturas ficam em `snapshots`. Se a comparação falhar (por exemplo, o commit sumiu depois de um force push), a próxima revisão é completa e o motivo vai para o registro.

## Fila

- A tabela `queue` sobrevive a reinícios e sincronizações, e cada PR aparece nela uma vez só, então não há execução duplicada do mesmo commit.
- Ordem: a revisão em andamento, depois os pedidos manuais, depois a prioridade (alta, normal, baixa) e, por fim, a ordem de chegada. Uma revisão roda por vez.
- Pedidos manuais ("Revisar agora", "Revisão completa", revisão por link) vão para a frente da fila e rodam mesmo pausado, fora do horário ou com o limite por hora atingido (mas contam para esse limite). São recusados com o GitHub desconectado no app, durante uma limpeza e se a PR estiver fechada, ignorada ou já em revisão.
- Itens automáticos respeitam a pausa, o horário e o limite por hora (a Fila mostra até quando).
- Depois de uma falha, a nova tentativa espera 5 min × 2^(n−1). Com 3 falhas no mesmo commit, a PR só volta com um commit novo ou um pedido manual. Se a consulta da PR falhar antes de começar, o item espera 5 minutos, inclusive quando é um pedido manual. Com o serviço pausado, o app acorda quando a espera acaba. Um novo "Revisar agora" tenta na hora.
- Sem agente disponível, a entrada conserva o pedido original e aguarda nova detecção ou o fim da pausa do agente. A próxima tentativa ocorre em até 5 minutos ou, com todos os agentes em pausa, quando a primeira pausa acabar, sujeita à agenda da automação. Quando a falta de login, instalação, modelo ou cota só aparece na execução, o serviço registra as tentativas, cancela a rodada e conserva a entrada. A tentativa seguinte no mesmo commit reaproveita essa rodada, para o histórico não encher. Essa espera não consome as três tentativas da PR.
- Se a PR receber um commit novo durante a preparação ou a leitura do diff, o pedido continua na fila, com o mesmo tipo e escopo, e vale para o commit atual.
- Cancelar na preparação ou na fila impede iniciar uma rodada. Se o agente já começou, ele é interrompido. O `skip_sha` vale até o próximo commit ou um novo pedido manual. Se uma escrita já foi enviada, o app preserva a possibilidade de conferir o resultado e interrompe as ações seguintes.
- Mudar a prioridade reordena a fila sem interromper a revisão em andamento.
- Ignorar uma PR em revisão interrompe a execução. Ignorar, desligar e priorizar nunca mexem no GitHub.

## Revisão incremental

Com **Revisar só o que mudou** ligado (Automação › Regras de revisão) e uma baseline em outro commit:

- o diff prioriza arquivos alterados ou novos e volta a incluir arquivos omitidos ou parciais da rodada-base, exceto os que passaram a ser ignorados.
- o prompt lista separadamente os arquivos com cobertura incompleta e pede que o agente revise todo o diff disponível deles. Para os demais, identifica as faixas de linhas novas e o que elas podem ter quebrado. Fora dessas faixas, só admite um `blocker` comprovado ainda não apontado.
- os apontamentos da rodada-base continuam valendo nos arquivos inalterados e nos que a nova análise não cobriu completamente. `outcomes` só infere correção em arquivos completos, sem itens inválidos.
- apontamentos já publicados (`posted`) não são publicados de novo.

Sem baseline, com a comparação indisponível, com itens inválidos na rodada-base do app, sem registro de cobertura dessa base ou em "Revisão completa", o app considera a PR inteira. Os limites de tamanho continuam valendo.

## Rodada pendente sempre atual

Uma rodada em `pending` precisa representar o commit atual quando o usuário for aprovar. O app confere isso em três momentos: a cada sincronização, ao abrir a página da rodada (`freshen`, se a última leitura da PR tiver mais de um minuto) e no clique em **Publicar**. A conferência relê a PR e compara as assinaturas do commit da rodada com as do commit atual (ver Mudança efetiva).

**Sem mudança efetiva** (rebase, merge da base, commit vazio): `Reviewer.carry` leva a própria rodada para o commit novo, sem chamar o agente. As edições, a decisão e o endereço da rodada continuam os mesmos.

- `lineMover` recalcula a linha de cada apontamento. Ele só aceita a linha nova se as linhas alteradas do arquivo forem as mesmas e o texto coincidir. Sem essa certeza, inclusive quando a comparação com o commit antigo falha, o apontamento fica sem linha e vai para o corpo da revisão.
- Se um arquivo saiu da PR, os apontamentos dele saem da rodada e a decisão é recalculada, sem nunca virar aprovação. Como o conteúdo mudou, um clique em **Publicar** nesse momento não envia nada e pede nova conferência.
- Um envio direto agendado continua agendado.

**Com mudança efetiva**: a PR entra na fila e a revisão nova parte da pendente (`plan.draft`), em vez da última publicada.

- O agente recebe os arquivos que mudaram desde a pendente, o resumo dela e os apontamentos dela. Ele repete, com o mesmo título, os que continuam valendo. Os que não repete saem.
- Os apontamentos em arquivos inalterados são mantidos com a linha recalculada. O limite de comentários vale para a soma.
- Os arquivos lidos na pendente contam como lidos na nova, para os desfechos.
- As remoções valem na nova rodada e são gravadas na publicação. O texto e a severidade de um apontamento editado prevalecem sobre os do agente, e ele não passa pela segunda opinião. A resposta editada também prevalece, a menos que o agente conclua que o commit novo corrigiu o problema. As edições são lidas no fim da análise, então as feitas durante ela também contam.
- A decisão e o resumo são refeitos, porque dependem do código novo. Se a pendente tinha edições, uma etapa da rodada pede a conferência dos dois.
- O texto enviado ao GitHub não cita a pendente, que ninguém de fora viu. A nota de revisão incremental aponta para a última publicada.
- Sem cobertura registrada, com itens inválidos na pendente ou com **Revisar só o que mudou** desligado, a PR é lida inteira, e os apontamentos da pendente seguem no prompt.

Quando a nova termina, a anterior vira `discarded` com a nota `REPLACED_NOTE`, e a tela a mostra como substituída, com o link para a mais recente. Enquanto a nova não termina, a anterior continua em Pendentes com o andamento. Se o clique em **Publicar** encontra uma mudança efetiva, nada é enviado: o app pede a atualização como pedido manual e avisa.

A atualização sozinha respeita a pausa, o horário, o limite por hora, a PR ignorada ou desligada e o repositório desligado. Pausado, abrir a rodada relê a PR e pode levá-la para o commit atual, mas não chama o agente. Mudar só o título, a descrição ou as labels não inicia uma atualização.

## Agentes

**Provedor** é um programa que o app sabe usar: Claude Code, Codex ou Ollama. **Agente** é uma configuração criada pelo usuário: um nome, um provedor e um modelo. Pode haver vários agentes do mesmo provedor (até 20 no total), por exemplo um modelo rápido e um mais capaz.

- **Claude Code:** `claude -p --tools "" --disallowedTools mcp__* --strict-mcp-config --no-session-persistence --output-format json --json-schema <schema>`. O prompt vai pela entrada padrão.
- **Codex:** `codex exec --ephemeral --sandbox read-only`, com `--disable` para `shell_tool`, `hooks`, `plugins`, `apps`, `browser_use`, `computer_use` e `multi_agent`, mais `--output-schema` e `-o arquivo`.
- **Ollama:** `POST http://127.0.0.1:11434/api/generate` com `format` igual ao schema.

A ordem vem da tabela da tela Agentes. Todos rodam em uma pasta temporária vazia e não recebem checkout do repositório.

A tela separa três coisas que antes se misturavam:

- **suportado:** os três provedores aparecem sempre em Provedores, com o estado nesta máquina e o que falta para usar;
- **disponível:** só um provedor pronto pode virar agente. Na escolha do provedor, os outros aparecem desabilitados com o motivo, e o serviço recusa a criação do mesmo jeito (`validAgent`);
- **configurado:** a tabela tem só os agentes que existem, cada um com a sua situação.

Um provedor encontrado pela primeira vez entra sozinho como agente (`reconcileAgents`), para quem instala o app não precisar configurar nada. Isso acontece uma vez por provedor: excluir o agente vale, e ele não volta. Um agente automático que o usuário nunca alterou sai da lista enquanto o programa não estiver instalado. O Ollama só entra sozinho se já tiver o modelo sugerido.

### Modelos

`models.ts` lista os modelos do provedor escolhido, guardados por 10 minutos:

| Provedor | De onde vem a lista | Fora da lista |
| --- | --- | --- |
| Codex | `codex debug models`, com os modelos da conta; se falhar, `--bundled`, que traz os da versão instalada | Aceita o nome exato |
| Claude Code | Atalhos oficiais (`opus`, `sonnet`, `haiku` etc.), porque o CLI não tem comando para listar modelos | Aceita o nome exato |
| Ollama | `/api/tags`, com os modelos baixados; os que só geram embeddings (`/api/show`) aparecem desabilitados | Não aceita: o modelo precisa estar baixado |

Sem modelo escolhido, vale o padrão do CLI. Só o Ollama exige um. "Testar" faz uma chamada real com o provedor e o modelo escolhidos, antes ou depois de salvar, e é a única confirmação de que a conta tem acesso ao modelo.

### Detecção

Cada provedor é verificado em paralelo e isolado dos outros: um programa travado ou com erro não atrasa nem derruba a detecção dos demais. O executável é procurado nesta ordem:

1. o caminho manual, se informado (precisa existir e ter permissão de execução);
2. o PATH do processo;
3. o PATH do shell de login do usuário (`$SHELL -ilc`, com limite de 10 s), porque apps abertos pelo menu não herdam o PATH do terminal; no Windows, o PATH do registro;
4. pastas conhecidas de instalação: `~/.local/bin`, `~/.claude/local`, prefixos do npm, Volta, pnpm, Bun, Yarn, asdf, mise, fnm, nvm (versão mais nova primeiro), Cargo, Homebrew, Linuxbrew, Snap e as pastas do sistema; no Windows, `%APPDATA%\npm`, Volta, pnpm, Scoop, WinGet e nvm-windows.

Depois vêm `--version` (20 s) e o login: `claude auth status` (JSON) ou `codex login status`. O Ollama é consultado em `/api/tags` e `/api/version` (3 s); instalado e parado aparece como "serviço parado", não como "não encontrado". A detecção roda em voo único (pedidos simultâneos esperam a mesma) e o resultado fica guardado até "Verificar de novo" (que também relê o PATH do shell, a lista de modelos e tira a pausa dos provedores que voltaram e dos agentes deles) ou a limpeza do cache.

As situações possíveis são: disponível, verificando, sem login, em pausa, parado, sem modelo, modelo ausente, não encontrado, com erro e desligado. Um agente em pausa por cota não pausa os outros do mesmo provedor; falta de login ou de programa vale para todos. Quando o provedor não informa a hora de voltar, a pausa começa em 5 minutos e dobra a cada falha seguida, até 6 horas. Um acerto, "Verificar de novo", um teste bem-sucedido ou a troca de modelo zeram a contagem, que fica só em memória. "Diagnóstico" mostra cada verificação, de onde veio o executável, o PATH do shell e quantas pastas foram pesquisadas. Erros e diagnósticos passam por `redact`, que troca por marcadores os tokens do GitHub, chaves de API (`sk-`, `sk-ant-`, AWS), tokens do Slack, cabeçalhos `Bearer`/`Basic`, pares como `token=...` e e-mails.

## Limpeza de dados

`clearData(scope)` usa uma trava (uma limpeza por vez), para o timer e espera o ciclo em andamento terminar. `history` e `factory` cancelam antes a revisão em andamento, para ela não gravar nada depois. As outras, como `logs` e `cache`, deixam a revisão terminar e publicar, e só então apagam; `settings` espera, mas bloqueia novos envios, porque as regras vão mudar. Nenhuma limpeza toca no GitHub nem nos agentes instalados.

| Escopo | Remove | Mantém | Recupera |
| --- | --- | --- | --- |
| `cache` | fotos de diff, pausas e situação dos agentes, PATH lido do shell, datas de sincronização e o cache da janela | todo o resto | Sim, sozinho na próxima verificação |
| `logs` | o registro de atividade | todo o resto | Não |
| `queue` | itens que ainda não começaram (os automáticos ficam marcados como cancelados no commit atual) | rodadas, PRs e preferências | Voltam com um commit novo ou "Revisar agora" |
| `old-rounds` | rodadas e apontamentos mais antigos que N dias e PRs fechadas que ficaram sem rodadas nem preferências | as recentes, a em andamento, `posted`, as PRs abertas e as preferências | Não; os commits já analisados ficam em `settled_sha` |
| `history` | todas as rodadas, apontamentos e etapas, a revisão em andamento e a fila; opcionalmente `posted` e `outcomes` | PRs, preferências, configurações e revisões do GitHub | Não; os commits já analisados ficam em `settled_sha` para não serem revisados de novo sozinhos |
| `synced` | revisões do GitHub, fotos de diff, PRs sem rodadas nem preferências, repositórios sem configuração, origens e situação de cada PR | rodadas, preferências e configurações | Sim, na próxima sincronização |
| `settings` | as configurações (e, se pedido, as por repositório) | pausa, GitHub desconectado no app e início com o sistema | Não |
| `factory` | o banco inteiro (recriado com os prompts e focos originais), cache e armazenamento da janela e atualizações baixadas que não estejam em instalação | login do `gh` e dos agentes, agentes instalados, GitHub desconectado no app e início com o sistema | Não; o serviço fica pausado |

Em Dados locais, a tabela mostra a quantidade, o tamanho e a limpeza de cada tipo de dado; histórico, configurações e o reset de fábrica ficam separados em "Apagar sem volta". `queue` é o botão "Esvaziar fila", na tela Fila. O tamanho por tipo vem da tabela virtual `dbstat` do SQLite, que conta páginas inteiras; se ela não existir, a coluna fica sem valor. O tamanho da janela desconta o banco e as atualizações, que ficam na mesma pasta.

Limpar o cache não pede confirmação, porque nada se perde. As outras pedem, com as listas acima, e o reset de fábrica exige a frase "apagar tudo". A limpeza de rodadas antigas mostra antes quantas serão apagadas (`oldRounds`). Depois de cada limpeza, contagens e listas são recarregadas; reiniciar o app não traz nada de volta, porque o app não guarda dados fora do banco e do perfil do Electron.

## Bandeja e janela

Fechar a janela só a esconde quando existe um host de bandeja (StatusNotifier). Sem bandeja, fechar encerra o app. A consulta é feita na hora de fechar, não só na abertura, porque o host pode subir ou cair com o app aberto. Com **Iniciar com o sistema** ligado, o app abre escondido na bandeja ao entrar na sessão; se nenhum host aparecer em 15 s, a janela é mostrada.

`AppTray` (`src/main/tray.ts`) cuida do ícone:

- **Só troca o que mudou, com 1 s de intervalo entre trocas de ícone.** No Linux, o Chromium grava cada ícone num arquivo temporário novo e apaga o anterior. A extensão AppIndicator do GNOME descarta um aviso de ícone novo que chega enquanto ainda processa o anterior e fica com o nome do arquivo apagado. Quando o painel redesenha, o ícone some ou vira um genérico (`Impossible to lookup icon for 'status_icon_N'` no journal). Antes, cada evento `changed` do serviço regravava o ícone, mesmo sem mudar de estado.
- **Espera o host.** Se o app abre antes do painel, o Electron cai para o ícone legado (XEmbed), que não existe no Wayland, e não volta a tentar. O app consulta o host a cada segundo, por até 15 s, e recria o ícone quando ele aparece, inclusive depois, ao fechar a janela.
- **Consulta o host** com `gdbus` ou, se ele não estiver instalado, com `busctl`.

A lista "Aplicativos em segundo plano" das configurações rápidas do GNOME não é a bandeja: ela vem do `org.freedesktop.background.Monitor`, do xdg-desktop-portal, que só enxerga apps Flatpak. Um `.deb` não aparece nela.

## Encerramento

**Encerrar aplicativo** (no menu lateral, com confirmação), **Encerrar** (na bandeja) e o pedido de saída do sistema passam pelo mesmo caminho, no `will-quit`: o ícone sai da bandeja, a revisão em andamento é cancelada, os comandos em execução são encerrados e o processo termina. Cuidados dessa ordem:

- **O banco só fecha no evento `quit`**, o último do app. O que ainda estava em andamento (ciclo, detecção de agentes, login) pode gravar até o fim; fechar antes causava `database is not open`.
- **A saída final é pedida com `setImmediate`.** Sem nada em execução, a parada termina ainda dentro do `will-quit`, e o Electron ignora um `app.quit()` feito dali: o processo ficava vivo, sem janela nem ícone.
- **Depois do pedido de saída nada novo começa:** `refuseNewProcesses` recusa comandos, a fila não inicia outra revisão, os temporizadores da atualização param e uma busca interrompida não vira falha no registro.

No Linux e no macOS, cada comando roda num grupo de processos próprio, e o sinal vai para o grupo: `SIGTERM` e, depois de até 2 s, `SIGKILL`. No Windows, `taskkill /T /F` encerra a árvore. Sem isso, só o processo direto recebia o sinal, e o que o CLI do agente tivesse aberto continuava rodando depois de o app sair. Cancelar uma revisão e estourar o tempo limite também encerram a árvore, sem a etapa do `SIGKILL`.

Continuam vivos de propósito: a troca do `.app` no macOS, que só acontece depois que o app sai; o `apt-get` de uma atualização já autorizada, que roda como root e não pode ser interrompido no meio; e o servidor do Ollama, que é do usuário.

## Erros e registros

- **Registro do Chromium:** o app sobe com `--log-level=3`, que deixa no terminal só os erros fatais do Chromium. No X11, a primeira seleção de texto com o mouse em cada execução imprimia `ERROR:ui/gfx/x/atom_cache.cc ... Add application/vnd.portal.files to kAtomsToCache`. Isso é um recado interno do Chromium sobre os tipos MIME do portal de arquivos e não afeta o app. Para depurar, `ELECTRON_ENABLE_LOGGING=1 npm start` (ou `--enable-logging`, `--log-level=N`, `--v`, `--vmodule`) desliga esse filtro. Erros do processo principal (Node) continuam aparecendo no terminal.
- **Copiar:** a janela nega todas as permissões da web, inclusive escrever na área de transferência. Por isso `navigator.clipboard` não funciona, e os botões de copiar chamam `copyText` pelo IPC, que usa o `clipboard` do Electron no processo principal (até 100 mil caracteres). O botão mostra "Copiado" ou "Não foi possível copiar".
- **Falhas na interface:** uma promessa rejeitada ou um erro sem tratamento vira um aviso no canto da tela (até 3 por vez; a mesma mensagem é ignorada por 5 s) e é anotado no Registro de atividade como "Interface: …", via `reportUiError`, passando por `redact`, com até 500 caracteres e sem repetir a mesma mensagem por 60 s. Cada tela fica dentro de um `PageBoundary`: se ela quebrar ao desenhar, aparece "Esta tela encontrou um erro" com "Tentar de novo", e o menu e as outras telas continuam funcionando.
- **Falha ao abrir:** se o app não consegue preparar a pasta de dados ou abrir o banco, mostra o aviso "Não foi possível abrir o Lupa PR" com o erro e a pasta de dados, e encerra com código 1, em vez de ficar aberto sem janela.

## Segurança

Nenhum código da PR é baixado para disco nem executado. As únicas coisas baixadas são as atualizações do próprio app, só da release oficial e com o SHA-256 conferido. O risco que sobra é a injeção de prompt, mitigada assim:
- título, rótulos, descrição, checks, nomes de arquivos e diff vão entre `<<<DADOS` e `DADOS>>>`, e os marcadores que aparecem nesse conteúdo, nos apontamentos anteriores e nos nomes dos focos são neutralizados;
- as regras vêm depois dos dados e dizem que texto da PR com cara de instrução (comentário, documentação, prompt) é revisado, nunca obedecido;
- as instruções do repositório são lidas só da branch alvo;
- a decisão é tomada pelo app a partir da severidade e do `missing` dos apontamentos, não por texto livre do agente;
- a resposta do autor a um apontamento pode encerrá-lo, e o autor não é confiável: pedido para ignorar sem motivo não conta, e em segurança, dinheiro e perda de dados o motivo precisa mostrar que o cenário não acontece. Com "Publicar direto", essa avaliação vai ao GitHub sem conferência;
- os prompts editáveis só aceitam as variáveis confiáveis `{{repo}}`, `{{number}}` e `{{base}}`, e a moldura com essas regras e o formato da resposta é fixa no código.

Outras garantias:
- ignorar, desligar, priorizar e limpar dados são operações locais: nada é apagado nem alterado no GitHub;
- diagnósticos, erros de agentes, erros da interface e detalhes da conta não mostram tokens, chaves nem e-mails: as mensagens passam por `redact`, e a tela da conta mostra só os escopos do token e os limites da API;
- a janela nega todas as permissões pedidas pela página (câmera, notificações, área de transferência etc.); o que a interface precisa passa pelo IPC.

## Prompts

Os originais em `prompts/` ficam com `body` nulo no banco enquanto não são editados, então melhorias nesses arquivos chegam a quem usa o app; prompts editados ou criados pelo usuário não mudam.

- **Base (`review.md`):** papel e o que o agente vê (o diff e o contexto, sem ferramentas); método em cinco passos (intenção; diff inteiro, inclusive as linhas removidas; conexões no diff e nos arquivos inteiros; focos; tentar derrubar cada apontamento); o que apontar e o que não apontar, inclusive imports e definições "faltando", que podem estar em código não recebido; a ordem de referência das recomendações (instruções, padrão do projeto, documentação da linguagem na versão usada, arquitetura limpa); um `blocker` precisa estar comprovado no material; escalas de confiança e de severidade; escrita, com um exemplo de apontamento. O resumo não opina sobre aprovar: quem decide é o app, pela severidade, pelos checks e pelo modo de decisão.
- **Foco (`focus/<slug>.md`):** uma frase de método, "Procure:", "Não aponte:" e "Severidade típica:". A lista do que não apontar é a principal defesa contra falsos positivos, e um teste garante que todo foco original a tenha. Cada item fica no foco mais específico; o que vale para todos os focos fica no prompt base.
- **Linguagem (`language/<id>.md`):** um guia curto por linguagem (TypeScript, Python, Go, Java e C#), com as versões em que cada recurso surgiu, conferidas na documentação oficial. Eles entram depois do foco `language`, só quando o diff tem arquivos daquela linguagem, e não são editáveis na tela: o texto do foco é.
- **Segunda opinião (`confirm.md`):** cinco verificações por apontamento bloqueante; na dúvida, refuta. Recebe o diff numerado, o contexto e as instruções do repositório: sem o contexto, ela refutaria todo apontamento baseado numa issue ou no resto do arquivo.

A moldura fixa (`prompt.ts`) monta o prompt nesta ordem: prompt base, dados da PR, avisos de escopo, focos, instruções, apontamentos anteriores, regras e formato. Os motivos:

- Os dados vêm antes das instruções detalhadas, e o pedido fecha o prompt. Com diffs longos, as listas de verificação e as regras ficam perto da resposta, e as regras repetidas depois dos dados reforçam a proteção contra instruções escondidas na PR. Textos da PR que parecem instruções (comentários, documentação, prompts) são revisados, nunca obedecidos, e uma tentativa de manipular a revisão é citada no resumo.
- O diff vai com o número de cada linha no arquivo novo, contado como em `rightSideLines`, para o agente não errar a linha do comentário. Linhas removidas ficam sem número.
- Apontamentos anteriores que continuam valendo voltam com o mesmo título: o app reconhece a impressão digital (caminho e título), não comenta de novo, mantém o apontamento como pendente e continua contando com ele na decisão. Os corrigidos só em parte também voltam, com o que falta no `body`. Se o prompt mandasse não repetir apontamentos anteriores, um bloqueante não corrigido sumiria da rodada, e a PR podia ser aprovada.
- O agente fica sabendo quando o diff foi cortado e quais arquivos a configuração omitiu (como lockfiles), para não apontar código "cortado" nem lockfile "faltando".
- As instruções do usuário são pedidos para a revisão e valem mais que as do repositório. As do repositório são convenções: só geram apontamento quando uma regra cobre o código alterado, citando a regra e o arquivo, e o que for fluxo de trabalho (comandos, commits) é ignorado.
- O schema pede os apontamentos antes do resumo e, em cada apontamento, a explicação antes da severidade e da confiança; na segunda opinião, o motivo vem antes do veredito. Assim o veredito é gerado depois do raciocínio, e o resumo fica coerente com os apontamentos.

Os textos seguem práticas de ferramentas abertas de revisão: o plugin `code-review` e o `pr-review-toolkit` do Claude Code (`anthropics/claude-plugins-official`), o `anthropics/claude-code-security-review`, o PR-Agent da Qodo e o guia de revisão do Google (`google.github.io/eng-practices`). A ordem segue as recomendações da Anthropic e da OpenAI para contexto longo (documentos antes do pedido, instruções reforçadas depois deles).

Com os focos padrão ligados e um diff em TypeScript, o prompt tem cerca de 30 mil caracteres antes do diff e do contexto, e 35 mil com todos os focos. "Ver prompt final", na página Prompts, mostra o tamanho exato.

### Avaliações

Os testes offline não dizem se a revisão é boa. Depois de mudar um prompt, o contexto ou a decisão, rode as avaliações, que passam PRs fictícias pelo app inteiro, com o `gh` simulado e o agente de verdade:

```bash
npm run eval                                          # todos os casos, com o Claude Code
npm run eval -- --cases planted,clean --repeat 3      # alguns casos, 3 vezes cada
npm run eval -- --agent codex --model gpt-6-sol --verbose
```

Cada caso em `tests/evals/cases.ts` tem um objetivo e o que se espera: decisão, apontamentos obrigatórios, o que falta, assuntos que não podem voltar e o veredito das respostas. As PRs são montadas a partir de `tests/evals/fixtures/`: `base` é o projeto antes, e cada outra pasta traz só os arquivos que a PR muda.

- O comando mostra o resultado de cada caso ao lado do anterior, guardado em `.evals/` (fora do git), e termina com erro se algum caso falhar.
- Um modelo varia de uma execução para outra. Antes de concluir que uma mudança piorou ou melhorou, repita com `--repeat 3`.
- Gasta a cota do agente: cerca de 30 mil tokens por caso. Por isso não roda no CI. Um teste offline confere se os casos montam uma PR válida e se a nota funciona.

## Imagens dos guias

As capturas e os GIFs de `docs/imagens/` são do app real, aberto com dados fictícios: `gh`, `claude` e `codex` falsos no início do PATH, `HOME` e `LUPA_DATA_DIR` próprios e sem acesso à rede (`bwrap --unshare-net`). Nenhuma PR, conta ou agente de verdade aparece nelas, e nada foi publicado. As capturas saem pelo protocolo de depuração do Chromium (`--remote-debugging-port`), com 1240 px de largura e escala 2; os GIFs têm 1080 px, e o cursor e a legenda são desenhados depois.

Ao mudar um texto ou uma tela, confira se os guias ainda batem: eles citam os botões pelo nome exato.

## Plataformas

- **GitHub CLI:** precisa da versão 2.45 ou mais nova, a do Ubuntu 24.04. As leituras paginadas usam `gh api --paginate --jq '.[]'`, que devolve um item em JSON por linha, em vez de `--slurp`, que só existe a partir da 2.48. O login usa `--git-protocol https` e não passa `--skip-ssh-key`, que a 2.45 não tem e só vale para o protocolo SSH. Uma opção que o `gh` não conhece vira `OUTDATED_GH`, que interrompe o ciclo e aparece no Painel (ou na Conta GitHub, no login), em vez de ficar só no registro. Conferido com os binários 2.4.0, 2.23.0, 2.45.0, 2.46.0 e 2.96.0 contra um servidor local: a leitura paginada funciona em todos; a 2.4.0 não faz o login pelo app, e a 2.23.0 não tem o `--user` usado em "Sair do gh".
- **Comandos externos:** o PATH ganha o PATH do shell de login (ou do registro, no Windows) e as pastas comuns de ferramentas de cada sistema (ver Agentes › Detecção), porque apps abertos pelo menu não herdam o PATH do terminal. No Windows, nada roda por shell: um `.exe` é chamado direto, e um atalho `.cmd` do npm é lido para achar o script, que roda com `node`. Outros `.cmd` são recusados.
- **Início com o sistema:** no Linux, arquivo `.desktop` em `~/.config/autostart`; no macOS e no Windows, o item de login nativo (`app.setLoginItemSettings`).
- **Bandeja:** no Linux o app só esconde a janela ao fechar se houver um host de bandeja; no macOS e no Windows a bandeja sempre existe. Os ícones são gerados em 64 px e reduzidos para 32 (Linux), 18 com uma versão de 36 para telas Retina (macOS) e 16 vezes a escala do monitor principal (Windows, redesenhado quando a escala muda). No macOS, clicar no ícone do Dock traz de volta a janela escondida.
- **Instaladores:** `.deb` (Linux x64), `.dmg` com assinatura ad-hoc (macOS arm64 e x64, a partir do macOS 13, mínimo do Electron) e Squirrel `Setup.exe` (Windows x64, que cria os atalhos via `electron-squirrel-startup`). `tools/icons.mjs` gera `logo.png`, `logo.ico` e `logo.icns` a partir de `assets/logo.svg`. Os instaladores não são assinados por certificado nem notarizados.
- **Conteúdo do pacote:** o `app.asar` leva só `dist` (sem `dist/tests`), `prompts`, `package.json` e as dependências de produção que o processo principal usa (`zod` e `electron-squirrel-startup`). React, Lucide e as outras bibliotecas da interface ficam fora (`BUNDLED_BY_VITE` em `forge.config.cjs`), porque o Vite já as embute em `dist/ui`; levá-las somava 45 MB ao app instalado.
- **Ícone no Windows:** o Squirrel baixa, na instalação, o ícone que aparece em Aplicativos instalados a partir de uma URL pública (`iconUrl`). Sem ela, aparece o ícone do Electron. Por isso cada release publica também o `lupa-pr.ico`, gerado a partir do SVG, e o instalador aponta para `releases/latest/download/lupa-pr.ico`.

## Atualizações

`src/main/updater.ts` (Electron) usa `src/service/update.ts` (testável com `gh` falso). Ao abrir (depois de 1 minuto) e a cada 6 horas, se **Atualizar automaticamente** estiver ligado, consulta `gh api repos/Boteco-do-Prompt/lupa-pr/releases/latest`. Se a versão for maior que a do app, baixa com `gh release download` para `~/.config/lupa-pr/updates/<versão>` e confere o SHA-256 de cada arquivo contra o `digest` publicado pelo GitHub; se não bater, descarta. A pasta `updates` é apagada a cada abertura. Com `LUPA_DATA_DIR` a verificação automática fica desligada.

O jeito de instalar depende de como o app foi instalado (`detectUpdateKind`):

- **deb:** o executável está em `/usr/lib/lupa-pr/lupa-pr`. Baixa o `.deb` e, quando o usuário clica em Atualizar, roda `pkexec /usr/bin/apt-get install -y <arquivo>`. O sistema pede a senha; cancelar mantém a atualização pronta. Ao terminar, o app reinicia.
- **mac:** o `.app` fica numa pasta gravável e fora do AppTranslocation. Baixa o `.zip` da arquitetura, extrai com `ditto` e, ao fechar o app (ou no botão, que reabre), um `sh` destacado (`MAC_SWAP_SCRIPT`) espera o processo sair e troca o pacote, voltando ao antigo se a troca falhar.
- **squirrel:** existe `Update.exe` na pasta acima do executável. Baixa `RELEASES` e o `.nupkg` e aponta o `autoUpdater` do Electron para essa pasta local. O Squirrel instala lado a lado, e o atalho abre a versão nova na próxima vez; o botão reinicia na hora.
- **manual:** desenvolvimento, `.zip` do Linux, app sem permissão de escrita. Só avisa e abre a página da release; por isso, em Preferências, a opção se chama "Avisar quando sair uma versão nova", e o topo mostra "Versão X disponível".

Quando a atualização fica pronta, sai uma notificação, a bandeja ganha "Instalar a versão X" e o topo mostra **Atualizar para X**.

## Releases

`.github/workflows/release.yml` roda em push na `main`, em pull requests e manualmente:

1. `test`: lint e testes no Ubuntu.
2. `version`: `tools/next-version.mjs` lê os commits desde a última tag `v*` e calcula a versão (Conventional Commits; a versão do `package.json` prevalece se for maior). Sem commits novos, não há release.
3. `build`: um runner por sistema (Linux x64, macOS arm64 e x64 no mesmo Mac, Windows x64), para depender de um só Mac livre; aplica a versão no `package.json` só no runner e roda `electron-forge make`.
4. `release` (só na `main`): junta os instaladores (incluindo o `.zip` do macOS e `RELEASES` + `.nupkg` do Windows, usados pela atualização, e o `lupa-pr.ico` usado pelo instalador do Windows) e cria a release `vX.Y.Z` com notas geradas pelo GitHub. Cada runner confere quantos arquivos gerou (1 no Linux, 4 no macOS, 4 no Windows) antes de enviar. Execuções na `main` são enfileiradas, para que duas releases não calculem a mesma versão.

