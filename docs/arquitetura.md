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
  - `service.ts`: o loop, a sincronização, a fila, as ações por PR, a execução das rodadas (com etapas e cancelamento), o horário, o limite por hora, a edição e a publicação das rodadas, a conta, os agentes e a limpeza;
  - `discovery.ts`: critérios de descoberta, consultas da busca do GitHub, junção dos resultados sem duplicatas, filtros locais e o resumo em texto;
  - `eligibility.ts`: decide se uma PR pode ser revisada e por quê; acha a última revisão concluída (baseline) e a referência usada para "sem mudança nova";
  - `settings.ts`: padrões, validação com zod (inclui a migração dos antigos gatilhos para os critérios de descoberta), configuração efetiva por repositório, focos ligados por repositório, curingas de nomes de checks e janela de horário;
  - `focuses.ts`: os 15 focos originais e o SQL que os cria na migração 4;
  - `github.ts`: busca de PRs, detalhes da PR, diff, comparação entre commits, suas revisões na PR, checks do commit, instruções, repositórios do usuário, escopos do token, limites da API, estado do login e envio do review pelo `gh`;
  - `login.ts`: fluxo de dispositivo do `gh auth login --web`;
  - `agents.ts`: detecção (executável, versão e login), chamada, classificação de falhas, remoção de segredos das mensagens e ranking com fallback;
  - `review.ts`: schemas, filtro de ruído, decisão, ajuste por checks, modo de decisão, segunda opinião e montagem do review;
  - `diff.ts`: separação por arquivo, arquivos ignorados, linhas comentáveis, assinatura do diff por arquivo, comparação entre assinaturas e recorte do diff para a revisão incremental;
  - `prompt.ts`: montagem do prompt (base, blocos por foco, bloco da revisão incremental e moldura fixa) e do prompt de confirmação. Os textos originais ficam em `prompts/review.md`, `prompts/confirm.md` e `prompts/focus/<slug>.md`;
  - `store.ts`: SQLite, migrações, fila, listas paginadas e limpezas;
  - `process.ts`: execução de comandos com timeout e cancelamento, PATH do shell de login, pastas conhecidas de instalação e localização de executáveis.
- `src/main/` — Electron: janela, IPC (só aceita a própria página), bandeja, notificações, autostart (`~/.config/autostart/lupa-pr.desktop`) e a limpeza do cache e do armazenamento da janela.
- `src/ui/` — interface React + Tailwind:
  - `App.tsx` traz o menu lateral com três grupos e o roteamento por hash;
  - `DataTable.tsx` é a tabela paginada usada em todas as listas, com seleção para ações em lote;
  - `components.tsx` tem os componentes comuns: botões, diálogo de confirmação, menu de ações (teclado e leitor de tela), avisos e campos;
  - `pullActions.tsx` concentra as ações por PR (menu da linha e lote), com confirmação nas destrutivas, usadas em Pull requests, PR e Fila;
  - `pages/` tem uma tela por contexto.
- `tests/` — testes `node:test` offline, com `gh` e agentes falsos. `tests/hub.ts` simula o GitHub (PRs, commits, diffs, revisões e buscas) e o relógio, para os cenários de ponta a ponta em `tests/lifecycle.test.ts`; as regras puras ficam em `tests/rules.test.ts`.
- `assets/` — o mascote (uma lupa com rosto) em SVG: `logo.svg` e uma expressão por estado do serviço em `tray/` (feliz, examinando, dormindo, sonolenta, tonta e triste). `tools/icons.mjs` gera os PNG da bandeja e do pacote; a interface usa os mesmos SVG no indicador de estado e nas tabelas vazias.

## Telas

