import { ListX, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { QueueRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { QueueBlockers } from '../Blocker.tsx';
import { Button, ConfirmDialog, Menu, PageHeader, StatusPanel, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { count, duration, relative, time } from '../format.ts';
import { PrCell } from '../PrCell.tsx';
import { usePullActions, type PullTarget } from '../pullActions.tsx';
import { go, href } from '../router.ts';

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
  const running: PullTarget = {
    key: status.current,
    url: '',
    open: true,
    ignored: false,
    disabled: false,
    priority: 0,
    queue: { status: 'running', position: null, manual: false, enqueuedAt: '', notBefore: null, note: null },
  };
  return (
    <StatusPanel
      tone="brand"
      icon={<Loader2 className="size-6 shrink-0 animate-spin text-brand" />}
      title={
        <>
          Revisando{' '}
          <a className="rounded hover:text-brand" href={href(['pull', status.current])}>
            {status.current}
          </a>
        </>
      }
      note={actions.note}
      actions={
        <Button disabled={actions.busy} onClick={() => actions.request([running], 'cancel')}>
          <XCircle className="size-4" />
          Cancelar
        </Button>
      }
    >
      {status.step ?? status.message} · <span className="tabular-nums">{duration(elapsed)}</span>
      {actions.dialog}
    </StatusPanel>
  );
}

function Wait({ row }: { row: QueueRow }) {
  if (row.status === 'running') return <>Revisando agora</>;
  const reason = row.note ?? (row.manual ? 'Pedido manual' : row.eligibility.code === 'waiting-checks' ? row.eligibility.message : 'Pronta para rodar');
  const retry = row.notBefore && Date.parse(row.notBefore) > Date.now() ? ` · tenta de novo ${relative(row.notBefore)}` : '';
  return <span title={reason + retry}>{reason + retry}</span>;
}

export function QueuePage() {
  const { github, status, overview } = useAppState();
  const actions = usePullActions();
  const [emptying, setEmptying] = useState(false);
  const { busy, run, note } = useBusy();
  return (
    <>
      <PageHeader
        title="Fila"
        description="Roda uma revisão por vez: primeiro os pedidos manuais, depois por prioridade e ordem de chegada."
        actions={
          <>
            {overview.queued > 0 && (
              <Button disabled={busy} onClick={() => setEmptying(true)}>
                <ListX className="size-4" />
                Esvaziar fila
              </Button>
            )}
            <Button disabled={github.state !== 'connected'} onClick={() => api.checkNow()}>
              <RefreshCw className="size-4" />
              Sincronizar agora
            </Button>
          </>
        }
      />
      {note}
      <QueueBlockers />
      <Running />
      {actions.note}
      <DataTable<QueueRow>
        source="queue"
        rowKey={(r) => r.key}
        rowLabel={(r) => r.key}
        searchPlaceholder="Buscar título, repositório ou autor"
        selectable
        bulkActions={(rows, clear) => actions.bulk(rows.map(target), clear)}
        onRowClick={(r) => go(['pull', r.key])}
        empty={status.current ? 'Nada mais na fila.' : 'A fila está vazia. As PRs que precisam de revisão entram aqui sozinhas.'}
        columns={[
          { key: 'position', header: 'Ordem', className: 'w-16 tabular-nums', render: (r) => (r.status === 'running' ? <Loader2 className="size-4 animate-spin text-brand" aria-label="Revisando agora" /> : <span className="font-semibold">{r.position}º</span>) },
          {
            key: 'title',
            header: 'Pull request',
            className: 'w-full max-w-0 min-w-64',
            render: (r) => <PrCell title={r.title} repo={r.repo} number={r.number} author={r.author} priority={r.priority} to={href(['pull', r.key])} />,
          },
          { key: 'wait', header: 'Espera', className: 'hidden min-w-48 text-muted @2xl:table-cell', render: (r) => <span className="line-clamp-2 max-w-[44ch]"><Wait row={r} /></span> },
          { key: 'enqueuedAt', header: 'Entrou', className: 'hidden whitespace-nowrap text-muted @xl:table-cell', render: (r) => <span title={time(r.enqueuedAt)}>{relative(r.enqueuedAt)}</span> },
          { key: 'actions', header: '', className: 'w-10', render: (r) => <Menu label={`Ações para ${r.key}`} items={actions.items(target(r), { automation: false })} /> },
        ]}
      />
      {actions.dialog}
      <ConfirmDialog
        open={emptying}
        danger
        title={`Tirar ${count(overview.queued, 'PR', 'PRs')} da fila?`}
        confirmLabel="Esvaziar fila"
        onCancel={() => setEmptying(false)}
        onConfirm={() => {
          setEmptying(false);
          void run(() => api.clearData('queue'), 'Fila esvaziada.');
        }}
      >
        Cada uma só volta com um commit novo ou com “Revisar agora”.{status.current && ` A revisão de ${status.current} continua.`}
      </ConfirmDialog>
    </>
  );
}
