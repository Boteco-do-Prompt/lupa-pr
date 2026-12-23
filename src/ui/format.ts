import type { AgentSource, AgentStatus, Decision, DecisionMode, DiscoverySource, Priority, PublishMode, PullResult, PullSituation, ReplyVerdict, RoundScope, RoundStatus, Severity } from '../service/types.ts';
import type { PickerOption } from './Picker.tsx';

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

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB'];

export function bytes(n: number | null) {
  if (n === null) return '—';
  const unit = Math.min(BYTE_UNITS.length - 1, n > 0 ? Math.floor(Math.log2(n) / 10) : 0);
  const value = n / 1024 ** unit;
  return value.toLocaleString('pt-BR', { maximumFractionDigits: unit && value < 100 ? 1 : 0 }) + ' ' + BYTE_UNITS[unit];
}

export const count = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;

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

export const situationText: Record<PullSituation, string> = {
  pending: 'Pendente de você',
  failed: 'Falhou',
  running: 'Em revisão',
  queued: 'Na fila',
  'waiting-checks': 'Esperando checks',
  eligible: 'Aguardando revisão',
  unknown: 'Não avaliada',
  simulated: 'Simulada',
  reviewed: 'Revisada',
  analyzed: 'Analisada',
  'no-changes': 'Sem mudança nova',
  cancelled: 'Cancelada',
  disabled: 'Automação desligada',
  draft: 'Rascunho',
  own: 'PR sua',
  filtered: 'Filtrada',
  'not-matched': 'Fora dos critérios',
  'out-of-scope': 'Repositório desligado',
  ignored: 'Ignorada',
  closed: 'Encerrada',
};

const situationGroups: [string, PullSituation[]][] = [
  ['Precisa de você', ['pending', 'failed']],
  ['Em andamento', ['running', 'queued', 'waiting-checks', 'eligible', 'unknown']],
  ['Em dia', ['simulated', 'reviewed', 'analyzed', 'no-changes']],
  ['Sem revisão automática', ['cancelled', 'disabled', 'draft', 'own', 'filtered', 'not-matched', 'out-of-scope']],
  ['Ocultas da lista', ['ignored', 'closed']],
];

export const situationOptions: PickerOption[] = situationGroups.flatMap(([group, values]) => values.map((value) => ({ value, label: situationText[value], group })));

export const resultText: Record<PullResult, string> = {
  APPROVE: 'Aprovar',
  REQUEST_CHANGES: 'Pedir mudanças',
  COMMENT: 'Comentar',
  failed: 'Falhou',
  cancelled: 'Cancelada',
  discarded: 'Descartada',
  none: 'Nunca revisada',
};

export const severityText: Record<Severity, string> = {
  blocker: 'Bloqueante',
  major: 'Importante',
  minor: 'Menor',
  nit: 'Detalhe',
};

export const verdictText: Record<ReplyVerdict, string> = {
  accepted: 'Motivo aceito',
  fixed: 'Corrigido',
  insisted: 'Ainda vale',
  waiting: 'Sem resposta',
};

export const decisionModeText: Record<DecisionMode, string> = {
  auto: 'Aprovar, pedir mudanças ou comentar',
  'never-approve': 'Pedir mudanças ou comentar, nunca aprovar',
  'comment-only': 'Só comentar',
};

export const publishModeText: Record<PublishMode, string> = {
  simulate: 'Só simular',
  review: 'Esperar minha aprovação',
  auto: 'Publicar direto',
};

export const publishChoices: { value: PublishMode; label: string; description: string }[] = [
  { value: 'simulate', label: publishModeText.simulate, description: 'Nada vai para o GitHub. Bom para avaliar os resultados.' },
  { value: 'review', label: publishModeText.review, description: 'Fica em “Pendentes de você” para conferir, ajustar e publicar.' },
  { value: 'auto', label: publishModeText.auto, description: 'Vai para o GitHub em seu nome assim que termina.' },
];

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

export const decimal = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

export const percent = (part: number, total: number) => (total ? Math.round((part / total) * 100) + '%' : '—');

const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
export const tokens = (n: number) => `${compact.format(n)} tokens`;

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
  const lines = `+${(additions ?? 0).toLocaleString('pt-BR')} −${(deletions ?? 0).toLocaleString('pt-BR')}`;
  return files ? `${lines} · ${count(files, 'arquivo', 'arquivos')}` : lines;
}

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

export const scopeText: Record<RoundScope, string> = { full: 'Completa', incremental: 'Incremental', replies: 'Só as respostas' };

export const triggerText: Record<'auto' | 'manual', string> = { auto: 'Automática', manual: 'Manual' };

export const agentStatusText: Record<AgentStatus, string> = {
  available: 'Disponível',
  checking: 'Verificando…',
  missing: 'Não encontrado',
  'not-running': 'Parado',
  'no-models': 'Sem modelo',
  'model-missing': 'Modelo ausente',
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
  APPROVE: 'Aprovou',
  CHANGES_REQUESTED: 'Pediu mudanças',
  REQUEST_CHANGES: 'Pediu mudanças',
  COMMENTED: 'Comentou',
  COMMENT: 'Comentou',
  DISMISSED: 'Descartada',
};