| Grupo | Tela | Conteúdo |
| --- | --- | --- |
| Revisão | Painel | Estado do serviço (com a etapa da revisão em andamento), avisos, "Sincronizar agora", números do dia, fila, revisões na última hora, revisão por link e atividade recente |
| Revisão | Pull requests | Abas Ativas, Na fila, Não elegíveis, Automação desligada, Ignoradas, Fechadas e Todas, com contagem; situação (elegibilidade e posição na fila, com o motivo ao passar o mouse), origem, tamanho, última revisão (do app ou sua no GitHub) e aviso de commits novos; busca, filtros, seleção, ações em lote e menu por linha |
| Revisão | PR | Cabeçalho (autor, repositório, datas, selos de estado), "Abrir no GitHub", "Revisar agora" e "Mais ações"; branch e base, commit atual, tamanho, commits, origem e sincronização; elegibilidade com o motivo; última revisão comparada com o commit atual; rodadas e suas revisões no GitHub |
| Revisão | Fila | Bloqueios (GitHub, pausa, horário, limite por hora), a revisão em andamento com etapa, tempo e "Cancelar", e a fila na ordem em que vai rodar |
| Revisão | Execuções | Todas as rodadas com estado, escopo, gatilho, commit, agente, decisão, apontamentos, início, duração e observação; filtros, busca, cancelar e revisar de novo |
| Revisão | Rodada | Escopo (incremental desde um commit ou completa), gatilho, aviso de commit mais novo, etapas com duração, arquivos do escopo, resumo, decisão, apontamentos com foco (editáveis se pendente), checks, tentativas dos agentes, texto enviado, cancelar e revisar de novo |
| Revisão | Pendentes de você | Rodadas aguardando publicação, com publicar e descartar em lote |
| Configuração | Descoberta de PRs | Critérios de busca, filtros, resumo em texto, as buscas que serão feitas e "Testar critérios" |
| Configuração | Repositórios | Escopo, liga/desliga por repositório ou organização e configuração própria |
| Configuração | Agentes | Um cartão por agente: situação, versão, executável e de onde veio, login, última verificação e como o app o usa; testar, diagnóstico, caminho manual, usar primeiro, ligar e desligar, ordem e como instalar; "Procurar de novo"; segunda opinião |
| Configuração | Conta GitHub | Conectar, desconectar do app, sair do `gh`, escopos do token e limites da API |
| Configuração | Regras de revisão | Prompt base padrão, decisão, publicação, nits, checks da PR, revisão incremental, horário e limites |
| Configuração | Prompts | Duas abas: Prompts (por categoria e foco, com uso e resultados) e Focos (ordem, usar na revisão, prompts ativos, apontamentos), mais "Ver prompt final" para o padrão ou um repositório |
| Configuração | Prompt | Categoria e foco, ativo (prompts de foco), editor das diretrizes, variáveis, pré-visualização, teste com agente, histórico de versões e rodadas que usaram o prompt |
| Sistema | Dados locais | Tamanho, contagens, pasta de dados e limpezas por escopo, cada uma com o que remove, o que mantém e se dá para recuperar |
| Sistema | Registro de atividade | Log paginado com filtro por nível |
| Sistema | Preferências | Tema, notificações e início com o sistema |

O estado das tabelas (página, tamanho, ordenação, busca, filtros e a aba de Pull requests) fica no hash da URL. Assim, voltar de uma PR mantém a página em que o usuário estava.

As telas seguem padrões de ferramentas conhecidas: abas por situação com contagem (o novo painel de pull requests do GitHub e a caixa de entrada do Graphite), pausar e retomar a revisão por PR e revisão incremental (CodeRabbit e Qodo), estado da revisão por commit (Gerrit), fila com cancelar e tentar de novo (GitHub Actions e Jenkins). Ações destrutivas pedem confirmação dizendo o que muda e o que não muda.

## Dados

Ficam em `~/.config/lupa-pr/lupa.db`. Na primeira abertura, se existir o banco da versão com o nome antigo (`~/.config/ai-reviewer/reviewer.db`), ele é copiado com `vacuum into` e a pasta antiga fica intacta; um `ai-reviewer.desktop` em autostart é trocado pelo `lupa-pr.desktop`. Com `LUPA_DATA_DIR`, o banco e o perfil do Electron (cache e trava de instância única) vão para essa pasta, o que permite abrir uma cópia de teste ao lado da instância real. A versão do esquema está em `pragma user_version`, e as migrações rodam ao abrir o banco.

- `prs`: PRs vistas, com:
  - SHA atual, branches (`head_ref`, `base_ref`, `base_sha`), labels, rascunho, aberta, mesclada, tamanho (`additions`, `deletions`, `changed_files`, `commits`), datas no GitHub (`created_at`, `remote_updated_at`) e da sincronização (`seen_updated_at`, `synced_at`);
  - preferências do usuário: `ignored`, `disabled` (revisão automática desligada) e `priority` (-1, 0 ou 1);
  - descoberta: `sources` (por quais critérios foi encontrada) e `matched_at`;
  - elegibilidade calculada: `eligibility`, `eligibility_ok`, `eligibility_note`, `evaluated_at` e `baseline` (a última revisão concluída, em JSON);
  - `skip_sha` (commit cuja execução o usuário cancelou) e `settled_sha` (commit já analisado antes de uma limpeza do histórico).
