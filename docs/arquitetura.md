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
  - `service.ts`: o loop, os gatilhos, o escopo, o horário, o limite por hora, a edição e a publicação das rodadas, a conta e a limpeza;
  - `settings.ts`: padrões, validação com zod, configuração efetiva por repositório, focos ligados por repositório, curingas de nomes de checks e janela de horário;
  - `focuses.ts`: os 15 focos originais e o SQL que os cria na migração 4;
  - `github.ts`: busca de PRs, diff, checks do commit, instruções, repositórios do usuário, estado do login e envio do review pelo `gh`;
  - `login.ts`: fluxo de dispositivo do `gh auth login --web`;
  - `agents.ts`: detecção, chamada, classificação de falhas e ranking com fallback;
  - `review.ts`: schemas, filtro de ruído, decisão, ajuste por checks, modo de decisão, segunda opinião e montagem do review;
  - `diff.ts`: separação por arquivo, arquivos ignorados e linhas comentáveis;
  - `prompt.ts`: montagem do prompt (base, blocos por foco e moldura fixa) e do prompt de confirmação. Os textos originais ficam em `prompts/review.md`, `prompts/confirm.md` e `prompts/focus/<slug>.md`;
  - `store.ts`: SQLite, migrações e listas paginadas;
  - `process.ts`: execução de comandos com timeout.
- `src/main/` — Electron: janela, IPC (só aceita a própria página), bandeja, notificações e autostart (`~/.config/autostart/lupa-pr.desktop`).
- `src/ui/` — interface React + Tailwind:
  - `App.tsx` traz o menu lateral com três grupos e o roteamento por hash;
  - `DataTable.tsx` é a tabela paginada usada em todas as listas;
  - `pages/` tem uma tela por contexto.
- `tests/` — testes `node:test` offline, com `gh` e agentes falsos.
- `assets/` — o mascote (uma lupa com rosto) em SVG: `logo.svg` e uma expressão por estado do serviço em `tray/` (feliz, examinando, dormindo, sonolenta, tonta e triste). `tools/icons.mjs` gera os PNG da bandeja e do pacote; a interface usa os mesmos SVG no indicador de estado e nas tabelas vazias.

## Telas

| Grupo | Tela | Conteúdo |
| --- | --- | --- |
| Revisão | Painel | Estado do serviço, avisos, números do dia, revisão por link e atividade recente |
| Revisão | Pull requests | Uma linha por PR, com o estado da última rodada |
| Revisão | PR | Cabeçalho da PR e tabela das suas rodadas |
| Revisão | Rodada | Resumo, decisão, apontamentos com foco (editáveis se pendente), checks do commit, tentativas dos agentes e texto enviado |
| Revisão | Pendentes de você | Rodadas aguardando publicação |
| Configuração | Repositórios | Escopo, liga/desliga por repositório ou organização e configuração própria |
| Configuração | Agentes | Ranking, modelo, situação, pausas, teste e segunda opinião |
| Configuração | Conta GitHub | Conectar, desconectar do app e sair do `gh` |
| Configuração | Regras de revisão | Prompt base padrão, decisão, publicação, nits, checks da PR, gatilhos, horário e limites |
| Configuração | Prompts | Duas abas: Prompts (por categoria e foco, com uso e resultados) e Focos (ordem, usar na revisão, prompts ativos, apontamentos), mais "Ver prompt final" para o padrão ou um repositório |
| Configuração | Prompt | Categoria e foco, ativo (prompts de foco), editor das diretrizes, variáveis, pré-visualização, teste com agente, histórico de versões e rodadas que usaram o prompt |
| Sistema | Dados locais | Tamanho, contagens e limpezas |
| Sistema | Registro de atividade | Log paginado com filtro por nível |
| Sistema | Preferências | Tema, notificações e início com o sistema |

O estado das tabelas (página, tamanho, ordenação, busca e filtros) fica no hash da URL. Assim, voltar de uma PR mantém a página em que o usuário estava.

## Dados

Ficam em `~/.config/lupa-pr/lupa.db`. Na primeira abertura, se existir o banco da versão com o nome antigo (`~/.config/ai-reviewer/reviewer.db`), ele é copiado com `vacuum into` e a pasta antiga fica intacta; um `ai-reviewer.desktop` em autostart é trocado pelo `lupa-pr.desktop`. Com `LUPA_DATA_DIR`, o banco e o perfil do Electron (cache e trava de instância única) vão para essa pasta, o que permite abrir uma cópia de teste ao lado da instância real. A versão do esquema está em `pragma user_version`, e as migrações rodam ao abrir o banco.

