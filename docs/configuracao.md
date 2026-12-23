# Configurações

[← Voltar ao README](../README.md)

O padrão serve para a maioria das pessoas: o app revisa as PRs em que pediram a sua revisão e espera a sua aprovação para publicar. Mude só o que incomodar.

- [Receitas prontas](#receitas-prontas)
- [Quais PRs entram](#quais-prs-entram)
- [Como são revisadas](#como-são-revisadas)
- [Quando são revisadas](#quando-são-revisadas)
- [Regras por repositório](#regras-por-repositório)
- [Instruções do seu time](#instruções-do-seu-time)
- [Notificações](#notificações)
- [Dados e limpeza](#dados-e-limpeza)

Em **Automação**, as mudanças só valem depois de **Salvar**, na barra que aparece embaixo. Um ponto laranja no menu lembra que há algo não salvo. Nas outras telas, a mudança vale na hora.

## Receitas prontas

| Quero... | Mude |
| --- | --- |
| Avaliar o app antes de confiar | Regras de revisão › **Só simular** |
| Só comentários, sem aprovar nem bloquear | Regras de revisão › O que o app pode decidir › **Só comentar** |
| Que a aprovação seja sempre minha | Regras de revisão › O que o app pode decidir › **Pedir mudanças ou comentar, nunca aprovar** |
| Ser mais rigoroso | Regras de revisão › Pedir mudanças quando houver › **Apontamento importante ou bloqueante** |
| Menos comentários | Suba a **Confiança mínima** e baixe o **Máximo por rodada** |
| Gastar menos cota | Baixe o **Máximo de rodadas por hora** e defina um horário |
| Não revisar PRs do Dependabot | Descoberta de PRs › **Nunca destes autores** › `dependabot[bot]` |
| Receber comentários nas minhas PRs | Descoberta de PRs › **Abertas por você** |

## Quais PRs entram

Fica em **Automação › Descoberta de PRs**.

![Descoberta de PRs com critérios, filtros, resumo e o resultado do teste](imagens/descoberta.png)

**Critérios.** A PR entra se atender a pelo menos um dos que estiverem ligados:

| Critério | Padrão | Observação |
| --- | --- | --- |
| Pediram a revisão diretamente a você | Ligado | |
| Pediram a uma equipe sua | Ligado | Precisa da permissão `read:org`. [Veja como dar](problemas-comuns.md#falta-uma-permissão-no-token). |
| Mencionam você | Desligado | |
| Atribuídas a você | Desligado | |
| Abertas por você | Desligado | O app só comenta. O GitHub não deixa ninguém aprovar a própria PR. |
| Que você já revisou ou comentou | Desligado | Pode trazer muitas PRs antigas |
| Acompanhar por 14 dias | Ligado | Revisa os commits novos depois que você pede mudanças ou comenta. Revisões que esperam sua aprovação são atualizadas mesmo com esta opção desligada |

**Filtros.** Valem para todos os critérios: organização ou repositório, labels, autores, rascunhos (ficam de fora por padrão) e PRs paradas há muitos dias.

**Testar agora.** Faz as buscas com o que está na tela, sem salvar, e mostra quais PRs entrariam, quais ficariam de fora e por quê. Use antes de salvar e sempre que uma PR não aparecer.

## Como são revisadas

Fica em **Automação › Regras de revisão**.

![Regras de revisão: publicação, análise, apontamentos e checks](imagens/regras.png)

### Quando uma revisão termina

| Opção | O que acontece |
| --- | --- |
| **Só simular** | Nada vai para o GitHub. Se gostar de um resultado, você ainda pode publicá-lo. |
| **Esperar minha aprovação** (padrão) | Fica em **Pendentes de você** |
| **Publicar direto** | Publica em seu nome depois de conferir o commit, a conta e as regras vigentes |

Com **Publicar direto**, se o GitHub falhar ou os checks ainda estiverem rodando, o app tenta de novo sozinho. Enquanto isso, a rodada fica em **Pendentes de você**, e você pode publicar na hora. Depois de várias falhas, de 24 horas de espera ou se um check falhar, ela passa a esperar o seu clique.

> [!CAUTION]
> **Publicar direto** pode aprovar PRs ou pedir mudanças na sua conta sem você ver, e também responder e resolver conversas. Use **Só simular** por alguns dias antes e considere limitar **O que o app pode decidir**.

### Como a decisão é tomada

1. A PR descumpre uma regra da issue ou deixa de validar algo? Pede mudanças e diz o que falta, seja qual for a severidade.
2. Há um apontamento **bloqueante**? Pede mudanças. Com a regra mais rigorosa, um **importante** também conta.
3. O agente recebeu só parte do diff ou devolveu algum apontamento inválido? Sem bloqueios válidos, o app só comenta.
4. Senão, aprova.
5. Um check falhou? Não aprova: só comenta. Dá para trocar por pedir mudanças ou só mencionar.
6. Por fim, vale o limite de **O que o app pode decidir**.

Quem decide é o app, por essas regras. A IA só aponta os problemas.

### Análise e apontamentos

| Opção | Padrão | Para que serve |
| --- | --- | --- |
| Revisar só o que mudou | Ligado | Da segunda rodada em diante, analisa só os arquivos alterados |
| Avaliar respostas sem esperar um commit | Ligado | Quando alguém responde a um apontamento, avalia só a resposta, depois de 10 minutos sem mensagens novas |
| Instruções para todas as revisões | Vazio | Pedidos seus para a IA, em qualquer repositório |
| Arquivos que não entram | Lockfiles, `dist`, `.min.js`, snapshots | Um padrão por linha, como `**/*.lock` |
| Confiança mínima | 60% | Abaixo disso, o apontamento é descartado |
| Máximo por rodada | 10 | Ficam os mais graves |
| Aceitar detalhes | Desligado | Comentários de estilo |

### Checks da PR

O app lê o resultado do GitHub Actions e de outros CIs, conta para a IA e mostra no texto. Por padrão, espera até 60 minutos pelos que estão rodando. Ao terminar a espera, o app pode analisar o código. Pela regra padrão, só aprova depois de confirmar que os checks relevantes terminaram sem falha. Se a nova leitura alterar o texto que você confirmou, confira a rodada e publique novamente. Tem um check instável ou opcional? Coloque em **Checks ignorados**. Vale usar `*`, como em `deploy-*`.

## Quando são revisadas

Fica em **Automação › Agenda e limites**.

![Agenda e limites com horário das 9h às 18h, de segunda a sexta](imagens/agenda.png)

| Opção | Padrão |
| --- | --- |
| Procurar PRs a cada | 2 minutos |
| Máximo de rodadas por hora | 10 |
| Revisar só em horário definido | Desligado |

Fora do horário, as PRs esperam na fila. **Revisar agora** não espera por nenhum desses limites.

## Regras por repositório

Em **Repositórios**, escolha **Todos os repositórios** e desligue as exceções, ou **Só os que eu ligar**. A lista começa com os repositórios em que o app já viu PRs. **Buscar no GitHub** traz os outros. Filtre por organização para ligar ou desligar todos dela de uma vez.

![Lista de repositórios com um interruptor em cada um](imagens/repositorios.png)

**Regras**, em cada linha, muda o comportamento só ali: publicação, decisão, agente, modelo, prompt, focos, instruções e arquivos ignorados. O que ficar em **Geral** segue a Automação. Se você escolher **Só simular** na configuração geral, nenhum repositório publica automaticamente, mesmo com uma regra própria de envio direto.

![Janela de regras próprias de um repositório](imagens/regras-repositorio.png)

Exemplo: publicar direto no repositório de estudos e manter o resto esperando a sua aprovação.

## Instruções do seu time

O app lê estes arquivos da branch de destino da PR (em geral, a `main`) e pede que a IA os siga:

- `AGENTS.md`
- `CLAUDE.md`
- `.lupa.md`
- `.github/copilot-instructions.md`

De cada arquivo são lidos os primeiros 16 mil caracteres. Deixe as regras que valem para a revisão no começo.

Use o `.lupa.md` para o que só interessa à revisão. Um exemplo:

```markdown
- Valores em dinheiro nunca podem ficar negativos.
- Toda rota nova precisa de um teste de autorização.
- Não comente sobre formatação: o Prettier cuida disso.
```

Escreva regras curtas e verificáveis. São lidos até 8 mil caracteres de cada arquivo. Como a leitura é na branch de destino, uma PR não consegue mudar as regras da própria revisão.

## Notificações

Em **Preferências › Notificações**:

| Opção | Avisa sobre |
| --- | --- |
| Todas as rodadas | Tudo |
| Pendências, mudanças pedidas e falhas (padrão) | O que precisa de você |
| Só falhas | Revisões que falharam |
| Nenhuma | Nada |

## Dados e limpeza

Tudo fica na sua máquina. **Dados locais** mostra quanto o app ocupa, onde está a pasta e o que dá para limpar.

![Dados locais com o espaço em uso, cada tipo de dado e as ações sem volta](imagens/dados-locais.png)

- **Limpar cache** resolve problemas de detecção e não apaga nada importante.
- **Apagar antigas** remove rodadas com mais dias do que você escolher.
- **Montar do zero** relê a lista de PRs do GitHub.
- **Apagar sem volta** reúne o histórico, as configurações e o reset completo.

Cada ação mostra antes o que sai e o que fica. Nenhuma apaga nada no GitHub.
