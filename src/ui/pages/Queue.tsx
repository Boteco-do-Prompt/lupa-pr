import { Clock, Hourglass, Loader2, PauseCircle, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { QueueRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, Menu, Notice, PageHeader } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { duration, relative, sha, time } from '../format.ts';
import { usePullActions, type PullTarget } from '../pullActions.tsx';
import { go } from '../router.ts';
import { PriorityBadge } from '../Status.tsx';
import { PrCell } from './Overview.tsx';

const target = (r: QueueRow): PullTarget => ({
  key: r.key,
  url: `https://github.com/${r.repo}/pull/${r.number}`,
  open: true,
  ignored: false,
  disabled: false,
  priority: r.priority,
  queue: r,
});

function useElapsed(since: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return since ? Math.max(0, now - Date.parse(since)) : null;
}

function Running() {
  const { status } = useAppState();
  const elapsed = useElapsed(status.current ? status.runningSince : null);
  const actions = usePullActions();
  if (!status.current) return null;
  return (
    <Card className="flex flex-wrap items-center gap-4 border-brand/40 p-5">
      <Loader2 className="size-6 shrink-0 animate-spin text-brand" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted">Em andamento · {duration(elapsed)}</p>
        <a className="font-semibold hover:underline" href={'#/pull/' + encodeURIComponent(status.current)}>
          {status.current}
        </a>
        <p className="text-sm text-muted">{status.step ?? status.message}</p>
      </div>
      <Button
        variant="danger"
        disabled={actions.busy}
        onClick={() =>
          actions.request(
            [{ key: status.current!, url: '', open: true, ignored: false, disabled: false, priority: 0, queue: { status: 'running', position: null, manual: false, enqueuedAt: '', notBefore: null, note: null } }],
            'cancel',
          )
        }
      >
        <XCircle className="size-4" />
        Cancelar
      </Button>
      {actions.note && <div className="w-full">{actions.note}</div>}
      {actions.dialog}
    </Card>
  );
}

function Blockers() {
  const { status, settings, github, overview } = useAppState();
  if (github.state !== 'connected' || settings.githubDisconnected)
    return (
      <Notice tone="warn" icon={<PauseCircle className="size-4" />} title="GitHub desconectado" action={<Button size="sm" onClick={() => go(['account'])}>Conectar</Button>}>
        Nada sai da fila até você conectar a conta do gh.
      </Notice>
    );
  if (settings.paused)
    return (
      <Notice icon={<PauseCircle className="size-4" />} title="Serviço pausado: a fila automática está parada" action={<Button size="sm" onClick={() => api.saveSettings({ paused: false })}>Retomar</Button>}>
        Pedidos manuais (“Revisar agora”) continuam rodando.
      </Notice>
    );
  if (status.state === 'off-hours')
    return (
      <Notice icon={<Clock className="size-4" />} title="Fora do horário de revisão" action={<Button size="sm" onClick={() => go(['rules'])}>Ajustar</Button>}>
        A fila automática volta na próxima janela. Pedidos manuais rodam agora.
      </Notice>
    );
  if (status.limitUntil && Date.parse(status.limitUntil) > Date.now())
    return (
      <Notice tone="warn" icon={<Hourglass className="size-4" />} title={`Limite de ${settings.maxReviewsPerHour} rodadas por hora atingido`} action={<Button size="sm" onClick={() => go(['rules'])}>Ajustar</Button>}>
        {overview.lastHour} rodada(s) na última hora. A fila automática volta {relative(status.limitUntil)}. Pedidos manuais não esperam.
      </Notice>
    );
  return null;
}

export function QueuePage() {
  const { github } = useAppState();
  const actions = usePullActions();
  return (
    <>
      <PageHeader
        title="Fila"
        description="Uma revisão por vez, nesta ordem: a que está rodando, pedidos manuais, prioridade e ordem de chegada. Mudar a prioridade não interrompe a revisão em andamento."
        actions={
          <Button disabled={github.state !== 'connected'} onClick={() => api.checkNow()}>
            <RefreshCw className="size-4" />
            Sincronizar agora
          </Button>
        }
      />
      <Blockers />
      <Running />
      {actions.note}
      <DataTable<QueueRow>
        source="queue"
        rowKey={(r) => r.key}
        searchPlaceholder="Buscar por título, repositório ou autor"
        selectable
        bulkActions={(rows, clear) => actions.bulk(rows.map(target), clear)}
        onRowClick={(r) => go(['pull', r.key])}
        empty="A fila está vazia. PRs elegíveis entram aqui na próxima sincronização."
        columns={[
          {
            key: 'position',
            header: 'Ordem',
            render: (r) => (r.status === 'running' ? <Badge tone="brand">Rodando</Badge> : <span className="font-semibold">{r.position}º</span>),
          },
          { key: 'title', header: 'Pull request', render: (r) => <PrCell repo={r.repo} number={r.number} title={r.title} /> },
          { key: 'author', header: 'Autor', render: (r) => r.author },
          { key: 'priority', header: 'Prioridade', render: (r) => <PriorityBadge priority={r.priority} /> },
          { key: 'manual', header: 'Pedido', render: (r) => (r.manual ? <Badge tone="brand">Manual</Badge> : <span className="text-xs text-muted">Automático</span>) },
          { key: 'headSha', header: 'Commit', render: (r) => <code className="text-xs">{sha(r.headSha)}</code> },
          { key: 'enqueuedAt', header: 'Entrou', className: 'whitespace-nowrap', render: (r) => time(r.enqueuedAt) },
          {
            key: 'wait',
            header: 'Espera',
            render: (r) => (
              <div className="max-w-[36ch] text-xs text-muted">
                {r.status === 'running' && r.startedAt && <p>Começou {time(r.startedAt)}</p>}
                {r.notBefore && Date.parse(r.notBefore) > Date.now() && <p>Tenta de novo {relative(r.notBefore)}</p>}
                {r.eligibility.code === 'waiting-checks' && <p>{r.eligibility.message}</p>}
                {r.note && <p>{r.note}</p>}
              </div>
            ),
          },
          {
            key: 'actions',
            header: '',
            className: 'w-10',
            render: (r) => (
              <div onClick={(e) => e.stopPropagation()}>
                <Menu label={`Ações para ${r.repo}#${r.number}`} items={actions.items(target(r), { automation: false })} />
              </div>
            ),
          },
        ]}
      />
      {actions.dialog}
    </>
  );
}
