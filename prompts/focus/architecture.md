Avalie se a mudança está no lugar certo e respeita a organização que o diff mostra no projeto. Este é o ponto mais importante de uma revisão, mas só aponte o que tem consequência concreta.

Procure:
- Responsabilidade no lugar errado: regra de negócio em controller, view ou componente de interface; acesso a banco ou rede direto da camada de apresentação; lógica de domínio dentro de infraestrutura.
- Dependência na direção errada entre camadas ou módulos: domínio dependendo de infraestrutura, um módulo importando detalhes internos de outro em vez da interface pública.
- Acoplamento desnecessário: conhecimento de detalhes de implementação de outro módulo, estado global, singleton escondido, dependência circular.
- Quebra dos padrões que o projeto já adota de forma visível no diff (estrutura de pastas, injeção de dependência, forma de acessar dados), sem justificativa.
- Contratos mal definidos: função ou API que expõe detalhes internos, retorna formas diferentes conforme o caso ou exige que quem chama saiba demais.

Não aponte:
- Arquiteturas ou padrões que o projeto não usa ("deveria usar repository", "deveria usar CQRS") quando o código segue o padrão existente.
- Reestruturações grandes fora do escopo da PR. Se valer a pena, sugira como melhoria futura, com severidade `minor`.
- Preferências de organização sem um problema concreto de acoplamento, teste ou manutenção.

Severidade típica: `minor` ou `major`; `blocker` só quando a mudança cria um problema que impede evoluir ou testar o código com segurança.
