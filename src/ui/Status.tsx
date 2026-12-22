import clsx from 'clsx';
import { ArrowDown, ArrowUp, CheckCircle2, CircleAlert, CircleX, Clock, Loader2, MessageSquare } from 'lucide-react';
import type { AgentStatus, AppState, Decision, DiscoverySource, Eligibility, EligibilityCode, Priority, PullState, RoundStatus, ServiceState, Severity } from '../service/types.ts';
import { Badge, type Tone } from './components.tsx';
import { Mascot, serviceMood } from './Mascot.tsx';
import { agentStatusText, decisionText, eligibilityText, priorityText, pullStateText, roundStatusText, severityText, sourceText } from './format.ts';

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

const pullTone: Record<PullState, Tone> = {
  waiting: 'neutral',
  reviewing: 'brand',
  pending: 'brand',
  simulated: 'neutral',
  approved: 'ok',
  changes: 'bad',
  commented: 'neutral',
  failed: 'warn',
  discarded: 'neutral',
  cancelled: 'neutral',
  closed: 'neutral',
};

export function PullStateBadge({ state }: { state: PullState }) {
  const icon =
    state === 'reviewing' ? <Loader2 className="size-3.5 animate-spin" /> : state === 'approved' ? <CheckCircle2 className="size-3.5" /> : state === 'changes' ? <CircleX className="size-3.5" /> : state === 'pending' ? <Clock className="size-3.5" /> : state === 'failed' ? <CircleAlert className="size-3.5" /> : null;
  return (
    <Badge tone={pullTone[state]}>
      {icon}
      {pullStateText[state]}
    </Badge>
  );
}

const roundTone: Record<RoundStatus, Tone> = { running: 'brand', pending: 'brand', simulated: 'neutral', published: 'ok', failed: 'warn', discarded: 'neutral', cancelled: 'neutral' };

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

const eligibilityTone: Record<EligibilityCode, Tone> = {
  eligible: 'brand',
  queued: 'brand',
  running: 'brand',
  closed: 'neutral',
  ignored: 'neutral',
  disabled: 'neutral',
  'not-matched': 'neutral',
  draft: 'neutral',
  'out-of-scope': 'neutral',
  filtered: 'neutral',
  own: 'neutral',
  cancelled: 'warn',
  analyzed: 'ok',
  reviewed: 'ok',
  'no-changes': 'ok',
  failed: 'bad',
  'waiting-checks': 'warn',
  unknown: 'neutral',
};

export function EligibilityBadge({ eligibility }: { eligibility: Eligibility }) {
  return (
    <span title={eligibility.message}>
      <Badge tone={eligibilityTone[eligibility.code]}>
        {eligibility.code === 'running' && <Loader2 className="size-3.5 animate-spin" />}
        {eligibilityText[eligibility.code]}
      </Badge>
    </span>
  );
}

export function PriorityBadge({ priority, quiet }: { priority: Priority; quiet?: boolean }) {
  if (priority === 0) return quiet ? null : <Badge>Normal</Badge>;
  return (
    <Badge tone={priority > 0 ? 'brand' : 'neutral'}>
      {priority > 0 ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />}
      {priorityText(priority)}
    </Badge>
  );
}

export function SourceList({ sources, max = 2 }: { sources: DiscoverySource[]; max?: number }) {
  if (!sources.length) return <span className="text-xs text-muted">—</span>;
  const shown = sources.slice(0, max);
  return (
    <span className="flex flex-wrap gap-1" title={sources.map((s) => sourceText[s]).join(', ')}>
      {shown.map((s) => (
        <Badge key={s}>{sourceText[s]}</Badge>
      ))}
      {sources.length > max && <Badge>+{sources.length - max}</Badge>}
    </span>
  );
}

const agentTone: Record<AgentStatus, Tone> = {
  available: 'ok',
  checking: 'neutral',
  missing: 'neutral',
  'not-running': 'warn',
  'no-models': 'warn',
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
