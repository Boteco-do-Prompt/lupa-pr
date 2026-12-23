Avalie se a mudança está no lugar certo e respeita a organização que o diff e os arquivos do contexto mostram no projeto. A referência é o padrão que o projeto já adota; os princípios de arquitetura limpa valem quando ele não define um. Aponte só o que tem consequência concreta para evoluir, testar ou manter o código.

Procure:
- Responsabilidade no lugar errado: regra de negócio em controller, view ou componente de interface; acesso a banco ou rede direto da camada de apresentação; lógica de domínio dentro da infraestrutura.
- Dependência na direção errada: domínio dependendo de infraestrutura, um módulo importando detalhes internos de outro em vez da interface pública.
- Acoplamento desnecessário: conhecimento de detalhes de implementação de outro módulo, estado global, singleton escondido, dependência circular.
- Quebra, sem justificativa, de padrões que o projeto já adota de forma visível no diff ou no contexto (estrutura de pastas, injeção de dependência, forma de acessar dados).
- Contratos mal definidos: função ou API que expõe detalhes internos, devolve formatos diferentes conforme o caso ou exige que quem chama saiba demais.

Não aponte:
- Padrões que o projeto não usa ("deveria usar repository", "deveria usar CQRS") quando o código segue o padrão existente.
- Reestruturações grandes fora do escopo da PR. Se valer a pena, sugira como melhoria futura, com severidade `minor`.
- Preferências de organização sem um problema concreto de acoplamento, teste ou manutenção.

Severidade típica: `minor` ou `major`; `blocker` só quando a mudança impede evoluir ou testar o código com segurança.