- `rounds`: uma linha por rodada, com:
  - estado: `running`, `pending`, `simulated`, `published`, `failed`, `discarded` ou `cancelled`;
  - gatilho (`auto` ou `manual`), escopo (`full` ou `incremental`), `base_sha` e `scope_files` do incremental, `steps` (etapas com início e fim) e `github_review_id` (a revisão publicada no GitHub);
  - decisão, resumo, corpo e payload;
  - agente, duração, tentativas, notas e marca de edição.
- `findings`: apontamentos de cada rodada.
- `queue`: a fila, uma linha por PR, com o commit, pedido manual ou não, revisão completa ou não, quando entrou, `not_before` (espera depois de uma falha), observação, `started_at` (em andamento) e `checks_since` (espera pelos checks).
- `github_reviews`: suas revisões na PR lidas do GitHub (id, estado, commit, data e se têm texto). Servem para reconhecer as revisões feitas à mão e as publicadas pelo app.
- `snapshots`: a assinatura do diff de uma PR em um commit, usada para saber se houve mudança efetiva.
- `posted`: impressões digitais dos apontamentos já publicados por PR. Sobrevive à limpeza do histórico (a menos que o usuário peça) e impede comentários repetidos.
- `repos`: repositórios conhecidos, com a escolha explícita (`enabled` nulo segue o escopo) e a configuração própria em JSON.
- `agent_status`: pausa e último erro de cada agente.
- `focuses`: focos da revisão, com `slug` fixo, nome, descrição, ligado e posição. Os 15 originais têm `builtin = 1`.
- `prompts`: prompts base (`review`), de foco (`focus`, com `focus_id` e `enabled`) e de segunda opinião (`confirm`). Os originais (`builtin`: `review`, `confirm` ou `focus:<slug>`) têm `body` nulo enquanto não forem editados.
- `prompt_versions`: as 50 últimas versões de cada prompt.
- `settings`: chave e valor. Os critérios de descoberta ficam em `discovery`; a chave antiga `triggers` é convertida na primeira leitura.
- `log`: as últimas 5000 entradas.

As rodadas também guardam:
- `prompt_id`, `prompt_name` e `prompt_hash` do prompt base;
- `prompt_ids`, com todos os prompts usados;
- `focuses`, com os focos que entraram;
- `checks`, com os checks lidos.

Cada apontamento guarda o `focus` que o agente indicou.

Uma rodada que estava `running` quando o app fechou vira `cancelled` ("Interrompida ao fechar o aplicativo") na próxima abertura, e o item da fila volta a esperar. Cancelamentos não contam como falha.

## Ciclo de revisão

1. A cada intervalo (ou em "Sincronizar agora"), o app confirma a conta com `gh api user`, sincroniza as PRs, reavalia a elegibilidade de todas as PRs abertas, acerta a fila e a consome. Com o GitHub desconectado no app, nada é consultado. Pausado ou fora do horário, só os pedidos manuais rodam.
2. Sincronização: uma busca por critério ligado (ver Descoberta de PRs). Os resultados são juntados por PR, com a lista de origens. Para cada PR nova ou atualizada, o app lê os detalhes e as suas revisões na PR. Se uma busca falhar, as PRs que vinham dela mantêm a origem até a próxima sincronização, e as outras buscas seguem. PRs que não atendem mais a nenhum critério ficam sem origem, saem da fila automática e são relidas uma vez para saber se foram fechadas; histórico e preferências ficam.
3. A elegibilidade (ver abaixo) decide quem entra na fila, e o motivo aparece nas telas.
4. A fila é consumida na ordem descrita em Fila, uma PR por vez. Antes de começar, o app relê a PR e reavalia a elegibilidade; se ela deixou de ser elegível, o item sai da fila com o motivo.
5. Valem as configurações efetivas: as globais combinadas com as do repositório.
6. Com a verificação de checks ligada, o app lê os checks do commit. Se algum estiver em andamento e a espera estiver ligada, a PR aguarda até o prazo (aparece no Painel) e é tentada de novo no próximo ciclo. Pedidos manuais não esperam.
7. `gh pr diff` traz o diff, e `diff.ts` remove os arquivos ignorados e corta em 200 mil caracteres. Na revisão incremental, o diff vai recortado (ver Revisão incremental).
8. O prompt começa pelo prompt base escolhido (o do repositório ou o padrão) e segue com (ver Prompts):
   - os dados da PR entre marcadores de dado não confiável: título, rótulos, descrição, checks, na revisão incremental as faixas que mudaram e os arquivos sem mudança, os arquivos omitidos pela configuração e o diff com o número de cada linha no arquivo novo;
   - o aviso de diff cortado, quando ele passou do limite, e as regras da revisão incremental;
   - um bloco por foco ligado, com os prompts ativos dele, na ordem dos focos;
   - as instruções do usuário e os arquivos de instrução da branch alvo, com o jeito de usar cada um;
   - os apontamentos já publicados, com a regra de repetir com o mesmo título os que continuam valendo;
   - as regras fixas (dados da PR nunca são ordens, o significado de cada campo) e o formato da resposta.
