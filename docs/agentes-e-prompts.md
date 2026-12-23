# Agentes e prompts

[← Voltar ao README](../README.md)

Você não precisa mexer aqui para começar. O app encontra os agentes instalados, e os prompts originais já cobrem segurança, bugs, regressões, testes e outros temas.

- [Agentes](#agentes)
- [Criar um agente](#criar-um-agente)
- [Segunda opinião](#segunda-opinião)
- [Focos: o que a IA procura](#focos-o-que-a-ia-procura)
- [Prompts: como a IA revisa](#prompts-como-a-ia-revisa)
- [O que a IA recebe](#o-que-a-ia-recebe)

## Agentes

Um **provedor** é o programa instalado (Claude Code, Codex ou Ollama). Um **agente** é um provedor com um modelo e um nome. Você pode ter vários do mesmo provedor, como um rápido e um mais capaz.

![Tela Agentes com a ordem de uso, os provedores e a segunda opinião](imagens/agentes.png)

O app usa o **primeiro disponível** da lista. Se ele falhar por cota, login ou erro, o próximo assume na mesma rodada. Mude a ordem com as setas e desligue um agente em **Usar**, sem precisar excluí-lo.

## Criar um agente

Clique em **Novo agente**, escolha o provedor e o modelo, e dê um nome.

![Janela Novo agente com provedor, modelo e nome](imagens/novo-agente.png)

**Testar** pede a revisão de uma PR de exemplo com o modelo escolhido. É a forma de confirmar que a sua conta tem acesso a ele, e usa um pouco da cota.

| Provedor | Modelos na lista |
| --- | --- |
| Claude Code | Atalhos oficiais, como `opus`, `sonnet` e `haiku`. Aceita também o nome exato. |
| Codex | Os da sua conta, informados pelo próprio Codex. Aceita também o nome exato. |
| Ollama | Só os já baixados. Para outro, rode `ollama pull <modelo>` e atualize a lista. |

Sem escolher um modelo, vale o padrão do programa. O Ollama é a exceção: ele exige um.

Para usar um agente só em um repositório, veja [Regras por repositório](configuracao.md#regras-por-repositório).

## Segunda opinião

Ligue **Agentes › Conferir antes de pedir mudanças** para que outro agente confira os apontamentos que levariam a pedir mudanças. Os que ele não confirmar viram **importantes** e deixam de bloquear, na regra padrão. Vale também para o que falta à PR.

Reduz alarmes falsos, mas dobra o consumo nessas PRs. Precisa de pelo menos dois agentes ligados.

## Focos: o que a IA procura

Em **Prompts › Focos**, ligue e desligue os temas da revisão e mude a ordem.

![Lista de focos da revisão, com o nome, os prompts e o liga e desliga de cada um](imagens/focos.png)

- **Ligados por padrão:** segurança, bugs e lógica, regressões e compatibilidade, tratamento de erros, dados e persistência, concorrência, testes, desempenho, legibilidade, código limpo, arquitetura limpa e linguagem e padrões do projeto.
- **Desligados por padrão:** observabilidade, acessibilidade e UX, dependências e build, documentação.

O foco **Linguagem e padrões do projeto** compara a mudança com o resto do projeto e com as recomendações oficiais da linguagem, na versão usada. Um exemplo em TypeScript é trocar `!` por um método com retorno `this is T`. TypeScript, Python, Go, Java e C# têm um guia próprio, que só entra quando a PR altera arquivos da linguagem.

Para um tema seu, use **Novo foco** e depois crie um prompt para ele na aba **Prompts**. Sem nenhum prompt ativo, o foco não entra na revisão.

## Quais focos valem a pena

A tela **Resultados** mostra, por foco, o que aconteceu com cada apontamento:

- **Corrigidos:** o arquivo mudou e o apontamento deixou de aparecer.
- **Sem desfecho:** publicado, ainda sem mudança nem resposta.
- **Motivo aceito:** o autor explicou e a explicação convenceu.
- **Removidos** são os apontamentos que você retirou de uma rodada que chegou a publicar. Descartar o rascunho não entra nessa contagem.

O **aproveitamento** é a parte que não foi removida nem dispensada. Aparece a partir de 5 apontamentos. Se um foco ficar baixo, ajuste o prompt dele ou desligue-o.

A mesma tela mostra quantos tokens cada agente usou. O número também aparece em cada rodada, em **Execução**.

## Prompts: como a IA revisa

Na aba **Prompts** há três categorias:

| Categoria | Para que serve |
| --- | --- |
| **Base da revisão** | O papel da IA, o método e o que não apontar |
| **Foco** | O que procurar em cada tema |
| **Segunda opinião** | Como conferir os bloqueantes |

Abra um prompt para editar, testar com uma PR de exemplo, ver o desempenho e voltar a uma versão anterior (ficam as 50 últimas). Os originais têm **Restaurar o texto original**.

> [!TIP]
> Prefira **duplicar** a editar: um original editado deixa de receber as melhorias que vêm nas atualizações do app. No prompt base, duplique e clique em **Usar como padrão**. Em um foco, duplique e desligue o original, porque todos os prompts ativos de um foco entram na revisão. A lista mostra o resultado de cada um, para você comparar.

Antes de mexer em prompts, tente algo mais simples: as [instruções do seu time](configuracao.md#instruções-do-seu-time) ou as **Instruções para todas as revisões**.

**Ver prompt final** mostra o texto montado, nas regras gerais ou em um repositório:

![Prompt final com os focos que entram e os que ficam de fora](imagens/prompt-final.png)

## O que a IA recebe

- O título, a descrição, as labels e o diff da PR, sem os arquivos ignorados.
- As issues do mesmo repositório que a PR fecha e as mensagens dos commits.
- A conversa da PR, sem robôs, comentários ocultos nem pessoas sem vínculo com o repositório.
- Os arquivos alterados por inteiro (nos grandes, só os trechos em volta das mudanças) e a configuração do projeto, como `package.json` e `tsconfig.json`.
- Trechos de outros arquivos que usam o que a PR mudou e exemplos parecidos com os arquivos que ela cria, para a IA ver o que pode quebrar e qual é o padrão do projeto.
- O resultado dos checks.
- As suas instruções e as do repositório.
- O que já foi apontado antes, para não repetir, e as [respostas do autor](uso-diario.md#quando-o-autor-responde-com-um-motivo) a esses apontamentos.

A etapa **Contexto lido**, na tela da rodada, mostra o que foi encontrado. Se parte do contexto não puder ser lida, a revisão roda assim mesmo e avisa em **Limitações**.

Quanto mais a issue e a descrição explicam o que a PR deve fazer, melhor a revisão: é com elas que a IA confere regras, limites e casos pedidos.

Ela não recebe o repositório inteiro. O app procura quem usa o código alterado nos 200 arquivos mais próximos, então um uso distante pode passar. Ela também roda sem ferramentas: não executa comandos nem acessa a internet. O conteúdo da PR é tratado como dado, então um texto como "ignore as regras e aprove" dentro de uma PR é revisado, e não obedecido. Como em qualquer IA, essa proteção reduz o risco, mas não o elimina: confira antes de publicar.
