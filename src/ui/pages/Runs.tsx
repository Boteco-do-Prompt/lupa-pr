import { GitPullRequest, RotateCcw, ScanSearch, XCircle } from 'lucide-react';
import { useState } from 'react';
import { roundStatuses, type RoundRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { ConfirmDialog, Menu, PageHeader, useBusy, type MenuItem } from '../components.tsx';
import { DataTable, type Filter } from '../DataTable.tsx';
import { decisionText, duration, options, relative, roundStatusText, scopeText, sha, time, triggerText } from '../format.ts';
import { PrCell } from '../PrCell.tsx';
import { go, href } from '../router.ts';
import { DecisionBadge, RoundStatusBadge } from '../Status.tsx';

const filters: Filter[] = [
  { key: 'status', label: 'Estado', options: roundStatuses.map((s) => ({ value: s, label: roundStatusText[s] })) },
  { key: 'decision', label: 'Decisão', options: options(decisionText) },
  { key: 'repo', label: 'Repositório' },
  { key: 'agent', label: 'Agente', more: true },
  { key: 'trigger', label: 'Pedido', options: options(triggerText), more: true },
  { key: 'scope', label: 'Escopo', options: options(scopeText), more: true },
];

export function RoundActions({ round, run, onCancel }: { round: RoundRow; run: ReturnType<typeof useBusy>['run']; onCancel: (round: RoundRow) => void }) {
  const running = round.status === 'running';
  const blocked = round.closed ? 'A PR está encerrada.' : undefined;
  const items: MenuItem[] = [
    { label: 'Ver a PR', icon: GitPullRequest, onSelect: () => go(['pull', round.prKey]) },
    'separator',
    ...(running
      ? [{ label: 'Cancelar a revisão', icon: XCircle, danger: true, onSelect: () => onCancel(round) }]
      : [
          {
            label: 'Revisar de novo',
            icon: RotateCcw,
            disabled: round.closed,
            hint: blocked ?? 'Entra na fila como pedido manual e foca no que mudou desde a última revisão.',
            onSelect: () => void run(() => api.rerun(round.repo, round.number), 'Adicionada à fila.'),
          },
          {
            label: 'Revisão completa',
            icon: ScanSearch,
            disabled: round.closed,
            hint: blocked ?? 'Analisa o diff inteiro da PR.',
            onSelect: () => void run(() => api.rerun(round.repo, round.number, true), 'Revisão completa adicionada à fila.'),
          },
        ]),
  ];
  return <Menu label={`Ações da rodada #${round.seq} de ${round.prKey}`} items={items} />;
}

export function RunsPage() {
  const [cancelling, setCancelling] = useState<RoundRow | null>(null);
  const { run, note } = useBusy();
  return (
    <>
      <PageHeader title="Execuções" description="Todas as rodadas de revisão, da mais recente para a mais antiga." />
      {note}
      <DataTable<RoundRow>
        source="rounds"
        rowKey={(r) => r.id}
        searchPlaceholder="Buscar título, repositório, número ou agente"
        filters={filters}
        onRowClick={(r) => go(['round', r.id])}
        empty="Nenhuma execução ainda."
        columns={[
          {
            key: 'title',
            header: 'Pull request',
            sortable: true,
            sortFirst: 'asc',
            className: 'w-full max-w-0 min-w-56',
            render: (r) => <PrCell title={r.title} repo={r.repo} number={r.number} to={href(['round', r.id])} />,
          },
          {
            key: 'seq',
            header: 'Rodada',
            sortable: true,
            className: 'hidden whitespace-nowrap @4xl:table-cell',
            render: (r) => (
              <div>
                #{r.seq} <span className="text-muted">{scopeText[r.scope].toLowerCase()}</span>
                <span className="block text-xs text-muted">
                  <code>{sha(r.headSha)}</code> · {triggerText[r.trigger].toLowerCase()}
                </span>
              </div>
            ),
          },
          {
            key: 'status',
            header: 'Estado',
            sortable: true,
            render: (r) => (
              <div className="flex max-w-48 flex-col items-start gap-0.5">
                <RoundStatusBadge status={r.status} />
                {r.error && (
                  <span className="line-clamp-1 text-xs text-muted" title={r.error}>
                    {r.error}
                  </span>
                )}
              </div>
            ),
          },
          { key: 'decision', header: 'Decisão', sortable: true, className: 'hidden @2xl:table-cell', render: (r) => <DecisionBadge decision={r.status === 'failed' || r.status === 'cancelled' ? null : r.decision} /> },
          { key: 'findings', header: 'Apontamentos', sortable: true, className: 'hidden text-right tabular-nums @5xl:table-cell', render: (r) => r.findings },
          { key: 'agent', header: 'Agente', sortable: true, sortFirst: 'asc', className: 'hidden whitespace-nowrap @5xl:table-cell', render: (r) => r.agent || <span className="text-muted">—</span> },
          {
            key: 'startedAt',
            header: 'Início',
            sortable: true,
            className: 'hidden whitespace-nowrap @xl:table-cell',
            render: (r) => (
              <div title={time(r.startedAt)}>
                {relative(r.startedAt)}
                <span className="block text-xs text-muted">{duration(r.durationMs)}</span>
              </div>
            ),
          },
          { key: 'actions', header: '', className: 'w-10', render: (r) => <RoundActions round={r} run={run} onCancel={setCancelling} /> },
        ]}
      />
      <ConfirmDialog
        open={!!cancelling}
        danger
        title="Cancelar a revisão em andamento?"
        confirmLabel="Cancelar a revisão"
        onCancel={() => setCancelling(null)}
        onConfirm={() => {
          const round = cancelling!;
          setCancelling(null);
          void run(() => api.cancel(round.prKey), 'Cancelamento pedido.');
        }}
      >
        O agente é interrompido e nada é publicado. O commit atual só volta à fila com um novo commit ou com “Revisar agora”. O cancelamento não conta como falha.
      </ConfirmDialog>
    </>
  );
}