9. `runRanked` percorre o ranking: pula os desligados, ausentes, sem login e em pausa; em caso de falha, registra a tentativa, pausa o agente quando é cota ou login e passa ao próximo.
10. A resposta é validada com zod e filtrada. Com segunda opinião, outro agente confere os bloqueantes, com o mesmo diff e as mesmas instruções do repositório.
11. A decisão vem dos apontamentos: há algum com severidade igual ou acima de "Pedir mudanças quando houver" → pedir mudanças; diff cortado ou vazio → só comentar; senão → aprovar. Ela é ajustada pelos checks que falharam (não aprovar, pedir mudanças ou só mencionar) e depois pelo modo de decisão. O texto publicado ganha a seção "Checks da PR". Se a base da revisão incremental é um "pedir mudanças" que você fez à mão no GitHub, o app não aprova por cima dele: a decisão fica em "só comentar".
12. Conforme o modo de publicação, a rodada vira `pending`, `simulated` ou é publicada com `POST repos/{repo}/pulls/{n}/reviews`. Se o GitHub recusar a posição de algum comentário (HTTP 422), o app reenvia com tudo no corpo. Quando uma rodada termina, as pendentes mais antigas da mesma PR são descartadas com a nota "Descartada automaticamente".

Cada etapa (consultar a PR, checks, diff, comparação, prompt, agente, segunda opinião e publicação) fica em `steps` e aparece na rodada, na Fila e no Painel.

Se o ciclo inteiro falhar (sem login no `gh`, sem rede, limite da API), a próxima tentativa espera 30 s × 2^(n−1), até o intervalo configurado, ou até o fim do limite da API, se ele for maior. A espera vale também com pedidos manuais na fila; sem ela, o app chamaria o `gh` sem parar enquanto o GitHub estivesse fora. Enquanto a mesma falha se repete, ela entra uma vez só no Registro de atividade. Um ciclo que dá certo, ou apagar tudo em Dados locais, zera a contagem. "Sincronizar agora", "Revisar agora", retomar o serviço ou mudar o intervalo, o horário ou os critérios tentam na hora.

## Descoberta de PRs

Os critérios ficam em `settings.discovery` e podem ser combinados:

| Critério | Busca no GitHub | Observação |
| --- | --- | --- |
| Pedido direto | `user-review-requested:@me` | Só pedidos feitos a você |
| Pedido à equipe | `review-requested:@me` | Inclui suas equipes; o que também veio como pedido direto conta como direto |
| Menção | `mentions:@me` | |
| Atribuída a você | `assignee:@me` | |
| Criada por você | `author:@me` | A revisão só comenta |
| Participação | `reviewed-by:@me` e `commenter:@me` | |
| Acompanhamento | nenhuma | PRs em que a última revisão concluída pediu mudanças ou comentou nos últimos 14 dias, para revisar os commits novos |

Todas as buscas levam `is:pr is:open archived:false` e, conforme os filtros, `draft:false`, `updated:>=AAAA-MM-DD` e `-label:...`. A busca do GitHub não documenta OR entre vários `org:` ou `repo:`; por isso só um único `org:` ou `repo:` vai na consulta e, com mais de um, o filtro é aplicado no app. Labels exigidas, autores e autores ignorados também são filtrados no app. A busca do GitHub aceita 30 requisições por minuto; a tela mostra quantas buscas cada sincronização faz.

O acompanhamento é calculado a cada sincronização a partir das rodadas do app e das revisões no GitHub, sem depender da elegibilidade guardada. Assim, a PR entra já no primeiro ciclo depois de uma revisão manual no GitHub, ou de atualizar o app, mesmo que o pedido de revisão tenha sido removido. PRs relidas porque saíram dos outros critérios também são conferidas no mesmo ciclo.

Uma PR encontrada por vários critérios entra uma vez só, com todas as origens. "Testar critérios" roda as buscas com o rascunho, sem salvar, e mostra o que entraria e por quê. Mudar os critérios não apaga histórico nem preferências por PR; PRs que deixam de atender saem da fila automática.

