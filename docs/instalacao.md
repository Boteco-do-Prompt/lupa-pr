# Instalação e atualização

[← Voltar ao README](../README.md)

O Lupa PR não traz uma IA própria nem guarda senha do GitHub. Ele usa dois programas que ficam na sua máquina: o **GitHub CLI (`gh`)** e **um agente de IA**. Instale os dois e depois o app.

- [1. GitHub CLI](#1-github-cli)
- [2. Agente de IA](#2-agente-de-ia)
- [3. Lupa PR](#3-lupa-pr)
- [Atualizar](#atualizar)
- [Desinstalar](#desinstalar)

## 1. GitHub CLI

O app precisa do `gh` **2.45 ou mais novo**. Se você já o tem, confira com `gh --version`.

### gh no macOS

```bash
brew install gh
```

### gh no Windows

```powershell
winget install --id GitHub.cli --source winget
```

### gh no Linux

No Ubuntu 24.04, no Debian 13 e nos mais novos, o pacote do sistema já serve:

```bash
sudo apt install gh
```

O Ubuntu 22.04 e o Debian 12 trazem uma versão antiga demais. Neles, e nos sistemas derivados deles, use o repositório oficial do GitHub CLI. Este comando é o da [documentação oficial](https://github.com/cli/cli/blob/trunk/docs/install_linux.md) para Ubuntu e Debian:

```bash
(type -p wget >/dev/null || (sudo apt update && sudo apt install wget -y)) \
	&& sudo mkdir -p -m 755 /etc/apt/keyrings \
	&& out=$(mktemp) && wget -nv -O$out https://cli.github.com/packages/githubcli-archive-keyring.gpg \
	&& cat $out | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg > /dev/null \
	&& sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
	&& sudo mkdir -p -m 755 /etc/apt/sources.list.d \
	&& echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null \
	&& sudo apt update \
	&& sudo apt install gh -y
```

Se já havia um `gh` antigo, o mesmo comando o atualiza.

O login pode ficar para depois: o próprio Lupa PR faz isso pelo navegador, em **Conta GitHub**.

## 2. Agente de IA

Escolha pelo menos um. Com dois, quando o primeiro fica sem cota, o segundo assume sozinho.

### Claude Code

Precisa de uma conta Pro, Max, Ultra, Team, Enterprise ou do Claude Console. O plano gratuito do Claude não inclui o Claude Code.

| Sistema | Comando |
| --- | --- |
| macOS e Linux | `curl -fsSL https://claude.ai/install.sh \| bash` |
| Windows (PowerShell) | `irm https://claude.ai/install.ps1 \| iex` |

Depois rode `claude` no terminal e faça o login que ele pede. Outras formas de instalar estão no [site oficial](https://code.claude.com/docs/en/setup).

### Codex

| Sistema | Comando |
| --- | --- |
| macOS e Linux | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` |
| Windows | `powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 \| iex"` |
| Qualquer um, com Node.js | `npm install -g @openai/codex` |

Depois rode `codex login`. Mais detalhes no [site oficial](https://developers.openai.com/codex/cli).

### Ollama

Roda modelos na sua máquina, sem conta e sem enviar o código para fora. A qualidade depende do modelo e do seu computador.

1. Instale pelo [site oficial](https://ollama.com/download).
2. Baixe o modelo sugerido: `ollama pull qwen2.5-coder:7b`.

Com esse modelo, o Ollama entra na lista de agentes sozinho. Com outro, crie o agente em **Agentes › Novo agente**.

## 3. Lupa PR

Baixe o instalador na [última versão](https://github.com/Boteco-do-Prompt/lupa-pr/releases/latest).

### Windows 10 ou 11 (64 bits)

Execute `Lupa-PR-<versão>-windows-x64-Setup.exe`. O instalador ainda não é assinado, então o SmartScreen pode avisar: clique em **Mais informações** e em **Executar assim mesmo**.

### macOS 13 ou mais novo

1. Abra o `.dmg` do seu Mac: `arm64` para Apple Silicon (M1 em diante) ou `x64` para Intel. Na dúvida, veja em **Menu Apple › Sobre Este Mac**.
2. Arraste o Lupa PR para **Aplicativos**.
3. Libere o app no Terminal, porque ele ainda não é assinado pela Apple:

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Lupa PR.app"
   ```

### Ubuntu, Debian e derivados (64 bits)

Na pasta do download:

```bash
sudo apt install ./lupa-pr_*_amd64.deb
```

O `./` é necessário: sem ele, o `apt` procura o pacote na internet.

### Primeira abertura

Abra **Lupa PR** pelo menu de aplicativos e siga os [passos 3 e 4 do README](../README.md#3-conecte-o-github). Para abrir o app junto com o computador, ligue **Preferências › Iniciar com o sistema**. Ele abre escondido na bandeja.

## Atualizar

O app procura uma versão nova ao abrir e a cada 6 horas, e a baixa em segundo plano. Quando ela fica pronta, aparece **Atualizar para X.Y.Z** no topo da janela.

| Sistema | O que acontece |
| --- | --- |
| Windows | A versão nova é usada na próxima vez que o app abrir. O botão reinicia na hora. |
| macOS | A versão nova é instalada quando o app fecha. O botão reinicia na hora. |
| Linux (`.deb`) | Clique no botão e confirme com a sua senha, porque pacotes do sistema exigem permissão de administrador. |

Para procurar na hora ou desligar, vá em **Preferências › Atualizações**. A atualização também usa o `gh`, então precisa da conta conectada.

![Preferências: tema, notificações, início com o sistema e atualizações](imagens/preferencias.png)

## Desinstalar

| Sistema | Como remover o app | Onde ficam os dados |
| --- | --- | --- |
| Windows | **Configurações › Aplicativos** | `%APPDATA%\lupa-pr` |
| macOS | Arraste o app para o Lixo | `~/Library/Application Support/lupa-pr` |
| Linux | `sudo apt remove lupa-pr` | `~/.config/lupa-pr` |

Os dados (histórico, configurações e prompts) continuam na pasta depois de desinstalar. Apague a pasta para não deixar nada. O que você já publicou continua no GitHub, e o `gh` e os agentes continuam instalados.