- `prs`: PRs vistas, com SHA atual, labels, aberta e ignorada. O estado mostrado é derivado da última rodada.
- `rounds`: uma linha por rodada, com:
  - estado: `running`, `pending`, `simulated`, `published`, `failed` ou `discarded`;
  - decisão, resumo, corpo e payload;
  - agente, duração, tentativas, notas e marca de edição.
- `findings`: apontamentos de cada rodada.
- `posted`: impressões digitais dos apontamentos já publicados por PR. Sobrevive à limpeza do histórico e impede comentários repetidos.
- `repos`: repositórios conhecidos, com a escolha explícita (`enabled` nulo segue o escopo) e a configuração própria em JSON.
- `agent_status`: pausa e último erro de cada agente.
- `focuses`: focos da revisão, com `slug` fixo, nome, descrição, ligado e posição. Os 15 originais têm `builtin = 1`.
- `prompts`: prompts base (`review`), de foco (`focus`, com `focus_id` e `enabled`) e de segunda opinião (`confirm`). Os originais (`builtin`: `review`, `confirm` ou `focus:<slug>`) têm `body` nulo enquanto não forem editados.
- `prompt_versions`: as 50 últimas versões de cada prompt.

As rodadas também guardam:
- `prompt_id`, `prompt_name` e `prompt_hash` do prompt base;
- `prompt_ids`, com todos os prompts usados;
- `focuses`, com os focos que entraram;
- `checks`, com os checks lidos.

Cada apontamento guarda o `focus` que o agente indicou.
- `settings`: chave e valor.
- `log`: as últimas 5000 entradas.

Uma rodada que estava `running` quando o app fechou vira `failed` na próxima abertura e é tentada de novo, até 3 vezes por commit.

## Ciclo de revisão

1. Se o GitHub estiver desconectado no app, o serviço estiver pausado ou estiver fora do horário, nada é consultado. Pedidos manuais furam o horário.
2. `gh api user` confirma a conta.
3. Candidatos:
   - os pedidos manuais;
   - a busca `review-requested:@me` (ou `user-review-requested:@me` sem equipes);
   - `author:@me`, se a autorrevisão estiver ligada;
   - as PRs revisadas nos últimos 14 dias cuja última publicação não foi aprovação.
4. Uma PR é pulada se estiver:
   - fechada ou em draft;
   - fora do escopo (conta no aviso do Painel);
   - fora dos filtros de autor ou label;
   - ignorada;
   - já revisada no SHA atual;
   - com 3 falhas nesse SHA.
5. Valem as configurações efetivas: as globais combinadas com as do repositório.
6. Com a verificação de checks ligada, o app lê os checks do commit. Se algum estiver em andamento e a espera estiver ligada, a PR aguarda até o prazo (aparece no Painel) e é tentada de novo no próximo ciclo. Pedidos manuais não esperam.
7. `gh pr diff` traz o diff, e `diff.ts` remove os arquivos ignorados e corta em 200 mil caracteres.
8. O prompt começa pelo prompt base escolhido (o do repositório ou o padrão) e segue com:
   - um bloco por foco ligado, com os prompts ativos dele, na ordem dos focos;
   - as regras de dados não confiáveis e dos campos;
   - as instruções globais e do repositório;
   - os arquivos de instrução da branch alvo;
   - os apontamentos já publicados;
   - os dados da PR e os checks, entre marcadores de dado não confiável.
9. `runRanked` percorre o ranking: pula os desligados, ausentes, sem login e em pausa; em caso de falha, registra a tentativa, pausa o agente quando é cota ou login e passa ao próximo.
10. A resposta é validada com zod e filtrada. Com segunda opinião, outro agente confere os bloqueantes.
11. A decisão vem dos apontamentos: há algum com severidade igual ou acima de "Pedir mudanças quando houver" → pedir mudanças; diff cortado ou vazio → só comentar; senão → aprovar. Ela é ajustada pelos checks que falharam (não aprovar, pedir mudanças ou só mencionar) e depois pelo modo de decisão. O texto publicado ganha a seção "Checks da PR".
12. Conforme o modo de publicação, a rodada vira `pending`, `simulated` ou é publicada com `POST repos/{repo}/pulls/{n}/reviews`. Se o GitHub recusar a posição de algum comentário (HTTP 422), o app reenvia com tudo no corpo.

## Agentes

