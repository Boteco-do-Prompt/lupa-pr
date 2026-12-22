import clsx from 'clsx';
import { ArrowDown, ArrowUp, CheckCircle2, CircleAlert, CircleX, Clock, Loader2, MessageSquare, type LucideIcon } from 'lucide-react';
import type { AgentStatus, AppState, Decision, DiscoverySource, Priority, PullSituation, RoundStatus, ServiceState, Severity } from '../service/types.ts';
import { Badge, type Tone } from './components.tsx';
import { Mascot, serviceMood } from './Mascot.tsx';
import { agentStatusText, decisionText, priorityText, roundStatusText, severityText, situationText, sourceText } from './format.ts';

const serviceBadge: Record<ServiceState, { tone: Tone; label: string }> = {
  idle: { tone: 'ok', label: 'Ativo' },
  checking: { tone: 'brand', label: 'Verificando' },
  reviewing: { tone: 'brand', label: 'Revisando' },
  paused: { tone: 'warn', label: 'Pausado' },
  error: { tone: 'bad', label: 'Com problema' },
  disconnected: { tone: 'warn', label: 'Desconectado' },
  'off-hours': { tone: 'neutral', label: 'Fora do horário' },
};

export function ServiceBadge({ state }: { state: AppState }) {
  const current = state.status.state;
  const busy = current === 'reviewing' || current === 'checking';
  return (
    <Badge tone={serviceBadge[current].tone}>
      <Mascot mood={serviceMood[current]} className={clsx('-my-1 size-5', busy && 'animate-pulse')} />
      {serviceBadge[current].label}
    </Badge>
  );
}

const situationStyle: Record<PullSituation, { tone: Tone; icon?: LucideIcon }> = {
  pending: { tone: 'brand', icon: Clock },
  failed: { tone: 'bad', icon: CircleAlert },
  running: { tone: 'brand', icon: Loader2 },
  queued: { tone: 'brand' },
  'waiting-checks': { tone: 'warn', icon: Clock },
  eligible: { tone: 'neutral' },
  unknown: { tone: 'neutral' },
  simulated: { tone: 'neutral' },
  reviewed: { tone: 'ok', icon: CheckCircle2 },
  analyzed: { tone: 'ok' },
  'no-changes': { tone: 'ok' },
  cancelled: { tone: 'neutral' },
  disabled: { tone: 'neutral' },
  draft: { tone: 'neutral' },
  own: { tone: 'neutral' },
  filtered: { tone: 'neutral' },
  'not-matched': { tone: 'neutral' },
  'out-of-scope': { tone: 'neutral' },
  ignored: { tone: 'neutral' },
  closed: { tone: 'neutral' },
};

export function SituationBadge({ situation }: { situation: PullSituation }) {
  const { tone, icon: Icon } = situationStyle[situation];
  return (
    <Badge tone={tone}>
      {Icon && <Icon className={clsx('size-3.5', situation === 'running' && 'animate-spin')} />}
      {situationText[situation]}
    </Badge>
  );
}

const roundTone: Record<RoundStatus, Tone> = { running: 'brand', pending: 'brand', simulated: 'neutral', published: 'ok', failed: 'bad', discarded: 'neutral', cancelled: 'neutral' };

export function RoundStatusBadge({ status }: { status: RoundStatus }) {
  return (
    <Badge tone={roundTone[status]}>
      {status === 'running' && <Loader2 className="size-3.5 animate-spin" />}
      {roundStatusText[status]}
    </Badge>
  );
}

const decisionTone: Record<Decision, Tone> = { APPROVE: 'ok', REQUEST_CHANGES: 'bad', COMMENT: 'neutral' };

export function DecisionBadge({ decision }: { decision: Decision | null }) {
  if (!decision) return <span className="text-muted">—</span>;
  const Icon = decision === 'APPROVE' ? CheckCircle2 : decision === 'REQUEST_CHANGES' ? CircleX : MessageSquare;
  return (
    <Badge tone={decisionTone[decision]}>
      <Icon className="size-3.5" />
      {decisionText[decision]}
    </Badge>
  );
}

const severityTone: Record<Severity, Tone> = { blocker: 'bad', major: 'warn', minor: 'neutral', nit: 'neutral' };

export function SeverityBadge({ severity }: { severity: Severity }) {
  return <Badge tone={severityTone[severity]}>{severityText[severity]}</Badge>;
}

export function PriorityMark({ priority }: { priority: Priority }) {
  if (priority === 0) return null;
  const Icon = priority > 0 ? ArrowUp : ArrowDown;
  return (
    <span className={clsx('inline-flex shrink-0 items-center gap-0.5 text-xs font-medium', priority > 0 ? 'text-brand' : 'text-muted')}>
      <Icon className="size-3.5" />
      {priorityText(priority)}
    </span>
  );
}

export const sourceList = (sources: DiscoverySource[]) => (sources.length ? sources.map((s) => sourceText[s]).join(', ') : 'Nenhum critério encontra esta PR hoje');

const agentTone: Record<AgentStatus, Tone> = {
  available: 'ok',
  checking: 'neutral',
  missing: 'neutral',
  'not-running': 'warn',
  'no-models': 'warn',
  'model-missing': 'warn',
  unauthenticated: 'warn',
  error: 'bad',
  cooldown: 'warn',
  disabled: 'neutral',
};

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  return (
    <Badge tone={agentTone[status]}>
      {status === 'checking' && <Loader2 className="size-3.5 animate-spin" />}
      {status === 'available' && <CheckCircle2 className="size-3.5" />}
      {status === 'error' && <CircleX className="size-3.5" />}
      {agentStatusText[status]}
    </Badge>
  );
}
