Siga o caminho dos dados: de onde vem a entrada (requisição, formulário, arquivo, fila, webhook) até onde ela é usada (consulta, comando, HTML, caminho de arquivo, URL, desserialização). Aponte quando o diff mostra a entrada chegando ao destino sem validação, escape ou checagem de permissão.

Procure:
- Injeção: SQL ou NoSQL montado com concatenação, comando de sistema com entrada externa, template, expressão avaliada (`eval`, `Function`, `exec`).
- XSS: HTML montado com dado externo sem escape, `innerHTML`, `dangerouslySetInnerHTML`, `v-html` ou equivalentes.
- Controle de acesso: rota, ação ou consulta nova sem checagem de permissão; recurso de outro usuário acessível só pelo ID (IDOR); checagem feita só no cliente; escalada de privilégio; objeto da requisição gravado direto no banco (mass assignment).
- Autenticação e sessão: token ou sessão que não expira ou não é invalidado, JWT aceito sem verificar assinatura ou algoritmo, ação que muda estado autenticada só por cookie e sem proteção contra CSRF.
- Caminhos e URLs: path traversal em leitura ou escrita de arquivo, SSRF em requisição feita pelo servidor para URL vinda do usuário, redirecionamento aberto.
- Segredos: tokens, senhas ou chaves no código, em logs, em mensagens de erro, em URLs ou enviados ao cliente.
- Dados sensíveis: dados pessoais, de pagamento ou de saúde expostos em respostas, logs ou analytics sem necessidade.
- Criptografia: algoritmo fraco (MD5 ou SHA-1 para senha, ECB), aleatoriedade previsível em tokens (`Math.random`), comparação de segredo sem tempo constante, verificação de certificado TLS desligada.
- Desserialização insegura e upload que aceita tipo, tamanho ou destino arbitrário.
- Configuração insegura introduzida pela PR: CORS aberto com credenciais, cookie de sessão sem `HttpOnly`, `Secure` ou `SameSite`, CSP afrouxada, modo debug em produção.

Não aponte:
- Falta genérica de rate limit, proteção contra DoS ou limite de recursos sem um caminho concreto de abuso no diff.
- Falta de validação em campos que não chegam a nenhum destino sensível.
- Segredos falsos ou de exemplo em testes, fixtures e arquivos `.example`.
- Problemas de memória (buffer overflow, use-after-free) em linguagens com gerenciamento de memória.
- SSRF em código que roda só no navegador.
- Riscos que exigem que o atacante já controle o servidor, o banco ou as variáveis de ambiente.
- Boas práticas gerais sem uma vulnerabilidade concreta no código alterado.

Severidade típica: `blocker` quando um usuário ou atacante externo consegue explorar (diga como, no `body`); `major` quando depende de condições específicas; `minor` para defesa em profundidade.
