# Problemas comuns

[← Voltar ao README](../README.md)

Comece pelo **Painel**: quase todo problema aparece ali, com um botão que leva à solução. Se o Painel disser que está tudo bem e mesmo assim algo não funcionar, abra o **Registro de atividade** e filtre por **Erro** e **Aviso**.

**GitHub**
- [GitHub desconectado](#github-desconectado)
- [Não foi possível verificar suas PRs](#não-foi-possível-verificar-suas-prs)
- [GitHub CLI (gh) não encontrado](#github-cli-gh-não-encontrado)
- [O gh é antigo demais](#o-gh-é-antigo-demais)
- [Falta uma permissão no token](#falta-uma-permissão-no-token)
- [Limite da API do GitHub atingido](#limite-da-api-do-github-atingido)

**Agentes**
- [Agente sem login ou não encontrado](#agente-sem-login-ou-não-encontrado)
- [Agente em pausa ou sem cota](#agente-em-pausa-ou-sem-cota)
- [Nenhum agente disponível agora](#nenhum-agente-disponível-agora)

**Revisões**
- [Uma PR não aparece](#uma-pr-não-aparece)
- [A PR aparece, mas não é revisada](#a-pr-aparece-mas-não-é-revisada)
- [A revisão falhou](#a-revisão-falhou)
- [A PR mudou depois desta rodada](#a-pr-mudou-depois-desta-rodada)
- [O app só comenta, nunca aprova](#o-app-só-comenta-nunca-aprova)
- [Comentários demais, ou errados](#comentários-demais-ou-errados)

**O aplicativo**
- [O sistema bloqueia a instalação](#o-sistema-bloqueia-a-instalação)
- [Fechei a janela e o app sumiu](#fechei-a-janela-e-o-app-sumiu)
- [A atualização não instala](#a-atualização-não-instala)
- [Não foi possível abrir o Lupa PR](#não-foi-possível-abrir-o-lupa-pr)
- [Quero recomeçar do zero](#quero-recomeçar-do-zero)

[Ainda não resolveu?](#ainda-não-resolveu)

---

## GitHub

### GitHub desconectado

Falta o login, ele expirou ou você desconectou a conta do app. Clique em **Conectar** e siga o código. [Veja o passo a passo](../README.md#3-conecte-o-github).

### Não foi possível verificar suas PRs

A mensagem em vermelho, logo abaixo, diz o motivo. Se ela falar de conexão ou disser que o GitHub demorou, confira a internet. O app tenta de novo sozinho, com intervalos cada vez maiores. **Sincronizar agora** tenta na hora.

### GitHub CLI (gh) não encontrado

![Conta GitHub com o aviso "gh não instalado"](imagens/gh-ausente.png)

1. [Instale o `gh`](instalacao.md#1-github-cli).
2. Volte a **Conta GitHub** e clique em **Verificar de novo**.
3. Se continuar igual, clique em **Encerrar aplicativo**, no fim do menu lateral, e abra de novo.

### O gh é antigo demais

![Conta GitHub avisando que o gh desta máquina é antigo demais](imagens/gh-antigo.png)

O app precisa do `gh` 2.45 ou mais novo. O aviso aparece ao conectar ou ao sair da conta e, em versões muito antigas, também no Painel.

1. Confira com `gh --version`.
2. Atualize como em [Instalar o GitHub CLI](instalacao.md#1-github-cli). No Ubuntu 22.04 e no Debian 12, use o repositório oficial, porque o pacote do sistema é antigo.
3. Tente de novo no app.

### Falta uma permissão no token

![Conta GitHub avisando que falta a permissão read:org](imagens/permissao-faltando.png)

| Falta | O que deixa de funcionar |
| --- | --- |
| `repo` | Ler repositórios privados |
| `read:org` | Achar pedidos de revisão feitos a uma equipe sua |

Clique em **Copiar comando**, cole no terminal e autorize no navegador:

```bash
gh auth refresh -s read:org
```

Depois, clique em **Atualizar**, na mesma tela.

### Limite da API do GitHub atingido

O GitHub limita quantas consultas cada conta faz. O app espera a renovação sozinho, e o Painel mostra o horário. Se acontecer sempre, desligue critérios que trazem muitas PRs (como **Que você já revisou ou comentou**) ou aumente o intervalo em **Automação › Agenda e limites**. Quanto resta da cota está em **Conta GitHub**.

---

## Agentes

### Agente sem login ou não encontrado

Abra **Agentes** e veja a parte **Provedores**. Um programa que nunca esteve pronto aparece só ali, e não na tabela de cima.

![Provedores com o Claude Code sem login e o Ollama não encontrado](imagens/agente-sem-login.png)

| Situação | O que fazer |
| --- | --- |
| **Sem login** | Copie o comando do botão, rode no terminal e faça login |
| **Não encontrado** | Instale pelo botão **Como instalar** |
| **Parado** (Ollama) | Abra o Ollama |
| **Sem modelo** ou **Modelo ausente** (Ollama) | Rode `ollama pull qwen2.5-coder:7b`, ou escolha outro modelo no agente |
| **Com erro** | Leia a mensagem e abra o **Diagnóstico** |

Depois, clique em **Verificar de novo**.

**Está instalado e o app não encontra?** Isso acontece quando o programa está em uma pasta incomum. No terminal, rode `which claude` (ou `which codex`). No Windows, use `where.exe claude`. Em **Agentes**, abra o menu **...** do provedor, escolha **Informar o caminho** e cole o resultado.

O **Diagnóstico**, no mesmo menu, mostra o que foi verificado e onde o app procurou:

![Diagnóstico do Claude Code com a falha em Login](imagens/diagnostico.png)

### Agente em pausa ou sem cota

![Claude Code em pausa por falta de cota, com o Codex assumindo](imagens/agente-em-pausa.png)

O limite de uso da sua conta acabou. O app deixa esse agente em pausa até a hora informada pelo provedor (ou por 1 hora, se ele não informar) e usa o próximo da lista. Você não precisa fazer nada.

Para acontecer menos: tenha um segundo agente, escolha um modelo mais econômico ou baixe o **Máximo de rodadas por hora**. Se a cota já voltou, clique em **Verificar de novo**.

### Nenhum agente disponível agora

![Painel com o aviso de que nenhum agente está disponível](imagens/sem-agente.png)

A fila preserva seus pedidos enquanto nenhum agente estiver disponível. Essa espera não conta como falha da PR.

Confira o login, a cota e os modelos em **Agentes**. Os pedidos aguardam na fila, e o app os retoma quando detecta um agente disponível. Se o mesmo erro se repete, a espera entre as tentativas aumenta, até 6 horas. Depois de corrigir, use **Verificar de novo** ou **Testar** em **Agentes** para não esperar. Se você pausou o app, use **Retomar** para liberar as revisões automáticas.

---

## Revisões

### Uma PR não aparece

Em **Automação › Descoberta de PRs**, clique em **Testar agora**. O resultado mostra o que entra, o que fica de fora e o motivo. Os mais comuns:

- Ninguém pediu a sua revisão. Por padrão, o app só procura PRs em que você ou uma equipe sua foi pedido como revisor.
- O pedido foi para uma equipe, e [falta a permissão `read:org`](#falta-uma-permissão-no-token).
- A PR está em rascunho.
- O repositório está desligado. Neste caso, o Painel avisa e oferece **Ligar repositório**.
- Um filtro de label, autor ou organização a exclui.
- Você a ignorou. Em **Pull requests**, filtre a situação por **Ignorada**.

Com pressa? Cole o link dela no Painel, em **Revisar uma PR específica**. Funciona mesmo fora dos critérios.

### A PR aparece, mas não é revisada

Abra a PR. O topo da página diz o motivo e oferece a ação que resolve. Os casos que mais confundem:

**Esperando os checks do GitHub.** O CI ainda está rodando. O app espera até 60 minutos e depois revisa mesmo assim. **Revisar sem esperar** começa na hora.

![PR esperando o check testes-e2e terminar](imagens/esperando-checks.png)

**Commits novos, mas o código não mudou.** Foi rebase, merge da base, commit vazio ou revert. A sua última revisão continua valendo.

![PR com commits novos, mas sem mudança no código](imagens/sem-mudanca.png)

**Na fila, e parada.** Veja em **Fila** o que a segura: app pausado, fora do horário, limite por hora ou falta de agente. **Revisar agora** não espera pelos três primeiros.

**Já revisada.** Você ou o app já revisaram este commit. Para outra análise, use **Revisão completa**, no menu **...**.

### A revisão falhou

![PR com a última tentativa em falha por falta de cota no Codex](imagens/revisao-falhou.png)

O erro aparece na página da PR. O app tenta de novo depois de 5 minutos e depois de 10. Na terceira falha no mesmo commit, ele para e espera um commit novo ou o seu pedido.

| Mensagem | O que fazer |
| --- | --- |
| "sem cota" | Espere, ou [use outro agente](#agente-em-pausa-ou-sem-cota) |
| "não está autenticado" | [Faça login no agente](#agente-sem-login-ou-não-encontrado) |
| "o modelo ... não existe ou não está disponível" | Troque o modelo em **Agentes › Editar** |
| "demorou mais de 15 minutos" | Tente um modelo mais rápido. No Ollama, um modelo menor. |
| "devolveu uma resposta fora do formato" | Tente de novo. Se repetir, troque de modelo: os muito pequenos erram mais. |

Resolvido o motivo, clique em **Tentar de novo** ou **Revisar agora**.

### A PR mudou depois desta rodada

![Revisão que não pode mais ser publicada porque a PR recebeu commits](imagens/pr-mudou.png)

O autor enviou commits enquanto a revisão esperava por você. O app não publica comentários sobre um código que já mudou. Com o serviço ativo, ele [atualiza a revisão sozinho](uso-diario.md#a-revisão-se-atualiza-enquanto-espera), e a nova substitui a antiga. A tela mostra se a atualização está em andamento, na fila ou por que não começou. Para não esperar, clique em **Atualizar agora**.

### O app só comenta, nunca aprova

Um destes motivos se aplica, e as notas abaixo do resumo da revisão ajudam a descobrir qual:

- Há um check falhando ou cancelado. É o padrão de **Se algum check falhar**. Para um check opcional, use **Checks ignorados**.
- A PR é sua.
- O agente recebeu apenas parte do diff ou devolveu apontamentos inválidos. A rodada registra a limitação.
- **O que o app pode decidir** não permite aprovar, nas regras gerais ou nas do repositório.
- Você pediu mudanças à mão no GitHub. O app não aprova por cima disso em uma revisão incremental.

Você pode editar a decisão. As regras da conta, do repositório e dos checks continuam valendo ao publicar.

### O envio ficou sem confirmação

Confira a PR no GitHub. Use **Conferir envio** na mesma rodada para procurar o comprovante, mesmo que a PR já tenha commits novos. Enquanto o resultado for incerto, o app evita repetir o envio. Se nada for encontrado, a rodada mostra **Descartar**. Se a revisão já chegou, ele tenta só as respostas e resoluções que faltam, desde que a conversa continue igual.

Se o app informar que faltam os dados da conta de origem de uma rodada antiga, faça uma nova revisão. Se a conta mudou, reconecte a conta usada na análise ou revise novamente com a conta atual.

### Comentários demais, ou errados

Nesta ordem, do mais simples ao mais trabalhoso:

1. Suba a **Confiança mínima** para 75% ou 80%.
2. Baixe o **Máximo por rodada**.
3. Desligue os [focos](agentes-e-prompts.md#focos-o-que-a-ia-procura) que não interessam. **Legibilidade** e **Código limpo** costumam render mais opiniões.
4. Escreva em um [`.lupa.md`](configuracao.md#instruções-do-seu-time) o que o time não quer ver.
5. Use um modelo mais capaz.
6. Ligue a [segunda opinião](agentes-e-prompts.md#segunda-opinião), se o problema forem os bloqueantes.

---

## O aplicativo

### O sistema bloqueia a instalação

O app ainda não tem assinatura digital, por isso o aviso.

- **Windows (SmartScreen):** clique em **Mais informações** e **Executar assim mesmo**.
- **macOS (diz que o app está danificado ou não pode ser verificado):** rode `xattr -dr com.apple.quarantine "/Applications/Lupa PR.app"` no Terminal.

Baixe sempre da [página oficial de versões](https://github.com/Boteco-do-Prompt/lupa-pr/releases/latest).

### Fechei a janela e o app sumiu

Ele continua na bandeja, perto do relógio. No Windows, o ícone pode estar atrás da setinha. Abrir o Lupa PR de novo pelo menu traz a janela de volta.

No Linux, alguns ambientes não têm bandeja, como o GNOME sem a extensão AppIndicator. Neles, fechar a janela **encerra o app**, e nada é revisado. Instale a extensão ou deixe a janela minimizada.

A lista **Aplicativos em segundo plano**, nas configurações rápidas do GNOME, mostra só apps Flatpak. O Lupa PR não aparece nela: procure o ícone na bandeja.

### A atualização não instala

- **Linux:** o app pede a sua senha de administrador. Se você cancelou, clique em **Atualizar** de novo.
- **macOS:** o app precisa estar em **Aplicativos**, e não aberto direto do `.dmg`.
- **"Versão X disponível" em vez de "Atualizar":** esta instalação não se atualiza sozinha. Baixe o instalador e instale por cima. Os dados continuam.

O erro completo fica em **Preferências › Atualizações** e no **Registro de atividade**.

### Não foi possível abrir o Lupa PR

O app não conseguiu ler ou gravar na pasta de dados, e a janela de erro mostra qual é ela. Confira se há espaço em disco e se você pode gravar nela. Se o banco de dados estiver corrompido, feche o app, mova os arquivos que começam com `lupa.db` para outra pasta e abra de novo: ele cria um banco novo, sem o histórico e as configurações.

### Quero recomeçar do zero

Em **Dados locais**, da opção mais leve à mais drástica:

1. **Limpar cache:** resolve a detecção de agentes e não perde nada.
2. **Montar do zero:** relê as PRs do GitHub e mantém o histórico.
3. **Restaurar padrão:** volta as configurações ao original.
4. **Apagar tudo:** deixa o app como recém-instalado, e pausado. Clique em **Retomar** quando quiser.

Nenhuma delas apaga nada no GitHub.

---

## Ainda não resolveu?

[Abra uma issue](https://github.com/Boteco-do-Prompt/lupa-pr/issues/new) com:

- o seu sistema e a versão do app, que está em **Preferências › Atualizações**;
- a mensagem de erro do **Registro de atividade**;
- o texto de **Agentes › ... › Diagnóstico › Copiar diagnóstico**, se for um problema com agente.

O diagnóstico não inclui tokens, chaves nem e-mails, mas mostra caminhos de pastas, que podem conter o seu nome de usuário. As issues são públicas: tire também nomes de repositórios privados antes de enviar.