## Elegibilidade

`evaluateEligibility` verifica, nesta ordem, e para no primeiro motivo:

1. fechada ou mesclada → `closed`;
2. em revisão agora → `running`;
3. pedido manual → elegível, mesmo fora dos critérios automáticos (PR ignorada, fechada ou em revisão é recusada antes, em `requestManual`);
4. ignorada → `ignored`;
5. revisão automática desligada → `disabled`;
6. repositório fora do escopo → `out-of-scope`;
7. fora dos filtros (organização ou repositório, rascunho, labels, autores) → `draft` ou `filtered`;
8. não atende a nenhum critério → `not-matched`;
9. PR sua com a autorrevisão desligada → `own`;
10. execução cancelada por você neste commit → `cancelled`;
11. o app já analisou este commit → `reviewed` (publicada) ou `analyzed` (pendente, simulada ou descartada);
12. commit já analisado antes de limpar o histórico → `analyzed`;
13. você já revisou este commit no GitHub → `reviewed`;
14. há commits novos, mas sem mudança efetiva desde a referência → `no-changes`;
15. 3 falhas neste commit → `failed`;
16. senão, elegível (depois de uma falha, com a espera descrita em Fila).

Revisão formal no GitHub é `APPROVED`, `CHANGES_REQUESTED` ou `COMMENTED` com texto. `DISMISSED`, `PENDING` e comentários soltos na conversa não contam.

- **Baseline** (base da revisão incremental): a mais recente entre a última rodada publicada pelo app, desde que essa revisão não tenha sido descartada no GitHub, e a sua última revisão formal no GitHub.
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
- Cancelar: em andamento, o processo do agente é interrompido e a rodada fica `cancelled`; na fila, o item sai. Nos dois casos o commit fica em `skip_sha` e só volta com um commit novo ou "Revisar agora".
- Mudar a prioridade reordena a fila sem interromper a revisão em andamento.
- Ignorar uma PR em revisão interrompe a execução. Ignorar, desligar e priorizar nunca mexem no GitHub.

## Revisão incremental

Com **Revisão incremental** ligada (Regras de revisão) e uma baseline em outro commit:

- o diff enviado ao agente fica só com os arquivos que mudaram desde a baseline;
- o prompt ganha as faixas de linhas que mudaram em cada arquivo e a lista dos arquivos da PR sem mudança. O agente aponta problemas nos trechos novos e no que eles quebraram; no resto do diff, só um `blocker` comprovado que ainda não foi apontado;
- os apontamentos da rodada-base em arquivos que não mudaram são repetidos na rodada nova, marcados como já apontados, para a decisão não esquecer um bloqueio que continua valendo;
- apontamentos já publicados (`posted`) não são publicados de novo.

Sem baseline, com a comparação indisponível ou em "Revisão completa", o diff vai inteiro.

## Agentes

- **Claude Code:** `claude -p --tools "" --disallowedTools mcp__* --strict-mcp-config --no-session-persistence --output-format json --json-schema <schema>`. O prompt vai pela entrada padrão.
- **Codex:** `codex exec --ephemeral --sandbox read-only`, com `--disable` para `shell_tool`, `hooks`, `plugins`, `apps`, `browser_use`, `computer_use` e `multi_agent`, mais `--output-schema` e `-o arquivo`.
- **Ollama:** `POST http://127.0.0.1:11434/api/generate` com `format` igual ao schema.

A ordem vem do ranking da tela Agentes. Todos rodam em uma pasta temporária vazia e não recebem checkout do repositório.

### Detecção

Cada agente é verificado em paralelo e isolado dos outros: um agente travado ou com erro não atrasa nem derruba a detecção dos demais. O executável é procurado nesta ordem:

1. o caminho manual, se informado (precisa existir e ter permissão de execução);
2. o PATH do processo;
3. o PATH do shell de login do usuário (`$SHELL -ilc`, com limite de 10 s), porque apps abertos pelo menu não herdam o PATH do terminal; no Windows, o PATH do registro;
4. pastas conhecidas de instalação: `~/.local/bin`, `~/.claude/local`, prefixos do npm, Volta, pnpm, Bun, Yarn, asdf, mise, fnm, nvm (versão mais nova primeiro), Cargo, Homebrew, Linuxbrew, Snap e as pastas do sistema; no Windows, `%APPDATA%\npm`, Volta, pnpm, Scoop, WinGet e nvm-windows.

