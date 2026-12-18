# Lupa PR

<img src="assets/logo.svg" alt="Mascote do Lupa PR: uma lupa curiosa" width="96" />

Aplicativo para Linux que revisa automaticamente as pull requests em que você foi pedido como revisor. Ele fica na bandeja, procura PRs novas a cada poucos minutos e as analisa com os agentes de IA que você já usa na máquina (Claude Code, Codex ou Ollama). Você confere o resultado, e ele comenta por linha e aprova a PR ou pede mudanças.

Não há servidor, chave de API nem serviço do sistema. O app usa o que já está na sua máquina:

- **GitHub CLI (`gh`)** autenticado (o próprio app faz o login pelo navegador, em Conta GitHub), para ler as PRs e publicar a revisão na sua conta;
- **um agente de IA** autenticado: `claude` (Claude Code), `codex` (Codex CLI) ou um modelo rodando no Ollama.

## Instalar

Baixe o pacote e instale.

```bash
sudo apt install ./lupa-pr_0.1.0_amd64.deb
```

Também há um `.zip` com o executável `lupa-pr` para rodar sem instalar. Abra **Lupa PR** no menu de aplicativos.

## Como funciona

1. A cada 2 minutos (configurável) o app busca as PRs abertas que pedem sua revisão. Você escolhe se valem os pedidos para suas equipes, se suas próprias PRs entram (só com comentários), quais autores e labels, e em que horário.
2. Você decide quais repositórios revisar: **todos** ou **só os selecionados**, ligando um por um ou a organização inteira. Cada repositório pode ter regras próprias.
3. Para cada PR nova, ou com commits novos, ele lê o diff com `gh pr diff`, ignora lockfiles e arquivos gerados e lê `AGENTS.md`, `CLAUDE.md` e `.lupa.md` da branch alvo.
4. O primeiro agente disponível do seu ranking recebe só texto, sem nenhuma ferramenta, e responde em JSON. Se ele estiver sem cota ou sem login, entra em pausa e o próximo assume na mesma rodada.
5. O prompt junta o prompt base com um bloco para cada **foco** ligado (segurança, bugs, regressões, testes, desempenho, legibilidade, código limpo, arquitetura limpa e outros que você criar). Cada apontamento volta marcado com o foco dele.
6. O app lê os **checks da PR** (GitHub Actions e outros CIs). Ele espera os que estão rodando até um prazo, mostra o resultado ao agente e no texto da revisão e, por padrão, não aprova uma PR com check falhando.
7. O app filtra o ruído e decide entre **pedir mudanças**, **aprovar** ou **só comentar**, respeitando o modo de decisão (por exemplo, "nunca aprovar").
8. Em novos commits, ele revisa de novo sem repetir o que já comentou. Depois de aprovar, para de acompanhar a PR.

**Nada é publicado sem você.** O padrão é **Revisar antes de publicar**: cada rodada vai para **Pendentes de você**, onde você pode editar o resumo, a decisão e os apontamentos, e então publicar ou descartar. Em **Regras de revisão** dá para trocar por **Só simular** ou por **Publicar direto**.

## Telas

- **Revisão:** Painel, Pull requests (cada PR abre a lista das suas rodadas, e cada rodada abre o detalhe) e Pendentes de você.
- **Configuração:** Repositórios, Agentes (ranking, modelo, pausas e teste), Conta GitHub (conectar e desconectar), Regras de revisão (inclui os checks da PR) e Prompts (na aba Focos, escolha quais focos são usados na revisão, crie e ordene focos; com "Ver prompt final", veja o prompt montado; na aba Prompts, ative ou desative prompts de cada foco, edite o prompt base, crie variações por repositório, teste com uma PR de exemplo, volte a versões anteriores e compare os resultados).
- **Sistema:** Dados locais (limpar rodadas antigas, histórico, registro e cache dos agentes), Registro de atividade e Preferências (tema, notificações e início com o sistema).

Todas as listas são tabelas paginadas, com busca, filtros e ordenação.

## Desenvolvimento

Use Node 24 LTS.

```bash
npm ci
npm run lint     # typecheck do serviço e da interface
npm test         # build + testes offline (gh e agente falsos)
npm start        # build + abre o app
npm run package  # gera .deb e .zip em out/make
```

Para abrir o app sem tocar nos seus dados, aponte o banco para outra pasta com `LUPA_DATA_DIR=/tmp/lupa-pr npm start`.

Detalhes técnicos em [docs/arquitetura.md](docs/arquitetura.md).
