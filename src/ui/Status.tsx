import clsx from 'clsx';
import { CheckCircle2, CircleAlert, CircleX, Clock, Loader2, MessageSquare } from 'lucide-react';
import type { AppState, Decision, PullState, RoundStatus, ServiceState, Severity } from '../service/types.ts';
import { Badge, type Tone } from './components.tsx';
import { Mascot, serviceMood } from './Mascot.tsx';
import { decisionText, pullStateText, roundStatusText, severityText } from './format.ts';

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

const roundTone: Record<RoundStatus, Tone> = { running: 'brand', pending: 'brand', simulated: 'neutral', published: 'ok', failed: 'warn', discarded: 'neutral' };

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