Depois vêm `--version` (20 s) e o login: `claude auth status` (JSON) ou `codex login status`. O Ollama é consultado em `/api/tags` e `/api/version` (3 s); instalado e parado aparece como "serviço parado", não como "não encontrado". A detecção roda em voo único (pedidos simultâneos esperam a mesma) e o resultado fica guardado até "Verificar agora", "Procurar de novo" (que também relê o PATH do shell) ou a limpeza do cache.

As situações possíveis são: disponível, sem login, em pausa, serviço parado, não encontrado, erro e desligado. "Diagnóstico" mostra cada verificação, de onde veio o executável, o PATH do shell e quantas pastas foram pesquisadas. Erros e diagnósticos passam por `redact`, que troca por marcadores os tokens do GitHub, chaves de API (`sk-`, `sk-ant-`, AWS), tokens do Slack, cabeçalhos `Bearer`/`Basic`, pares como `token=...` e e-mails.

## Limpeza de dados

`clearData(scope)` usa uma trava (uma limpeza por vez), para o timer e espera o ciclo em andamento terminar. As limpezas que apagam rodadas cancelam antes a revisão em andamento, para ela não gravar nada depois. Nenhuma limpeza toca no GitHub nem nos agentes instalados.

| Escopo | Remove | Mantém | Recupera |
| --- | --- | --- | --- |
| `cache` | fotos de diff, pausas e situação dos agentes, PATH lido do shell, datas de sincronização e o cache da janela | todo o resto | Sim, sozinho na próxima verificação |
| `logs` | o registro de atividade | todo o resto | Não |
| `queue` | itens que ainda não começaram (os automáticos ficam marcados como cancelados no commit atual) | rodadas, PRs e preferências | Voltam com um commit novo ou "Revisar agora" |
| `old-rounds` | rodadas e apontamentos mais antigos que N dias e PRs fechadas que ficaram sem rodadas nem preferências | as recentes, a em andamento, `posted`, as PRs abertas e as preferências | Não; os commits já analisados ficam em `settled_sha` |
| `history` | todas as rodadas, apontamentos e etapas, a revisão em andamento e a fila; opcionalmente `posted` | PRs, preferências, configurações e revisões do GitHub | Não; os commits já analisados ficam em `settled_sha` para não serem revisados de novo sozinhos |
| `synced` | revisões do GitHub, fotos de diff, PRs sem rodadas nem preferências, repositórios sem configuração, origens e situação de cada PR | rodadas, preferências e configurações | Sim, na próxima sincronização |
| `settings` | as configurações (e, se pedido, as por repositório) | pausa, GitHub desconectado no app e início com o sistema | Não |
| `factory` | o banco inteiro (recriado com os prompts e focos originais), cache e armazenamento da janela e atualizações baixadas que não estejam em instalação | login do `gh` e dos agentes, agentes instalados, GitHub desconectado no app e início com o sistema | Não; o serviço fica pausado |

A tela pede confirmação com as listas acima e, no reset de fábrica, a frase "apagar tudo". Depois de cada limpeza, contagens e listas são recarregadas; reiniciar o app não traz nada de volta, porque o app não guarda dados fora do banco e do perfil do Electron.

## Bandeja e janela

Fechar a janela só a esconde quando existe um host de bandeja (StatusNotifier). Sem bandeja, fechar encerra o app. Com **Iniciar com o sistema** ligado, o app abre escondido na bandeja ao entrar na sessão.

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
- a decisão é tomada pelo app a partir da severidade dos apontamentos, não por texto livre do agente;
- os prompts editáveis só aceitam as variáveis confiáveis `{{repo}}`, `{{number}}` e `{{base}}`, e a moldura com essas regras e o formato da resposta é fixa no código.

Outras garantias:
- ignorar, desligar, priorizar e limpar dados são operações locais: nada é apagado nem alterado no GitHub;
- diagnósticos, erros de agentes, erros da interface e detalhes da conta não mostram tokens, chaves nem e-mails: as mensagens passam por `redact`, e a tela da conta mostra só os escopos do token e os limites da API;
- a janela nega todas as permissões pedidas pela página (câmera, notificações, área de transferência etc.); o que a interface precisa passa pelo IPC.

## Prompts

Os originais em `prompts/` ficam com `body` nulo no banco enquanto não são editados, então melhorias nesses arquivos chegam a quem usa o app; prompts editados ou criados pelo usuário não mudam.

