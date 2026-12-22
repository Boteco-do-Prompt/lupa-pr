import clsx from 'clsx';
import { FolderGit2, Hourglass, RefreshCw, Send } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { RoundRow, ServiceState, UiState } from '../../service/types.ts';
import { api } from '../api.ts';
import { queueBlockers } from '../Blocker.tsx';
import { Button, Card, inputClass, PageHeader, StatusPanel, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { count, relative, time } from '../format.ts';
import { Mascot, serviceMood } from '../Mascot.tsx';
import { PrCell } from '../PrCell.tsx';
import { go, href } from '../router.ts';
import { DecisionBadge, RoundStatusBadge } from '../Status.tsx';

const publishText = { simulate: 'nada é publicado (simulação)', review: 'publica com a sua aprovação', auto: 'publica direto' };

const stateTitle: Record<ServiceState, string> = {
  idle: 'Tudo em dia, observando suas PRs',
  checking: 'Procurando PRs para revisar…',
  reviewing: 'Revisando uma PR',
  paused: 'Revisão automática pausada',
  error: 'Não foi possível verificar suas PRs',
  disconnected: 'GitHub desconectado do app',
  'off-hours': 'Fora do horário de revisão',
};

function mainBlocker(state: UiState) {
  return ['checking', 'reviewing', 'error'].includes(state.status.state) ? undefined : queueBlockers(state)[0];
}

function Hero() {
  const state = useAppState();
  const { status, settings, github } = state;
  const busy = status.state === 'checking' || status.state === 'reviewing';
  const blocker = mainBlocker(state);
  const facts = [
    status.lastCheck ? `Verificou ${relative(status.lastCheck)}` : 'Ainda não verificou',
    status.nextCheck && !busy ? `próxima ${relative(status.nextCheck)}` : null,
    publishText[settings.publishMode],
    github.login ? `conta ${github.login}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const progress = status.state === 'reviewing' && [status.step, status.runningSince && `começou ${relative(status.runningSince)}`].filter(Boolean).join(' · ');
  return (
    <StatusPanel
      tone={status.state === 'error' ? 'bad' : blocker?.tone ?? (busy ? 'brand' : 'neutral')}
      icon={<Mascot mood={serviceMood[status.state]} className={clsx('size-12 shrink-0', busy && 'animate-pulse')} />}
      title={
        status.state === 'reviewing' && status.current ? (
          <>
            Revisando{' '}
            <a className="rounded hover:text-brand" href={href(['pull', status.current])}>
              {status.current}
            </a>
          </>
        ) : (
          (blocker?.title ?? stateTitle[status.state])
        )
      }
      actions={
        blocker?.action && (
          <Button variant={blocker.tone === 'warn' ? 'primary' : 'secondary'} onClick={blocker.action.run}>
            {blocker.action.label}
          </Button>
        )
      }
    >
      {blocker && <p>{blocker.text}</p>}
      {status.state === 'error' && <p className="text-bad">{status.message}</p>}
      {progress && <p>{progress}</p>}
      <p>{facts}</p>
    </StatusPanel>
  );
}

function Alert({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex items-start gap-3 px-5 py-3.5">
      <div className="mt-0.5 text-muted">{icon}</div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <div className="text-sm text-muted">{children}</div>
      </div>
      {action}
    </li>
  );
}

function Alerts() {
  const state = useAppState();
  const items: ReactNode[] = [];
  const agents = queueBlockers(state).find((b) => b.id === 'agents');
  if (agents && mainBlocker(state)?.id !== 'agents')
    items.push(
      <Alert key="agents" icon={agents.icon} title={agents.title} action={<Button size="sm" variant="primary" onClick={agents.action?.run}>{agents.action?.label}</Button>}>
        {agents.text}
      </Alert>,
    );
  for (const u of state.status.unselectedPending.slice(0, 5))
    items.push(
      <Alert
        key={'repo-' + u.repo}
        icon={<FolderGit2 className="size-4" />}
        title={`${count(u.count, 'PR pede', 'PRs pedem')} sua revisão em ${u.repo}`}
        action={<Button size="sm" onClick={() => api.setReposEnabled([u.repo], true)}>Ligar repositório</Button>}
      >
        Esse repositório está desligado, então o app não revisa.
      </Alert>,
    );
  const waiting = state.status.waitingChecks;
  if (waiting.length)
    items.push(
      <Alert
        key="checks"
        icon={<Hourglass className="size-4" />}
        title={count(waiting.length, 'PR esperando os checks terminarem', 'PRs esperando os checks terminarem')}
        action={<Button size="sm" onClick={() => go(['automation'], { tab: 'rules' })}>Ajustar espera</Button>}
      >
        {waiting.slice(0, 3).map((w, i) => (
          <span key={w.key}>
            {i > 0 && '; '}
            <a className="rounded text-fg hover:text-brand" href={href(['pull', w.key])}>
              {w.key}
            </a>
            {w.pending.length > 0 && ` (${w.pending.slice(0, 3).join(', ')}${w.pending.length > 3 ? '…' : ''})`}
          </span>
        ))}
        {waiting.length > 3 && ` e mais ${waiting.length - 3}`}.
      </Alert>,
    );
  if (state.settings.publishMode === 'simulate')
    items.push(
      <Alert key="sim" icon={<Send className="size-4" />} title="Modo simulação: nada é publicado no GitHub" action={<Button size="sm" onClick={() => go(['automation'], { tab: 'rules' })}>Mudar</Button>}>
        As revisões ficam só aqui, para você avaliar antes de ligar a publicação.
      </Alert>,
    );
  if (!items.length) return null;
  return (
    <Card>
      <ul aria-label="Avisos" className="divide-y divide-line">
        {items}
      </ul>
    </Card>
  );
}

function Indicator({ label, value, to, alert }: { label: string; value: number; to: string; alert?: 'brand' | 'bad' }) {
  return (
    <a href={to} className="rounded-xl border border-line bg-card px-4 py-3 hover:bg-soft">
      <span className={clsx('block text-2xl font-semibold tabular-nums', value > 0 && alert === 'brand' && 'text-brand', value > 0 && alert === 'bad' && 'text-bad')}>{value.toLocaleString('pt-BR')}</span>
      <span className="block text-sm text-muted">{label}</span>
    </a>
  );
}

function Indicators() {
  const { overview, settings } = useAppState();
  const { today } = overview;
  const parts = [
    count(today.reviewed, 'rodada', 'rodadas'),
    today.approved ? count(today.approved, 'aprovação', 'aprovações') : null,
    today.changes ? count(today.changes, 'pedido de mudanças', 'pedidos de mudanças') : null,
    today.failed ? count(today.failed, 'falha', 'falhas') : null,
  ].filter(Boolean);
  return (
    <section aria-label="Indicadores" className="@container flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
        <Indicator label="Pendentes de você" value={overview.pending} to={href(['pending'])} alert="brand" />
        <Indicator label="Revisões que falharam" value={overview.failing} to={href(['pulls'], { f_situation: 'failed' })} alert="bad" />
        <Indicator label="Na fila" value={overview.queued} to={href(['queue'])} />
        <Indicator label="PRs abertas" value={overview.pulls} to={href(['pulls'])} />
      </div>
      <p className="text-sm text-muted">
        Hoje: {parts.join(', ')}. Na última hora: {overview.lastHour} de {settings.maxReviewsPerHour} permitidas.
      </p>
    </section>
  );
}

function ManualReview() {
  const [url, setUrl] = useState('');
  const { busy, run, note, setMessage } = useBusy();
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const result = await api.reviewUrl(url);
          setUrl('');
          setMessage({ text: result, error: false });
        });
      }}
    >
      <label htmlFor="pr-url" className="text-sm font-medium">
        Revisar uma PR específica
      </label>
      <div className="flex gap-2">
        <input id="pr-url" className={inputClass} placeholder="https://github.com/dono/repositorio/pull/123" value={url} onChange={(e) => setUrl(e.target.value)} />
        <Button type="submit" disabled={busy || !url.trim()}>
          Revisar
        </Button>
      </div>
      {note}
    </form>
  );
}

export function OverviewPage() {
  const { status, github } = useAppState();
  const busy = status.state === 'checking' || status.state === 'reviewing';
  return (
    <>
      <PageHeader
        title="Painel"
        actions={
          <Button onClick={() => api.checkNow()} disabled={busy || github.state !== 'connected'} title="Busca as PRs no GitHub agora, mesmo com o serviço pausado.">
            <RefreshCw className="size-4" />
            Sincronizar agora
          </Button>
        }
      />
      <Hero />
      <Alerts />
      <Indicators />
      <ManualReview />
      <DataTable<RoundRow>
        title="Atividade recente"
        toolbar={
          <a href={href(['runs'])} className="rounded text-sm font-medium text-brand hover:underline">
            Ver execuções
          </a>
        }
        source="rounds"
        prefix="a_"
        defaultPageSize={10}
        rowKey={(r) => r.id}
        onRowClick={(r) => go(['round', r.id])}
        empty="Nenhuma revisão ainda. Quando alguém pedir a sua, ela aparece aqui."
        columns={[
          { key: 'title', header: 'Pull request', className: 'w-full max-w-0 min-w-56', render: (r) => <PrCell title={r.title} repo={r.repo} number={r.number} to={href(['round', r.id])} /> },
          { key: 'status', header: 'Estado', render: (r) => <RoundStatusBadge status={r.status} /> },
          { key: 'decision', header: 'Decisão', className: 'hidden @2xl:table-cell', render: (r) => <DecisionBadge decision={r.status === 'failed' || r.status === 'cancelled' ? null : r.decision} /> },
          { key: 'agent', header: 'Agente', className: 'hidden whitespace-nowrap @4xl:table-cell', render: (r) => r.agent || <span className="text-muted">—</span> },
          { key: 'startedAt', header: 'Quando', className: 'hidden whitespace-nowrap text-muted @xl:table-cell', render: (r) => <span title={time(r.startedAt)}>{relative(r.startedAt)}</span> },
        ]}
      />
    </>
  );
}
