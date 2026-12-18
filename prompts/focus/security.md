Siga o caminho dos dados: de onde vem a entrada (requisição, formulário, arquivo, fila, variável de ambiente) até onde ela é usada (consulta, comando, HTML, caminho de arquivo, URL, desserialização). Aponte quando o diff mostra a entrada chegando ao destino sem validação ou escape adequado.

Procure:
- Injeção: SQL ou NoSQL montado com concatenação, comando de sistema com entrada do usuário, template, LDAP, XPath, expressão avaliada (`eval`, `Function`, `exec`).
- XSS: HTML montado com entrada sem escape, `innerHTML`, `dangerouslySetInnerHTML`, `v-html` ou equivalentes com dado externo.
- Caminhos e URLs: path traversal em leitura ou escrita de arquivo, SSRF em requisições do servidor para URL vinda do usuário, redirecionamento para URL externa sem lista de permitidos.
- Autenticação e autorização: rota, ação ou consulta nova sem checagem de permissão; checagem feita só no cliente; acesso a recurso de outro usuário só pelo ID (IDOR); escalada de privilégio; sessão ou token que não expira ou não é invalidado.
- Segredos: tokens, senhas ou chaves no código, em logs, em mensagens de erro, em URLs ou enviados ao cliente.
- Dados sensíveis: dados pessoais, de pagamento ou de saúde expostos em respostas, logs ou analytics sem necessidade.
- Criptografia: algoritmo fraco (MD5 ou SHA-1 para senha, ECB), aleatoriedade previsível para tokens (`Math.random`), comparação de segredo sem tempo constante, verificação de certificado TLS desligada.
- Desserialização insegura e upload que aceita tipo ou destino arbitrário.
- Configuração insegura introduzida pela PR: CORS com qualquer origem e credenciais, cookie de sessão sem `HttpOnly`, `Secure` ou `SameSite`, CSP afrouxada, modo debug em produção.

Não aponte:
- Falta genérica de rate limit, de proteção contra DoS ou de limite de recursos sem um caminho concreto de abuso mostrado no diff.
- Falta de validação em campos que não chegam a nenhum destino sensível.
- Segredos falsos ou de exemplo em testes, fixtures e arquivos `.example`.
- Problemas de memória (buffer overflow, use-after-free) em linguagens com gerenciamento de memória.
- SSRF em código que roda só no navegador.
- Riscos que dependem de o atacante já controlar o servidor, o banco ou as variáveis de ambiente.
- Recomendações gerais de boas práticas sem uma vulnerabilidade concreta no código alterado.

Severidade típica: `blocker` quando explorável por um usuário ou atacante externo (diga como, no `body`); `major` quando depende de condições específicas; `minor` para reforço de defesa em profundidade.