- **Claude Code:** `claude -p --tools "" --disallowedTools mcp__* --strict-mcp-config --no-session-persistence --output-format json --json-schema <schema>`. O prompt vai pela entrada padrão.
- **Codex:** `codex exec --ephemeral --sandbox read-only`, com `--disable` para `shell_tool`, `hooks`, `plugins`, `apps`, `browser_use`, `computer_use` e `multi_agent`, mais `--output-schema` e `-o arquivo`.
- **Ollama:** `POST http://127.0.0.1:11434/api/generate` com `format` igual ao schema.

A ordem vem do ranking da tela Agentes. Todos rodam em uma pasta temporária vazia e não recebem checkout do repositório.

## Bandeja e janela

Fechar a janela só a esconde quando existe um host de bandeja (StatusNotifier). Sem bandeja, fechar encerra o app. Com **Iniciar com o sistema** ligado, o app abre escondido na bandeja ao entrar na sessão.

## Segurança

Nenhum código da PR é baixado para disco nem executado. As únicas coisas baixadas são as atualizações do próprio app, só da release oficial e com o SHA-256 conferido. O risco que sobra é a injeção de prompt, mitigada assim:
- título, descrição, diff, checks e apontamentos anteriores vão entre `<<<DADOS` e `DADOS>>>`, e os marcadores que aparecem dentro desse conteúdo são neutralizados;
- as instruções do repositório são lidas só da branch alvo;
- a decisão é tomada pelo app a partir da severidade dos apontamentos, não por texto livre do agente;
- os prompts editáveis só aceitam as variáveis confiáveis `{{repo}}`, `{{number}}` e `{{base}}`, e a moldura com essas regras e o formato da resposta é fixa no código.

## Prompts

Os originais em `prompts/` ficam com `body` nulo no banco enquanto não são editados, então melhorias nesses arquivos chegam a quem usa o app; prompts editados ou criados pelo usuário não mudam.

- **Base (`review.md`):** papel e limites (o agente só vê o diff), método em quatro passos (intenção, desenho, focos, tentar derrubar cada apontamento), o que apontar, o que não apontar, escala de confiança, severidade e escrita.
- **Foco (`focus/<slug>.md`):** uma frase de método, "Procure:", "Não aponte:" e "Severidade típica:". A lista do que não apontar é a principal defesa contra falsos positivos, e um teste garante que todo foco original a tenha.
- **Segunda opinião (`confirm.md`):** cinco verificações por apontamento bloqueante; na dúvida, refuta.

Os textos seguem práticas de ferramentas abertas de revisão: o plugin `code-review` e o `pr-review-toolkit` do Claude Code (`anthropics/claude-plugins-official`), o `anthropics/claude-code-security-review`, o PR-Agent da Qodo e o guia de revisão do Google (`google.github.io/eng-practices`).

Com os focos padrão ligados, o prompt tem de 21 a 23 mil caracteres antes do diff. "Ver prompt final", na página Prompts, mostra o tamanho exato.

## Plataformas

- **Comandos externos:** o PATH ganha as pastas comuns de ferramentas de cada sistema (`~/.local/bin`, Homebrew no macOS, `%APPDATA%\npm` e `GitHub CLI` no Windows), porque apps abertos pelo menu não herdam o PATH do terminal. No Windows, nada roda por shell: um `.exe` é chamado direto, e um atalho `.cmd` do npm é lido para achar o script, que roda com `node`. Outros `.cmd` são recusados.
- **Início com o sistema:** no Linux, arquivo `.desktop` em `~/.config/autostart`; no macOS e no Windows, o item de login nativo (`app.setLoginItemSettings`).
- **Bandeja:** no Linux o app só esconde a janela ao fechar se houver um host de bandeja; no macOS e no Windows a bandeja sempre existe. Os ícones são gerados em 64 px e reduzidos para 32 (Linux), 18 (macOS) e 16 (Windows).
- **Instaladores:** `.deb` (Linux), `.dmg` com assinatura ad-hoc (macOS) e Squirrel `Setup.exe` (Windows, que cria os atalhos via `electron-squirrel-startup`). `tools/icons.mjs` gera `logo.png`, `logo.ico` e `logo.icns` a partir de `assets/logo.svg`. Os instaladores não são assinados por certificado nem notarizados.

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
4. `release` (só na `main`): junta os instaladores (incluindo o `.zip` do macOS e `RELEASES` + `.nupkg` do Windows, usados pela atualização) e cria a release `vX.Y.Z` com notas geradas pelo GitHub. Execuções na `main` são enfileiradas, para que duas releases não calculem a mesma versão.

