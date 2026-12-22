import clsx from 'clsx';
import { Bot, FolderGit2, Gauge, Hourglass, KeyRound, RefreshCw, Send } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { RoundRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, Card, inputClass, PageHeader, Stat } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { duration, relative, scopeText, time } from '../format.ts';
import { go } from '../router.ts';
import { Mascot, serviceMood } from '../Mascot.tsx';
import { DecisionBadge, RoundStatusBadge } from '../Status.tsx';

function Hero() {
  const { status, settings, github } = useAppState();
  const busy = status.state === 'checking' || status.state === 'reviewing';
  const titles: Record<typeof status.state, string> = {
    idle: 'Observando as PRs em que você é revisor',
    checking: 'Procurando PRs para revisar…',
    reviewing: `Revisando ${status.current ?? ''}`,
    paused: 'Revisão automática pausada',
    error: 'Não foi possível verificar suas PRs',
    disconnected: 'GitHub desconectado do app',
    'off-hours': 'Fora do horário de revisão',
  };
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-4">
        <Mascot mood={serviceMood[status.state]} className={clsx('size-14 shrink-0', busy && 'animate-pulse')} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold">{titles[status.state]}</h2>
          <p className={clsx('text-sm', status.state === 'error' ? 'text-bad' : 'text-muted')}>
            {status.state === 'error'
              ? status.message
              : status.state === 'reviewing' && status.step
                ? `${status.step}${status.runningSince ? ` · começou ${time(status.runningSince)}` : ''}`
                : `Última verificação ${time(status.lastCheck)}${status.nextCheck ? ` · próxima ${time(status.nextCheck)}` : ''}${github.login ? ` · @${github.login}` : ''} · publicação: ${
                    { simulate: 'simulação', review: 'revisar antes', auto: 'direta' }[settings.publishMode]
                  }`}
          </p>
        </div>
        <Button onClick={() => api.checkNow()} disabled={busy || github.state !== 'connected'} title="Busca as PRs no GitHub agora, mesmo com o serviço pausado.">
          <RefreshCw className="size-4" />
          Sincronizar agora
        </Button>
      </div>
    </Card>
  );
}

function Alert({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-5 py-4">
      <div className="mt-0.5 text-muted">{icon}</div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <div className="text-sm text-muted">{children}</div>
      </div>
      {action}
    </div>
  );
}

function Alerts() {
  const state = useAppState();
  const items: ReactNode[] = [];
  if (state.github.state === 'logged-out' || state.github.state === 'missing-gh' || state.github.state === 'app-disconnected')
    items.push(
      <Alert key="gh" icon={<KeyRound className="size-4" />} title={state.github.state === 'missing-gh' ? 'GitHub CLI (gh) não encontrado' : 'GitHub não conectado'} action={<Button size="sm" variant="primary" onClick={() => go(['account'])}>Conectar</Button>}>
        O app usa a conta do gh para ler e revisar PRs.
      </Alert>,
    );
  if (state.agents.length && !state.agents.some((a) => a.available))
    items.push(
      <Alert key="agents" icon={<Bot className="size-4" />} title="Nenhum agente de IA disponível" action={<Button size="sm" onClick={() => go(['agents'])}>Ver agentes</Button>}>
        Instale e faça login no Claude Code ou no Codex, ou rode o Ollama. Agentes sem cota voltam sozinhos quando o prazo acaba.
      </Alert>,
    );
  for (const u of state.status.unselectedPending.slice(0, 5))
    items.push(
      <Alert key={'repo-' + u.repo} icon={<FolderGit2 className="size-4" />} title={`${u.count} PR(s) aguardando sua revisão em ${u.repo}`} action={<Button size="sm" onClick={() => api.setReposEnabled([u.repo], true)}>Ativar este repositório</Button>}>
        Esse repositório não está entre os selecionados para revisão.
      </Alert>,
    );
  if (state.status.waitingChecks.length)
    items.push(
      <Alert
        key="checks"
        icon={<Hourglass className="size-4" />}
        title={`${state.status.waitingChecks.length} PR(s) aguardando os checks terminarem`}
        action={<Button size="sm" onClick={() => go(['rules'])}>Ajustar</Button>}
      >
        {state.status.waitingChecks
          .slice(0, 3)
          .map((w) => `${w.key} (${w.pending.slice(0, 3).join(', ')}${w.pending.length > 3 ? '…' : ''})`)
          .join('; ')}
        . A revisão começa quando o CI responder ou o prazo de espera acabar.
      </Alert>,
    );
  if (state.status.limitUntil && Date.parse(state.status.limitUntil) > Date.now())
    items.push(
      <Alert key="limit" icon={<Gauge className="size-4" />} title={`Limite de ${state.settings.maxReviewsPerHour} rodadas por hora atingido`} action={<Button size="sm" onClick={() => go(['rules'])}>Ajustar</Button>}>
        A fila automática volta {relative(state.status.limitUntil)}. Pedidos manuais não esperam.
      </Alert>,
    );
  if (state.settings.publishMode === 'simulate')
    items.push(
      <Alert key="sim" icon={<Send className="size-4" />} title="Modo simulação: nada é publicado no GitHub" action={<Button size="sm" onClick={() => go(['rules'])}>Mudar</Button>}>
        As rodadas ficam salvas aqui. Use “Revisar antes de publicar” para aprovar cada uma, ou “Publicar direto”.
      </Alert>,
    );
  if (!items.length) return null;
  return <Card className="divide-y divide-line">{items}</Card>;
}

