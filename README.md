# Lupa PR

<img src="assets/logo.svg" alt="Mascote do Lupa PR: uma lupa curiosa" width="96" />

Aplicativo para Linux, macOS e Windows que revisa automaticamente as pull requests em que você foi pedido como revisor (ou outras que você escolher). Ele fica na bandeja, procura PRs novas a cada poucos minutos e as analisa com os agentes de IA que você já usa na máquina (Claude Code, Codex ou Ollama). Você confere o resultado, e ele comenta por linha e aprova a PR ou pede mudanças.

Não há servidor, chave de API nem serviço do sistema. O app usa o que já está na sua máquina:

- **GitHub CLI (`gh`)** autenticado (o próprio app faz o login pelo navegador, em Conta GitHub), para ler as PRs e publicar a revisão na sua conta;
- **um agente de IA** autenticado: `claude` (Claude Code), `codex` (Codex CLI) ou um modelo rodando no Ollama.

## Instalar

Baixe o instalador do seu sistema na [última release](https://github.com/Boteco-do-Prompt/lupa-pr/releases/latest).

- **Linux (Debian, Ubuntu e derivados, 64 bits):** `lupa-pr_<versão>_amd64.deb`

  ```bash
  sudo apt install ./lupa-pr_<versão>_amd64.deb
  ```

- **macOS 13 ou mais novo:** `Lupa-PR-<versão>-macos-arm64.dmg` (Apple Silicon) ou `-macos-x64.dmg` (Intel). Arraste o app para Aplicativos. O app ainda não é assinado pela Apple, então na primeira vez libere-o com:

  ```bash
  xattr -dr com.apple.quarantine "/Applications/Lupa PR.app"
  ```

- **Windows 10 ou 11 (64 bits):** `Lupa-PR-<versão>-windows-x64-Setup.exe`. O instalador não é assinado, então o SmartScreen pode avisar: clique em **Mais informações** e **Executar assim mesmo**.

Depois, abra **Lupa PR** pelo menu de aplicativos.

## Atualizações

Depois de instalado, o app se atualiza sozinho: ele procura uma versão nova ao abrir e a cada 6 horas e a baixa em segundo plano. Quando ela fica pronta, aparece o botão **Atualizar para X.Y.Z** no topo.

- **Windows:** a versão nova é usada na próxima vez que o app abrir.
- **macOS:** a versão nova é instalada quando o app fecha.
- **Linux (.deb):** clique em **Atualizar** e confirme com sua senha, porque pacotes do sistema exigem permissão de administrador.

Dá para desligar em **Preferências › Atualizações**.

## Como funciona

1. A cada 2 minutos (configurável) o app busca as PRs abertas pelos **critérios de descoberta** que você escolher: pedidos de revisão para você ou para suas equipes, menções, PRs atribuídas a você, criadas por você ou em que você já revisou ou comentou. Dá para filtrar por organização, repositório, label, autor, rascunho e atividade recente, escolhendo de listas que vêm do seu GitHub, e testar os critérios antes de salvar.
2. Você decide quais repositórios revisar: **todos** ou **só os selecionados**, ligando um por um ou a organização inteira. Cada repositório pode ter regras próprias.
3. Cada PR mostra a situação, o motivo (por exemplo, "commits novos, mas o código não mudou") e a próxima ação. Você pode ignorar uma PR, desligar a revisão automática dela, mudar a prioridade, pedir uma revisão agora ou cancelar, uma a uma ou em lote. Nada disso mexe no GitHub.
4. O app reconhece as suas revisões no GitHub, inclusive as feitas à mão, e só revisa de novo quando o código muda de verdade: rebase, merge da base, commit vazio ou revert não disparam revisão. Com commits novos, a revisão é **incremental**: foca no que mudou desde a última revisão concluída.
5. Ele lê o diff com `gh pr diff`, ignora lockfiles e arquivos gerados e lê `AGENTS.md`, `CLAUDE.md` e `.lupa.md` da branch alvo.
6. Você monta a lista de agentes, cada um com um nome, um provedor e um modelo escolhido entre os que ele oferece. O primeiro disponível recebe só texto, sem nenhuma ferramenta, e responde em JSON. Se ele estiver sem cota ou sem login, entra em pausa e o próximo assume na mesma rodada. O app encontra os agentes mesmo quando aberto pelo menu (lê o PATH do seu shell e as pastas de nvm, asdf, mise, Volta, Homebrew e outras), e a tela Agentes mostra o que falta para usar cada provedor.
7. O prompt junta o prompt base com um bloco para cada **foco** ligado (segurança, bugs, regressões, testes, desempenho, legibilidade, código limpo, arquitetura limpa e outros que você criar). Cada apontamento volta marcado com o foco dele.
8. O app lê os **checks da PR** (GitHub Actions e outros CIs). Ele espera os que estão rodando até um prazo, mostra o resultado ao agente e no texto da revisão e, por padrão, não aprova uma PR com check falhando.
9. O app filtra o ruído e decide entre **pedir mudanças**, **aprovar** ou **só comentar**, respeitando o modo de decisão (por exemplo, "nunca aprovar").
10. Ele nunca repete um comentário já publicado. Depois que você aprova, o acompanhamento para; a PR só volta se um critério a encontrar de novo (por exemplo, um novo pedido de revisão).

**Nada é publicado sem você.** O padrão é **Esperar minha aprovação**: cada rodada vai para **Pendentes de você**, onde você pode editar o resumo, a decisão e os apontamentos, e então publicar ou descartar. Em **Automação › Regras de revisão** dá para trocar por **Só simular** ou por **Publicar direto**.

## Telas

- **Revisão:** Painel (o que está acontecendo e o que precisa de você), Pull requests (uma lista com filtros por situação, repositório, autor e outros, e ações por linha e em lote; cada PR abre com a situação, a próxima ação, o resultado e o histórico), Pendentes de você, Fila (ordem de execução, revisão em andamento, cancelar e esvaziar) e Execuções (todas as rodadas, com etapas, duração e revisar de novo).
- **Configuração:**
  - **Automação:** quais PRs entram (Descoberta de PRs), como são revisadas (Regras de revisão) e quando (Agenda e limites);
  - **Repositórios:** onde o app revisa sozinho e as regras próprias de cada um;
  - **Agentes:** a tabela de agentes (ordem, provedor, modelo, situação, ligar e desligar), os provedores desta máquina, com teste, diagnóstico, caminho manual e como instalar, e a segunda opinião;
  - **Prompts:** na aba Focos, escolha quais focos são usados na revisão, crie e ordene focos; com "Ver prompt final", veja o prompt montado; na aba Prompts, ative ou desative prompts de cada foco, edite o prompt base, crie variações por repositório, teste com uma PR de exemplo, volte a versões anteriores e compare os resultados;
  - **Conta GitHub:** conectar, desconectar, permissões do token e cota da API.
- **Sistema:** Dados locais (quanto o app ocupa, o que guarda e a limpeza de cada tipo de dado, com o que não dá para desfazer em separado), Registro de atividade e Preferências (tema, notificações, início com o sistema e atualizações).

Todas as listas são tabelas paginadas, com busca, filtros e ordenação.

## Desenvolvimento

Use Node 24 LTS.

```bash
npm ci
npm run lint     # typecheck do serviço e da interface
npm test         # build + testes offline (gh e agente falsos)
npm start        # build + abre o app
npm run package  # gera o instalador do sistema atual em out/make
```

Para abrir o app sem tocar nos seus dados, aponte o banco para outra pasta com `LUPA_DATA_DIR=/tmp/lupa-pr npm start`. Os registros internos do Chromium ficam desligados; para vê-los, use `ELECTRON_ENABLE_LOGGING=1 npm start`.

Detalhes técnicos em [docs/arquitetura.md](docs/arquitetura.md).

## Releases

Cada push na `main` roda os testes e, se houver commits novos desde a última tag, gera os instaladores de Linux, macOS (Apple Silicon e Intel) e Windows e publica uma release `vX.Y.Z` com eles. A versão sai dos commits (Conventional Commits): `feat` sobe a versão menor, os demais tipos sobem o patch e `!` ou `BREAKING CHANGE` marcam mudança incompatível. Para forçar uma versão, suba-a no `package.json`. Pull requests rodam os testes e os builds, sem publicar.

