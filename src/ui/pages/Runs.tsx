import { ExternalLink, RotateCcw, ScanSearch, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { roundStatuses, type RoundRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, ConfirmDialog, Menu, PageHeader, useBusy, type MenuItem } from '../components.tsx';
import { DataTable } from '../DataTable.tsx';
import { decisionText, duration, options, roundStatusText, scopeText, sha, time, triggerText } from '../format.ts';
import { go } from '../router.ts';
import { DecisionBadge, RoundStatusBadge } from '../Status.tsx';
import { PrCell } from './Overview.tsx';

export function RoundActions({ round, run, onCancel }: { round: RoundRow; run: ReturnType<typeof useBusy>['run']; onCancel: (round: RoundRow) => void }) {
  const items: MenuItem[] = [
    { label: 'Abrir a PR', icon: ExternalLink, onSelect: () => go(['pull', round.prKey]) },
    'separator',
    { label: 'Cancelar', icon: XCircle, danger: true, disabled: round.status !== 'running', hint: round.status === 'running' ? undefined : 'Só a rodada em andamento pode ser cancelada.', onSelect: () => onCancel(round) },
    {
      label: 'Revisar de novo',
      icon: RotateCcw,
      disabled: round.status === 'running',
      hint: 'Entra na fila como pedido manual. Usa o modo incremental quando houver uma revisão anterior.',
      onSelect: () => void run(() => api.rerun(round.repo, round.number), 'Adicionada à fila.'),
    },
    {
      label: 'Revisão completa',
      icon: ScanSearch,
      disabled: round.status === 'running',
      hint: 'Analisa o diff inteiro da PR.',
      onSelect: () => void run(() => api.rerun(round.repo, round.number, true), 'Revisão completa adicionada à fila.'),
    },
  ];
  return <Menu label={`Ações da rodada #${round.seq} de ${round.repo}#${round.number}`} items={items} />;
}

export function RunsPage() {
  const [repos, setRepos] = useState<string[]>([]);
  const [cancelling, setCancelling] = useState<RoundRow | null>(null);
  const { run, note } = useBusy();
  useEffect(() => {
    api.options().then((o) => setRepos(o.repos));
  }, []);

  return (
    <>
      <PageHeader title="Execuções" description="Todas as rodadas de revisão, da mais recente para a mais antiga. Abra uma para ver as etapas, os apontamentos e o texto enviado." />
      {note}
      <DataTable<RoundRow>
        source="rounds"
        rowKey={(r) => r.id}
        searchPlaceholder="Buscar por título, repositório, número ou agente"
        filters={[
          { key: 'status', label: 'Estado', options: roundStatuses.map((s) => ({ value: s, label: roundStatusText[s] })) },
          { key: 'trigger', label: 'Gatilho', options: options(triggerText) },
          { key: 'scope', label: 'Escopo', options: options(scopeText) },
          { key: 'decision', label: 'Decisão', options: options(decisionText) },
          { key: 'repo', label: 'Repositório', options: repos.map((r) => ({ value: r, label: r })) },
        ]}
        onRowClick={(r) => go(['round', r.id])}
        empty="Nenhuma execução com esses filtros."
        columns={[
          { key: 'status', header: 'Estado', sortable: true, render: (r) => <RoundStatusBadge status={r.status} /> },
          { key: 'title', header: 'Pull request', sortable: true, render: (r) => <PrCell repo={r.repo} number={r.number} title={r.title} /> },
          {
            key: 'seq',
            header: 'Rodada',
            sortable: true,
            render: (r) => (
              <div className="flex flex-col">
                <span>#{r.seq}</span>
                <span className="flex items-center gap-1 text-xs text-muted">
                  <code>{sha(r.headSha)}</code>
                  {r.outdated && <Badge>antigo</Badge>}
                </span>
              </div>
            ),
          },
          {
            key: 'scope',
            header: 'Escopo',
            render: (r) => (
              <div className="flex flex-col text-xs">
                <span>{scopeText[r.scope]}</span>
                <span className="text-muted">{triggerText[r.trigger]}</span>
              </div>
            ),
          },
          { key: 'agent', header: 'Agente', sortable: true, render: (r) => r.agent || '—' },
          { key: 'decision', header: 'Decisão', sortable: true, render: (r) => <DecisionBadge decision={r.decision} /> },
          { key: 'findings', header: 'Apontamentos', sortable: true, className: 'text-right', render: (r) => r.findings },
          {
            key: 'startedAt',
            header: 'Início',
            sortable: true,
            className: 'whitespace-nowrap',
            render: (r) => (
              <div className="flex flex-col">
                <span>{time(r.startedAt)}</span>
                <span className="text-xs text-muted">{duration(r.durationMs)}</span>
              </div>
            ),
          },
          { key: 'error', header: 'Observação', render: (r) => <span className="line-clamp-2 max-w-[36ch] text-xs text-muted">{r.error ?? (r.publishedAt ? 'Publicada ' + time(r.publishedAt) : '')}</span> },
          {
            key: 'actions',
            header: '',
            className: 'w-10',
            render: (r) => (
              <div onClick={(e) => e.stopPropagation()}>
                <RoundActions round={r} run={run} onCancel={setCancelling} />
              </div>
            ),
          },
        ]}
      />
      <ConfirmDialog
        open={!!cancelling}
        danger
        title="Cancelar a revisão em andamento?"
        confirmLabel="Cancelar revisão"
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
