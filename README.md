<img src="assets/logo.svg" alt="Mascote do Lupa PR: uma lupa curiosa" width="96" />

# Lupa PR

O Lupa PR revisa por você as pull requests em que pediram a sua revisão. Ele fica na bandeja do computador, encontra as PRs, analisa o código com a IA que você já usa (Claude Code, Codex ou Ollama) e deixa a revisão pronta. **Você confere e publica com um clique.**

Funciona em Linux, macOS e Windows. Não precisa de servidor nem de chave de API.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/imagens/painel-escuro.png" />
  <img src="docs/imagens/painel.png" alt="Painel do Lupa PR: uma PR em revisão, três revisões pendentes, a fila e a atividade recente" />
</picture>

## Veja funcionando

![Fluxo completo: o app revisa a PR, você abre a revisão pendente, remove um apontamento, publica e ela vai para o GitHub](docs/imagens/fluxo-principal.gif)

1. Alguém pede a sua revisão no GitHub.
2. O app encontra a PR em até 2 minutos e a analisa.
3. A revisão aparece em **Pendentes de você**, com uma decisão sugerida (aprovar, pedir mudanças ou comentar), um resumo e comentários por linha.
4. Você ajusta o que quiser e clica em **Publicar**.

**Nada vai para o GitHub sem o seu clique**, a menos que você ligue a publicação direta.

## Comece em 4 passos

### 1. Instale o que o app usa

Você precisa de dois programas:

**O GitHub CLI (`gh`)**, versão 2.45 ou mais nova, para ler as PRs e publicar na sua conta.