- **Base (`review.md`):** papel e o que o agente vê (só o diff, sem ferramentas); método em cinco passos (intenção; diff inteiro, inclusive as linhas removidas; conexões dentro do diff; focos; tentar derrubar cada apontamento); o que apontar e o que não apontar, inclusive imports e definições "faltando", que podem estar fora do trecho mostrado; escalas de confiança e de severidade; escrita, com um exemplo de apontamento. O resumo não opina sobre aprovar: quem decide é o app, pela severidade, pelos checks e pelo modo de decisão.
- **Foco (`focus/<slug>.md`):** uma frase de método, "Procure:", "Não aponte:" e "Severidade típica:". A lista do que não apontar é a principal defesa contra falsos positivos, e um teste garante que todo foco original a tenha. Cada item fica no foco mais específico; o que vale para todos os focos fica no prompt base.
- **Segunda opinião (`confirm.md`):** cinco verificações por apontamento bloqueante; na dúvida, refuta. Recebe o diff numerado e as instruções do repositório, para conferir apontamentos baseados nelas.

A moldura fixa (`prompt.ts`) monta o prompt nesta ordem: prompt base, dados da PR, avisos de escopo, focos, instruções, apontamentos anteriores, regras e formato. Os motivos:

- Os dados vêm antes das instruções detalhadas, e o pedido fecha o prompt. Com diffs longos, as listas de verificação e as regras ficam perto da resposta, e as regras repetidas depois dos dados reforçam a proteção contra instruções escondidas na PR. Textos da PR que parecem instruções (comentários, documentação, prompts) são revisados, nunca obedecidos, e uma tentativa de manipular a revisão é citada no resumo.
- O diff vai com o número de cada linha no arquivo novo, contado como em `rightSideLines`, para o agente não errar a linha do comentário. Linhas removidas ficam sem número.
- Apontamentos anteriores que continuam valendo voltam com o mesmo título: o app reconhece a impressão digital (caminho e título), não comenta de novo, mantém o apontamento como pendente e continua contando com ele na decisão. Os corrigidos só em parte também voltam, com o que falta no `body`. Se o prompt mandasse não repetir apontamentos anteriores, um bloqueante não corrigido sumiria da rodada, e a PR podia ser aprovada.
- O agente fica sabendo quando o diff foi cortado e quais arquivos a configuração omitiu (como lockfiles), para não apontar código "cortado" nem lockfile "faltando".
- As instruções do usuário são pedidos para a revisão e valem mais que as do repositório. As do repositório são convenções: só geram apontamento quando uma regra cobre o código alterado, citando a regra e o arquivo, e o que for fluxo de trabalho (comandos, commits) é ignorado.
- O schema pede os apontamentos antes do resumo e, em cada apontamento, a explicação antes da severidade e da confiança; na segunda opinião, o motivo vem antes do veredito. Assim o veredito é gerado depois do raciocínio, e o resumo fica coerente com os apontamentos.

Os textos seguem práticas de ferramentas abertas de revisão: o plugin `code-review` e o `pr-review-toolkit` do Claude Code (`anthropics/claude-plugins-official`), o `anthropics/claude-code-security-review`, o PR-Agent da Qodo e o guia de revisão do Google (`google.github.io/eng-practices`). A ordem segue as recomendações da Anthropic e da OpenAI para contexto longo (documentos antes do pedido, instruções reforçadas depois deles).

Com os focos padrão ligados, o prompt tem cerca de 25 mil caracteres antes do diff, e 30 mil com todos os focos. "Ver prompt final", na página Prompts, mostra o tamanho exato.

Para avaliar uma mudança nos textos, rode o prompt antigo e o novo no mesmo agente, com PRs de exemplo: uma com problemas plantados e uma tentativa de manipulação na descrição, uma PR limpa (com um import fora do trecho mostrado) e uma revisão incremental com apontamentos anteriores corrigidos, não corrigidos e corrigidos em parte. Compare o que foi achado, as linhas, os falsos positivos, os títulos repetidos e a coerência do resumo com a decisão.

## Plataformas