function ManualReview() {
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        api
          .reviewUrl(url)
          .then((result) => {
            setUrl('');
            setMessage(result);
          })
          .catch((err: Error) => setMessage(err.message));
      }}
    >
      <div className="flex gap-2">
        <input className={inputClass} placeholder="Revisar uma PR específica agora: cole o link https://github.com/dono/repo/pull/123" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Link da PR" />
        <button type="submit" disabled={!url.trim()} className="h-9 shrink-0 cursor-pointer rounded-lg border border-line bg-card px-4 text-sm font-medium hover:bg-soft disabled:opacity-50">
          Revisar
        </button>
      </div>
      {message && <p className="text-xs text-muted">{message}</p>}
    </form>
  );
}

export function OverviewPage() {
  const { overview, settings } = useAppState();
  return (
    <>
      <PageHeader title="Painel" description="Situação do serviço e o que aconteceu hoje." />
      <Hero />
      <Alerts />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Pendentes de você" value={overview.pending} tone={overview.pending ? 'brand' : undefined} onClick={() => go(['pending'])} />
        <Stat label="PRs abertas acompanhadas" value={overview.pulls} onClick={() => go(['pulls'])} />
        <Stat label="Na fila" value={overview.queued} tone={overview.queued ? 'brand' : undefined} onClick={() => go(['queue'])} />
        <Stat label="Na última hora" value={`${overview.lastHour}/${settings.maxReviewsPerHour}`} onClick={() => go(['runs'])} />
        <Stat label="Rodadas hoje" value={overview.today.reviewed} onClick={() => go(['runs'])} />
        <Stat label="Aprovações hoje" value={overview.today.approved} tone="ok" />
        <Stat label="Mudanças pedidas hoje" value={overview.today.changes} tone="bad" />
        <Stat label="Falhas hoje" value={overview.today.failed} tone={overview.today.failed ? 'warn' : undefined} />
      </div>
      <ManualReview />
      <DataTable<RoundRow>
        title="Atividade recente"
        source="rounds"
        prefix="a_"
        defaultPageSize={10}
        rowKey={(r) => r.id}
        onRowClick={(r) => go(['round', r.id])}
        empty="Nenhuma rodada ainda. Quando alguém pedir sua revisão, ela aparece aqui."
        columns={[
          { key: 'status', header: 'Estado', render: (r) => <RoundStatusBadge status={r.status} /> },
          { key: 'title', header: 'Pull request', render: (r) => <PrCell repo={r.repo} number={r.number} title={r.title} /> },
          { key: 'seq', header: 'Rodada', render: (r) => '#' + r.seq },
          { key: 'scope', header: 'Escopo', render: (r) => <span className="text-xs">{scopeText[r.scope]}</span> },
          { key: 'decision', header: 'Decisão', render: (r) => <DecisionBadge decision={r.decision} /> },
          { key: 'agent', header: 'Agente', render: (r) => r.agent || '—' },
          { key: 'durationMs', header: 'Duração', className: 'whitespace-nowrap', render: (r) => duration(r.durationMs) },
          { key: 'startedAt', header: 'Início', className: 'whitespace-nowrap', render: (r) => time(r.startedAt) },
        ]}
      />
    </>
  );
}

export function PrCell({ repo, number, title }: { repo: string; number: number; title: string }) {
  return (
    <div className="min-w-0 max-w-[48ch]">
      <p className="truncate font-medium">{title}</p>
      <p className="truncate text-xs text-muted">
        {repo}#{number}
      </p>
    </div>
  );
}
