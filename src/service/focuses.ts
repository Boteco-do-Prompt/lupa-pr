import { LANGUAGE_FOCUS } from './languages.ts';

export type BuiltinFocus = { slug: string; name: string; description: string; enabled: boolean };

export const builtinFocuses: BuiltinFocus[] = [
  { slug: 'security', name: 'Segurança', description: 'Injeção, autenticação, autorização, segredos e exposição de dados.', enabled: true },
  { slug: 'bugs', name: 'Bugs e lógica', description: 'Erros de lógica, nulos, casos de borda e uso incorreto de APIs.', enabled: true },
  { slug: 'regression', name: 'Regressões e compatibilidade', description: 'Mudanças de comportamento não intencionais e quebras de contrato.', enabled: true },
  { slug: 'error-handling', name: 'Tratamento de erros', description: 'Erros engolidos, falhas externas, recursos não liberados e operações parciais.', enabled: true },
  { slug: 'data', name: 'Dados e persistência', description: 'Migrações, transações, consultas, índices e cache.', enabled: true },
  { slug: 'concurrency', name: 'Concorrência', description: 'Condições de corrida, estado compartilhado e idempotência.', enabled: true },
  { slug: 'tests', name: 'Testes', description: 'Comportamento sem teste, testes frágeis ou que não verificam nada.', enabled: true },
  { slug: 'performance', name: 'Desempenho', description: 'N+1, algoritmos custosos, trabalho no caminho crítico e vazamentos.', enabled: true },
  { slug: 'readability', name: 'Legibilidade', description: 'Nomes, tamanho de funções, condições complexas e convenções.', enabled: true },
  { slug: 'clean-code', name: 'Código limpo', description: 'Duplicação, código morto, abstrações e tipos frouxos.', enabled: true },
  { slug: 'architecture', name: 'Arquitetura limpa', description: 'Responsabilidades, direção de dependências, acoplamento e padrões do projeto.', enabled: true },
  { slug: 'observability', name: 'Observabilidade', description: 'Logs, métricas e rastreamento dos fluxos novos.', enabled: false },
  { slug: 'accessibility', name: 'Acessibilidade e UX', description: 'Rótulos, teclado, contraste e estados de interface.', enabled: false },
  { slug: 'dependencies', name: 'Dependências e build', description: 'Pacotes novos, versões, licenças, CI e configuração.', enabled: false },
  { slug: 'documentation', name: 'Documentação', description: 'README, changelog e documentação desatualizados.', enabled: false },
  { slug: LANGUAGE_FOCUS, name: 'Linguagem e padrões do projeto', description: 'Recursos da linguagem na versão usada e o jeito que o projeto já resolve o mesmo problema.', enabled: true },
];

export const LEGACY_FOCUS_SLUGS = ['security', 'bugs', 'tests', 'performance', 'readability'];

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

export function builtinFocusSql() {
  const focuses = builtinFocuses
    .map((f, i) => `(${quote(f.slug)}, ${quote(f.name)}, ${quote(f.description)}, 1, ${f.enabled ? 1 : 0}, ${i + 1}, ${NOW}, ${NOW})`)
    .join(',\n    ');
  const prompts = builtinFocuses
    .map(
      (f) =>
        `(${quote('focus:' + f.slug)}, ${quote(f.name)}, 'focus', ${quote(f.description)}, null, (select id from focuses where slug = ${quote(f.slug)}), 1, ${NOW}, ${NOW})`,
    )
    .join(',\n    ');
  const legacy = LEGACY_FOCUS_SLUGS.map(
    (slug) =>
      `update focuses set enabled = (select case json_extract(value, '$.${slug}') when 1 then 1 else 0 end from settings where key = 'focus')
       where slug = ${quote(slug)} and exists (select 1 from settings where key = 'focus' and json_extract(value, '$.${slug}') is not null);`,
  ).join('\n  ');
  return `
  insert or ignore into focuses(slug, name, description, builtin, enabled, position, created_at, updated_at) values
    ${focuses};
  insert or ignore into prompts(builtin, name, kind, description, body, focus_id, enabled, created_at, updated_at) values
    ${prompts};
  ${legacy}
  insert or ignore into settings(key, value)
    select 'allowNits', case json_extract(value, '$.nits') when 1 then 'true' else 'false' end from settings where key = 'focus' and json_extract(value, '$.nits') is not null;
  delete from settings where key = 'focus';`;
}

export function addBuiltinFocusSql(slug: string) {
  const focus = builtinFocuses.find((f) => f.slug === slug);
  if (!focus) throw new Error('Foco original desconhecido: ' + slug);
  const own = `from focuses where slug = ${quote(slug)} and builtin = 1`;
  return `
  insert or ignore into focuses(slug, name, description, builtin, enabled, position, created_at, updated_at)
    select ${quote(slug)}, ${quote(focus.name)}, ${quote(focus.description)}, 1, ${focus.enabled ? 1 : 0}, coalesce(max(position), 0) + 1, ${NOW}, ${NOW} from focuses;
  insert or ignore into prompts(builtin, name, kind, description, body, focus_id, enabled, created_at, updated_at)
    select ${quote('focus:' + slug)}, ${quote(focus.name)}, 'focus', ${quote(focus.description)}, null, id, 1, ${NOW}, ${NOW} ${own};
  insert or ignore into prompts(builtin, name, kind, description, body, focus_id, enabled, created_at, updated_at)
    select ${quote('focus:' + slug)}, ${quote(`${focus.name} (original)`)}, 'focus', ${quote(focus.description)}, null, id, 1, ${NOW}, ${NOW} ${own};
  `;
}
