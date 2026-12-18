import type { Decision, DecisionMode, PublishMode, PullState, RoundStatus, Severity } from '../service/types.ts';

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
