import type { DiscoveryQuery, DiscoverySettings, DiscoverySource } from './types.ts';

export const FOLLOW_UP_DAYS = 14;

export const sourceLabels: Record<DiscoverySource, string> = {
  direct: 'Pedido direto',
  team: 'Pedido à equipe',
  mentioned: 'Menção',
  assigned: 'Atribuída a você',
  authored: 'Criada por você',
  reviewed: 'Você já revisou',
  commented: 'Você comentou',
  'follow-up': 'Acompanhamento',
  manual: 'Pedido manual',
};

export type SearchHit = { repo: string; number: number; title: string; author: string; labels: string[]; draft: boolean; updatedAt: string | null; url: string };

const lower = (s: string) => s.toLowerCase();
const searchValue = (value: string) => (/^[\w.:/-]+$/.test(value) ? value : `"${value.replaceAll('"', '')}"`);

function scopeQualifiers(d: DiscoverySettings) {
  const scopes = [...d.orgs.map((o) => `org:${o}`), ...d.repos.map((r) => `repo:${r}`)];
  return scopes.length === 1 ? scopes : [];
}

export function baseQualifiers(d: DiscoverySettings, now: Date) {
  const parts = ['is:pr', 'is:open', 'archived:false'];
  if (!d.drafts) parts.push('draft:false');
  if (d.updatedWithinDays > 0) parts.push('updated:>=' + new Date(now.getTime() - d.updatedWithinDays * 86_400_000).toISOString().slice(0, 10));
  for (const label of d.excludeLabels) parts.push('-label:' + searchValue(label));
  parts.push(...scopeQualifiers(d));
  return parts;
}

export function discoveryQueries(d: DiscoverySettings, now: Date): DiscoveryQuery[] {
  const base = baseQualifiers(d, now).join(' ');
  const queries: DiscoveryQuery[] = [];
  const add = (source: DiscoverySource, label: string, qualifier: string) => queries.push({ source, label, query: `${base} ${qualifier}` });
  if (d.direct || d.team) add('direct', 'Pedidos diretos a você', 'user-review-requested:@me');
  if (d.team) add('team', 'Pedidos a você ou às suas equipes', 'review-requested:@me');
  if (d.mentioned) add('mentioned', 'Menções a você', 'mentions:@me');
  if (d.assigned) add('assigned', 'Atribuídas a você', 'assignee:@me');
  if (d.authored) add('authored', 'Criadas por você', 'author:@me');
  if (d.participated) {
    add('reviewed', 'Que você já revisou', 'reviewed-by:@me');
    add('commented', 'Em que você comentou', 'commenter:@me');
  }
  return queries;
}

export function mergeHits(d: DiscoverySettings, results: { source: DiscoverySource; hits: SearchHit[] }[]) {
  const found = new Map<string, { hit: SearchHit; sources: Set<DiscoverySource> }>();
  const directKeys = new Set(results.filter((r) => r.source === 'direct').flatMap((r) => r.hits.map((h) => `${h.repo}#${h.number}`)));
  for (const { source, hits } of results) {
    for (const hit of hits) {
      const key = `${hit.repo}#${hit.number}`;
      if (source === 'direct' && !d.direct) continue;
      if (source === 'team' && directKeys.has(key)) continue;
      const entry = found.get(key) ?? { hit, sources: new Set<DiscoverySource>() };
      entry.sources.add(source);
      found.set(key, entry);
    }
  }
  return found;
}

export function excludedBy(hit: Pick<SearchHit, 'repo' | 'author' | 'labels' | 'draft'>, d: DiscoverySettings): string | null {
  const owner = hit.repo.split('/')[0] ?? '';
  if (d.orgs.length || d.repos.length) {
    const inOrg = d.orgs.some((o) => lower(o) === lower(owner));
    const inRepo = d.repos.some((r) => lower(r) === lower(hit.repo));
    if (!inOrg && !inRepo) return 'Fora das organizações e repositórios escolhidos em Descoberta de PRs.';
  }
  if (hit.draft && !d.drafts) return 'Os critérios de descoberta deixam rascunhos de fora.';
  const labels = hit.labels.map(lower);
  const blocked = d.excludeLabels.find((l) => labels.includes(lower(l)));
  if (blocked) return `Tem a label excluída “${blocked}”.`;
  if (d.labels.length && !d.labels.some((l) => labels.includes(lower(l)))) return `Sem nenhuma das labels exigidas (${d.labels.join(', ')}).`;
  const author = lower(hit.author);
  if (d.excludeAuthors.some((a) => lower(a) === author)) return `Autor ${hit.author} está entre os autores ignorados.`;
  return null;
}

export function authorAllowed(author: string, own: boolean, d: DiscoverySettings) {
  if (own || !d.authors.length) return true;
  return d.authors.some((a) => lower(a) === lower(author));
}

export function discoverySummary(d: DiscoverySettings, scope: 'all' | 'selected'): string[] {
  const lines: string[] = [];
  const requests = [d.direct && 'diretamente', d.team && 'por uma das suas equipes'].filter(Boolean);
  if (requests.length) lines.push(`Procura PRs abertas em que você foi pedido como revisor ${requests.join(' ou ')}.`);
  const others = [
    d.mentioned && 'que mencionam você',
    d.assigned && 'atribuídas a você',
    d.authored && 'criadas por você (a revisão só comenta)',
    d.participated && 'em que você já revisou ou comentou',
  ].filter(Boolean);
  if (others.length) lines.push(`${requests.length ? 'Também procura PRs' : 'Procura PRs abertas'} ${others.join(', ')}.`);
  if (!requests.length && !others.length) lines.push('Nenhum critério de busca está ligado: só pedidos manuais e o acompanhamento entram na fila.');
  if (d.followUp) lines.push(`Acompanha por ${FOLLOW_UP_DAYS} dias as PRs em que você pediu mudanças ou comentou, para revisar os commits novos.`);
  const places = [...d.orgs.map((o) => `organização ${o}`), ...d.repos.map((r) => `repositório ${r}`)];
  if (places.length) lines.push(`Só em: ${places.join(', ')}.`);
  if (d.labels.length) lines.push(`Só PRs com pelo menos uma destas labels: ${d.labels.join(', ')}.`);
  if (d.excludeLabels.length) lines.push(`Deixa de fora PRs com as labels: ${d.excludeLabels.join(', ')}.`);
  if (d.authors.length) lines.push(`Só PRs destes autores: ${d.authors.join(', ')}.`);
  if (d.excludeAuthors.length) lines.push(`Ignora PRs destes autores: ${d.excludeAuthors.join(', ')}.`);
  lines.push(d.drafts ? 'Rascunhos entram.' : 'Rascunhos ficam de fora.');
  if (d.updatedWithinDays > 0) lines.push(d.updatedWithinDays === 1 ? 'Só PRs atualizadas no último dia.' : `Só PRs atualizadas nos últimos ${d.updatedWithinDays} dias.`);
  lines.push(scope === 'all' ? 'Escopo de repositórios: todos, exceto os desligados em Repositórios.' : 'Escopo de repositórios: só os ligados em Repositórios.');
  return lines;
}
