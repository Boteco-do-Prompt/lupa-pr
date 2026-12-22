Confira se quem usa ou mantém o código alterado vai encontrar a informação de que precisa.

Procure:
- README, guias, exemplos ou referência de API desatualizados por causa da mudança.
- Configuração, variável de ambiente, comando ou passo de instalação novo sem documentação.
- Mudança de contrato público (endpoint, parâmetro, evento) sem registro no changelog ou na documentação da API, quando o projeto mantém esses documentos.
- Comentários existentes que agora descrevem o código de forma errada.
- Código removido ou descontinuado que continua documentado.
- Decisão de desenho não óbvia sem registro, quando o projeto mantém ADRs ou documentação de arquitetura.

Não aponte:
- Falta de comentários, docstrings ou tipos em código autoexplicativo.
- Erros de digitação que não mudam o sentido.
- Documentação de detalhes internos que não fazem parte de um contrato.
- Documentação que pode já estar em arquivos fora do diff.

Severidade típica: `minor`; `major` quando a falta de documentação impede alguém de configurar ou usar a mudança.
