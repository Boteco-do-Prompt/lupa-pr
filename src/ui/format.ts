import type { AgentSource, AgentStatus, DataScope, Decision, DecisionMode, DiscoverySource, EligibilityCode, Priority, PublishMode, PullState, RoundStatus, Severity } from '../service/types.ts';

export function time(iso: string | null) {
  if (!iso) return '—';
  const date = new Date(iso);
  const today = new Date().toDateString() === date.toDateString();
  return today
    ? date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function duration(ms: number | null) {
  if (ms === null) return '—';
  if (ms < 1000) return ms + ' ms';
  const s = Math.round(ms / 1000);
  return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s';
}

export function bytes(n: number) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

export const decisionText: Record<Decision, string> = {
  APPROVE: 'Aprovar',
  REQUEST_CHANGES: 'Pedir mudanças',
  COMMENT: 'Comentar',
};

export const roundStatusText: Record<RoundStatus, string> = {
  running: 'Revisando',
  pending: 'Pendente de você',
  simulated: 'Simulada',
  published: 'Publicada',
  failed: 'Falhou',
  discarded: 'Descartada',
  cancelled: 'Cancelada',
};

export const pullStateText: Record<PullState, string> = {
  waiting: 'Aguardando',
  reviewing: 'Revisando',
  pending: 'Pendente de você',
  simulated: 'Simulada',
  approved: 'Aprovada',
  changes: 'Mudanças pedidas',
  commented: 'Comentada',
  failed: 'Falhou',
  discarded: 'Descartada',
  cancelled: 'Cancelada',
  closed: 'Fechada',
};

export const severityText: Record<Severity, string> = {
  blocker: 'Bloqueante',
  major: 'Importante',
  minor: 'Menor',
  nit: 'Detalhe',
};

export const decisionModeText: Record<DecisionMode, string> = {
  auto: 'Automático (aprova ou pede mudanças)',
  'never-approve': 'Nunca aprovar (comenta ou pede mudanças)',
  'comment-only': 'Só comentar',
};

export const publishModeText: Record<PublishMode, string> = {
  simulate: 'Simular (não publica)',
  review: 'Revisar antes de publicar',
  auto: 'Publicar direto',
};

export const options = <K extends string>(record: Record<K, string>) => (Object.keys(record) as K[]).map((value) => ({ value, label: record[value] }));

export const promptKindText: Record<'review' | 'focus' | 'confirm', string> = {
  review: 'Base da revisão',
  focus: 'Foco',
  confirm: 'Segunda opinião',
};

export const checkBucketText: Record<'pass' | 'fail' | 'pending' | 'skip' | 'cancel', string> = {
  pass: 'Passou',
  fail: 'Falhou',
  pending: 'Em andamento',
  skip: 'Pulado',
  cancel: 'Cancelado',
};

export const checkFailureText: Record<'no-approve' | 'request-changes' | 'note', string> = {
  'no-approve': 'Não aprovar (só comentar)',
  'request-changes': 'Pedir mudanças',
  note: 'Só mencionar no texto',
};

export const percent = (part: number, total: number) => (total ? Math.round((part / total) * 100) + '%' : '—');

export function relative(iso: string | null) {
  if (!iso) return '—';
  const diff = Date.parse(iso) - Date.now();
  const abs = Math.abs(diff);
  const format = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
  if (abs < 60_000) return diff >= 0 ? 'em instantes' : 'agora há pouco';
  if (abs < 3_600_000) return format.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return format.format(Math.round(diff / 3_600_000), 'hour');
  return format.format(Math.round(diff / 86_400_000), 'day');
}

export const sha = (value: string | null) => (value ? value.slice(0, 7) : '—');

export function sizeText(additions: number | null, deletions: number | null, files?: number | null) {
  if (additions === null && deletions === null) return '—';
  const lines = `+${additions ?? 0} −${deletions ?? 0}`;
  return files ? `${lines} · ${files} arquivo${files === 1 ? '' : 's'}` : lines;
}

export const eligibilityText: Record<EligibilityCode, string> = {
  eligible: 'Elegível',
  queued: 'Na fila',
  running: 'Em revisão',
  closed: 'Fechada',
  ignored: 'Ignorada',
  disabled: 'Automação desligada',
  'not-matched': 'Fora dos critérios',
  draft: 'Rascunho',
  'out-of-scope': 'Fora do escopo',
  filtered: 'Filtrada',
  own: 'PR sua',
  cancelled: 'Cancelada',
  analyzed: 'Já analisada',
  reviewed: 'Já revisada',
  'no-changes': 'Sem mudança nova',
  failed: 'Falhas seguidas',
  'waiting-checks': 'Esperando checks',
  unknown: 'Não avaliada',
};

export const sourceText: Record<DiscoverySource, string> = {
  direct: 'Pedido a você',
  team: 'Pedido à equipe',
  mentioned: 'Menção',
  assigned: 'Atribuída',
  authored: 'Sua PR',
  reviewed: 'Você revisou',
  commented: 'Você comentou',
  'follow-up': 'Acompanhamento',
  manual: 'Pedido manual',
};

export const priorityText = (p: Priority) => (p > 0 ? 'Alta' : p < 0 ? 'Baixa' : 'Normal');

export const scopeText: Record<'full' | 'incremental', string> = { full: 'Completa', incremental: 'Incremental' };

export const triggerText: Record<'auto' | 'manual', string> = { auto: 'Automática', manual: 'Manual' };

export const agentStatusText: Record<AgentStatus, string> = {
  available: 'Disponível',
  checking: 'Verificando…',
  missing: 'Não encontrado',
  'not-running': 'Parado',
  'no-models': 'Sem modelo',
  unauthenticated: 'Sem login',
  error: 'Com erro',
  cooldown: 'Em pausa',
  disabled: 'Desligado',
};

export const agentSourceText: Record<AgentSource, string> = {
  custom: 'caminho manual',
  path: 'PATH do app',
  shell: 'PATH do seu shell',
  known: 'pasta conhecida',
  service: 'serviço local',
};

export const githubReviewText: Record<string, string> = {
  APPROVED: 'Aprovou',
  CHANGES_REQUESTED: 'Pediu mudanças',
  COMMENTED: 'Comentou',
  DISMISSED: 'Descartada',
};

export const dataScopeText: Record<DataScope, string> = {
  cache: 'Cache e diagnósticos',
  'old-rounds': 'Rodadas antigas',
  history: 'Histórico de revisões',
  logs: 'Registro de atividade',
  queue: 'Fila',
  synced: 'Dados sincronizados do GitHub',
  settings: 'Configurações',
  factory: 'Todos os dados locais',
};
