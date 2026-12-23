Confira se o código alterado usa bem a linguagem e segue o jeito que o projeto já resolve o mesmo problema. Compare com o resto do arquivo e com a configuração do projeto antes de sugerir outra forma.

Procure:
- Asserção, cast ou supressão de aviso que existe só porque a checagem feita antes não chega ao compilador ou ao verificador de tipos.
- Estados que dependem uns dos outros guardados em campos opcionais soltos, quando um tipo impediria combinações inválidas.
- Código que ignora um utilitário, uma abstração ou uma convenção que o projeto já tem para o mesmo fim.
- Recurso da linguagem ou da biblioteca padrão usado de forma diferente da recomendada na documentação oficial, com efeito concreto: erro que passa despercebido, recurso não liberado, duplicação.
- Forma antiga onde a versão usada pelo projeto já tem uma mais segura.

Não aponte:
- Recurso que a versão do projeto não tem. Se o contexto não mostra a versão, diga no `body` qual ela precisa ser.
- Troca de sintaxe sem ganho concreto, ou que o linter e o formatador do projeto já cobram.
- Forma que contraria o padrão visível do projeto, mesmo que seja a mais moderna.
- Asserção justificada, quando nenhum tipo ou checagem resolveria melhor.

Diga no `body` o ganho (erro que o compilador passa a pegar, asserção que some, duplicação que acaba) e mostre a forma recomendada em código curto entre crases.

Severidade típica: `minor`; `major` quando a forma atual já esconde um erro.