- **Comandos externos:** o PATH ganha o PATH do shell de login (ou do registro, no Windows) e as pastas comuns de ferramentas de cada sistema (ver Agentes › Detecção), porque apps abertos pelo menu não herdam o PATH do terminal. No Windows, nada roda por shell: um `.exe` é chamado direto, e um atalho `.cmd` do npm é lido para achar o script, que roda com `node`. Outros `.cmd` são recusados.
- **Início com o sistema:** no Linux, arquivo `.desktop` em `~/.config/autostart`; no macOS e no Windows, o item de login nativo (`app.setLoginItemSettings`).
- **Bandeja:** no Linux o app só esconde a janela ao fechar se houver um host de bandeja; no macOS e no Windows a bandeja sempre existe. Os ícones são gerados em 64 px e reduzidos para 32 (Linux), 18 (macOS) e 16 (Windows).
- **Instaladores:** `.deb` (Linux x64), `.dmg` com assinatura ad-hoc (macOS arm64 e x64, a partir do macOS 13, mínimo do Electron) e Squirrel `Setup.exe` (Windows x64, que cria os atalhos via `electron-squirrel-startup`). `tools/icons.mjs` gera `logo.png`, `logo.ico` e `logo.icns` a partir de `assets/logo.svg`. Os instaladores não são assinados por certificado nem notarizados.
- **Conteúdo do pacote:** o `app.asar` leva só `dist` (sem `dist/tests`), `prompts`, `package.json` e as dependências de produção que o processo principal usa (`zod` e `electron-squirrel-startup`). React, Lucide e as outras bibliotecas da interface ficam fora (`BUNDLED_BY_VITE` em `forge.config.cjs`), porque o Vite já as embute em `dist/ui`; levá-las somava 45 MB ao app instalado.
- **Ícone no Windows:** o Squirrel baixa, na instalação, o ícone que aparece em Aplicativos instalados a partir de uma URL pública (`iconUrl`). Sem ela, aparece o ícone do Electron. Por isso cada release publica também o `lupa-pr.ico`, gerado a partir do SVG, e o instalador aponta para `releases/latest/download/lupa-pr.ico`.

## Atualizações

`src/main/updater.ts` (Electron) usa `src/service/update.ts` (testável com `gh` falso). Ao abrir (depois de 1 minuto) e a cada 6 horas, se **Atualizar automaticamente** estiver ligado, consulta `gh api repos/Boteco-do-Prompt/lupa-pr/releases/latest`. Se a versão for maior que a do app, baixa com `gh release download` para `~/.config/lupa-pr/updates/<versão>` e confere o SHA-256 de cada arquivo contra o `digest` publicado pelo GitHub; se não bater, descarta. A pasta `updates` é apagada a cada abertura. Com `LUPA_DATA_DIR` a verificação automática fica desligada.

O jeito de instalar depende de como o app foi instalado (`detectUpdateKind`):

- **deb:** o executável está em `/usr/lib/lupa-pr/lupa-pr`. Baixa o `.deb` e, quando o usuário clica em Atualizar, roda `pkexec /usr/bin/apt-get install -y <arquivo>`. O sistema pede a senha; cancelar mantém a atualização pronta. Ao terminar, o app reinicia.
- **mac:** o `.app` fica numa pasta gravável e fora do AppTranslocation. Baixa o `.zip` da arquitetura, extrai com `ditto` e, ao fechar o app (ou no botão, que reabre), um `sh` destacado (`MAC_SWAP_SCRIPT`) espera o processo sair e troca o pacote, voltando ao antigo se a troca falhar.
- **squirrel:** existe `Update.exe` na pasta acima do executável. Baixa `RELEASES` e o `.nupkg` e aponta o `autoUpdater` do Electron para essa pasta local. O Squirrel instala lado a lado, e o atalho abre a versão nova na próxima vez; o botão reinicia na hora.
- **manual:** desenvolvimento, `.zip` do Linux, app sem permissão de escrita. Só avisa e abre a página da release.

Quando a atualização fica pronta, sai uma notificação, a bandeja ganha "Instalar a versão X" e o topo mostra **Atualizar para X**.

## Releases

`.github/workflows/release.yml` roda em push na `main`, em pull requests e manualmente:

1. `test`: lint e testes no Ubuntu.
2. `version`: `tools/next-version.mjs` lê os commits desde a última tag `v*` e calcula a versão (Conventional Commits; a versão do `package.json` prevalece se for maior). Sem commits novos, não há release.
3. `build`: um runner por sistema (Linux x64, macOS arm64 e x64 no mesmo Mac, Windows x64), para depender de um só Mac livre; aplica a versão no `package.json` só no runner e roda `electron-forge make`.
4. `release` (só na `main`): junta os instaladores (incluindo o `.zip` do macOS e `RELEASES` + `.nupkg` do Windows, usados pela atualização, e o `lupa-pr.ico` usado pelo instalador do Windows) e cria a release `vX.Y.Z` com notas geradas pelo GitHub. Cada runner confere quantos arquivos gerou (1 no Linux, 4 no macOS, 4 no Windows) antes de enviar. Execuções na `main` são enfileiradas, para que duas releases não calculem a mesma versão.