| Sistema | Como instalar |
| --- | --- |
| macOS | `brew install gh` |
| Windows | `winget install --id GitHub.cli --source winget` |
| Linux | `sudo apt install gh` no Ubuntu 24.04, no Debian 13 e nos mais novos. Em um sistema mais antigo, veja [gh no Linux](docs/instalacao.md#gh-no-linux). |

**Um agente de IA**, à sua escolha. Um só já basta.

| Agente | O que precisa | Como preparar |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/setup) | Conta paga do Claude ou do Claude Console | Instale, abra o terminal, rode `claude` e faça login |
| [Codex](https://developers.openai.com/codex/cli) | Conta do ChatGPT com acesso ao Codex | Instale e rode `codex login` |
| [Ollama](https://ollama.com/download) | Um computador que rode modelos locais | Instale e rode `ollama pull qwen2.5-coder:7b` |

### 2. Instale o Lupa PR

Baixe o arquivo do seu sistema na [última versão](https://github.com/Boteco-do-Prompt/lupa-pr/releases/latest):

| Sistema | Arquivo | Como abrir |
| --- | --- | --- |
| Windows 10 ou 11 | `...-windows-x64-Setup.exe` | Execute. Se o SmartScreen avisar, clique em **Mais informações** e **Executar assim mesmo**. |
| macOS 13 ou mais novo | `...-macos-arm64.dmg` (Apple Silicon) ou `...-macos-x64.dmg` (Intel) | Arraste para Aplicativos e rode o comando abaixo. |
| Ubuntu, Debian e derivados | `lupa-pr_..._amd64.deb` | `sudo apt install ./lupa-pr_*_amd64.deb`, na pasta do download. |

No macOS, libere o app na primeira vez, porque ele ainda não é assinado pela Apple:

```bash
xattr -dr com.apple.quarantine "/Applications/Lupa PR.app"
```

### 3. Conecte o GitHub

Abra o Lupa PR e clique em **Conectar**, no Painel. Ele abre a **Conta GitHub**: clique em **Conectar** de novo e o app mostra um código: copie, abra o GitHub pelo botão, cole e autorize. Se você já usa o `gh` no terminal, a conta aparece conectada e não há nada a fazer.

![Conectar o GitHub: Conectar no Painel, Conectar na Conta GitHub, copiar o código, autorizar no navegador](docs/imagens/conectar-github.gif)

> [!TIP]
> Depois de conectar, o app já começa a revisar as PRs que esperam por você, e isso usa a cota do seu agente. Para configurar antes, clique em **Pausar**, no topo, e em **Retomar** quando terminar.

### 4. Confira se o agente está pronto

Abra **Agentes**. O app encontra sozinho os programas instalados. Se pelo menos um estiver **Disponível**, está tudo certo.

![Tela Agentes com Claude Code e Codex disponíveis e o Ollama não encontrado](docs/imagens/agentes.png)

Agora é só esperar: a primeira revisão aparece em **Pendentes de você**. Para ver um resultado na hora, cole o link de qualquer PR no Painel:

![Colar o link de uma PR no Painel e receber a revisão](docs/imagens/revisar-por-link.gif)

## O que chega ao GitHub

A revisão sai na sua conta, como uma revisão normal: o resumo no corpo e cada apontamento como comentário na linha do código. Um comentário fica assim:

> **🔴 Bloqueante · Bugs e lógica · O total fica negativo quando o cupom vale mais que a compra**
>
> Com um subtotal de R$ 20 e um cupom de R$ 50, a função devolve -30, e o pagamento é criado com esse valor.
>
> ```suggestion
>   return Math.max(0, subtotal - cupom.desconto);
> ```

A assinatura "Revisão gerada automaticamente por IA (Lupa PR)" vai no fim. Dá para trocar ou tirar em **Automação › Regras de revisão**.

## O que você quer fazer?

| Quero... | Onde |
| --- | --- |
| Ver o que precisa de mim | **Pendentes de você** |
| Revisar uma PR agora | **Painel › Revisar uma PR específica**, ou **Revisar agora** no menu da PR |
| Parar tudo por um tempo | **Pausar**, no topo ou na bandeja |
| Fechar o app de vez | **Encerrar aplicativo**, no fim do menu lateral |
| Que o app esqueça uma PR | Menu da PR › **Ignorar PR** (nada muda no GitHub) |
| Revisar só alguns repositórios | **Repositórios › Só os que eu ligar** |
| Testar sem publicar nada | **Automação › Regras de revisão › Só simular** |
| Que ele nunca aprove sozinho | **Automação › Regras de revisão › O que o app pode decidir** |
| Que ele siga as regras do meu time | Crie um `AGENTS.md`, `CLAUDE.md` ou `.lupa.md` no repositório |
| Rodar só em horário comercial | **Automação › Agenda e limites** |

## Guias

| Guia | Para quando você quiser |
| --- | --- |
| [Instalação e atualização](docs/instalacao.md) | O passo a passo por sistema, atualizar e desinstalar |
| [Uso no dia a dia](docs/uso-diario.md) | Entender as telas, as situações de cada PR, a fila e as novas rodadas |
| [Configurações](docs/configuracao.md) | Escolher quais PRs entram, como e quando são revisadas, e regras por repositório |
| [Agentes e prompts](docs/agentes-e-prompts.md) | Trocar de modelo, usar vários agentes, pedir segunda opinião e ajustar o que a IA procura |
| [Problemas comuns](docs/problemas-comuns.md) | Resolver um erro ou entender por que uma PR não foi revisada |
| [Arquitetura](docs/arquitetura.md) | Conhecer o projeto por dentro |

## Perguntas rápidas

**Ele publica sem eu ver?** Não por padrão. Toda revisão espera em **Pendentes de você**. A opção **Publicar direto** existe, mas só vale se você ligar e confirmar.

**Para onde vai o código da PR?** Para o agente que você escolheu: Anthropic no Claude Code, OpenAI no Codex. Com um modelo local do Ollama, a análise fica na sua máquina. O Lupa PR não tem servidor, e o histórico fica só no seu computador.

**Ele roda o código da PR?** Não. O agente recebe apenas texto e trabalha sem ferramentas. Nada da PR é baixado para o disco nem executado.

**Quanto custa?** O app é gratuito. As revisões usam a cota da sua conta no agente, com um limite de 10 por hora, que você pode mudar.

**Ele revisa de novo quando chegam commits?** Sim, se o código mudou de verdade, e olhando só para o que mudou. Rebase e merge da base não disparam outra revisão. Depois de aprovar, ele só volta se pedirem a sua revisão outra vez.

## Desenvolvimento

Use Node 24 LTS.

```bash
npm ci
npm run lint     # typecheck do serviço e da interface
npm test         # build + testes offline (gh e agente falsos)
npm start        # build + abre o app
npm run package  # gera o instalador do sistema atual em out/make
```

Para abrir o app sem tocar nos seus dados, use outra pasta com `LUPA_DATA_DIR=/tmp/lupa-pr npm start`. A pasta nova separa os dados, mas o app usa o mesmo `gh` e os mesmos agentes: pause o serviço se não quiser que ele revise. Para ver os registros internos do Chromium, use `ELECTRON_ENABLE_LOGGING=1 npm start`.

### Releases

Cada push na `main` roda os testes e, se houver commits novos desde a última tag, gera os instaladores de Linux, macOS (Apple Silicon e Intel) e Windows e publica uma release `vX.Y.Z`. A versão sai dos commits (Conventional Commits): `feat` sobe a versão menor, os demais tipos sobem o patch e `!` ou `BREAKING CHANGE` marcam mudança incompatível. Para forçar uma versão, suba-a no `package.json`. Pull requests rodam os testes e os builds, sem publicar.
