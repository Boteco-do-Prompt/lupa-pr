import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { discoverySources, hiddenSituations, pullResults, type PullRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, Menu, PageHeader } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable, type Filter, type TableView } from '../DataTable.tsx';
import { count, githubReviewText, relative, resultText, situationOptions, sizeText, sourceText, time } from '../format.ts';
import { PrCell } from '../PrCell.tsx';
import { usePullActions } from '../pullActions.tsx';
import { go, href } from '../router.ts';
import { DecisionBadge, SituationBadge } from '../Status.tsx';

const filters: Filter[] = [
  { key: 'situation', label: 'Situação', options: situationOptions },
  { key: 'repo', label: 'Repositório' },
  { key: 'author', label: 'Autor' },
  { key: 'result', label: 'Resultado', options: pullResults.map((value) => ({ value, label: resultText[value] })), more: true },
  { key: 'label', label: 'Label', more: true, empty: 'Nenhuma das PRs da lista tem label.' },
  { key: 'source', label: 'Origem', options: discoverySources.map((value) => ({ value, label: sourceText[value] })), more: true },
  {
    key: 'priority',
    label: 'Prioridade',
    options: [
      { value: '1', label: 'Alta' },
      { value: '0', label: 'Normal' },
      { value: '-1', label: 'Baixa' },
    ],
    more: true,
  },
];

function situationNote(r: PullRow): string | null {
  if (r.situation === 'queued' || r.situation === 'waiting-checks') {
    const parts = [r.queue?.position ? `${r.queue.position}º lugar` : null, r.queue?.manual ? 'pedido manual' : null];
    if (r.queue?.notBefore && Date.parse(r.queue.notBefore) > Date.now()) parts.push(`tenta ${relative(r.queue.notBefore)}`);
    return parts.filter(Boolean).join(' · ') || null;
  }
  if (r.situation === 'pending') return r.reviewOutdated ? 'há commits mais novos' : null;
  if (r.situation === 'filtered' || r.situation === 'failed') return r.eligibility.message;
  if (r.situation === 'closed') return r.merged ? 'mesclada' : 'fechada sem mesclar';
  return null;
}

function Situation({ row }: { row: PullRow }) {
  const note = situationNote(row);
  return (
    <div className="flex max-w-56 flex-col items-start gap-0.5" title={row.eligibility.message || undefined}>
      <SituationBadge situation={row.situation} />
      {note && <span className="line-clamp-1 text-xs text-muted">{note}</span>}
    </div>
  );
}

export function LastReview({ row }: { row: PullRow }) {
  if (!row.reviewedAt && !row.reviewRoundId) return <span className="text-xs text-muted">Nunca revisada</span>;
  if (!row.reviewedAt)
    return (
      <div className="flex flex-col items-start gap-0.5">
        <DecisionBadge decision={row.decision} />
        <span className="text-xs text-muted">não publicada</span>
      </div>
    );
  return (
    <div className="flex flex-col">
      <span>{row.reviewedState ? (githubReviewText[row.reviewedState] ?? row.reviewedState) : 'Revisada'}</span>
      <span className="text-xs text-muted" title={time(row.reviewedAt)}>
        {row.reviewedBy === 'github' ? 'você' : 'app'}, {relative(row.reviewedAt)}
        {row.newCommits && <span className="text-warn"> · commits novos</span>}
      </span>
    </div>
  );
}

function hiddenPulls(view: TableView) {
  if (view.values.situation?.length) return null;
  const hidden = hiddenSituations.flatMap((value) => view.facets?.situation?.find((f) => f.value === value) ?? []);
  if (!hidden.length) return null;
  return (
    <span className="flex items-center gap-1.5">
      Fora da lista: {hidden.map((h) => count(h.count, h.value === 'closed' ? 'encerrada' : 'ignorada', h.value === 'closed' ? 'encerradas' : 'ignoradas')).join(' e ')}.
      <button type="button" className="cursor-pointer rounded font-medium text-brand hover:underline" onClick={() => view.setFilter('situation', hidden.map((h) => h.value))}>
        Mostrar
      </button>
    </span>
  );
}

export function PullsPage() {
  const { github } = useAppState();
  const actions = usePullActions();
  return (
    <>
      <PageHeader
        title="Pull requests"
        description="As PRs que o app acompanha. As que precisam de você vêm primeiro."
        actions={
          <>
            <Button onClick={() => go(['automation'])}>
              <SlidersHorizontal className="size-4" />
              Critérios de descoberta
            </Button>
            <Button disabled={github.state !== 'connected'} onClick={() => api.checkNow()} title="Busca as PRs no GitHub agora, mesmo com o serviço pausado.">
              <RefreshCw className="size-4" />
              Sincronizar agora
            </Button>
          </>
        }
      />
      {actions.note}
      <DataTable<PullRow>
        source="pulls"
        rowKey={(r) => r.key}
        rowLabel={(r) => r.key}
        searchPlaceholder="Buscar título, repositório, autor, branch ou número"
        filters={filters}
        selectable
        bulkActions={(rows, clear) => actions.bulk(rows, clear)}
        onRowClick={(r) => go(['pull', r.key])}
        empty="Nenhuma PR por aqui ainda. Ela aparece quando pedirem a sua revisão ou quando atender aos critérios de descoberta."
        footnote={hiddenPulls}
        columns={[
          {
            key: 'title',
            header: 'Pull request',
            sortable: true,
            sortFirst: 'asc',
            className: 'w-full max-w-0 min-w-64',
            render: (r) => <PrCell title={r.title} repo={r.repo} number={r.number} author={r.author} labels={r.labels} priority={r.priority} to={href(['pull', r.key])} />,
          },
          { key: 'situation', header: 'Situação', sortable: true, sortFirst: 'asc', render: (r) => <Situation row={r} /> },
          { key: 'review', header: 'Última revisão', sortable: true, className: 'hidden whitespace-nowrap @3xl:table-cell', render: (r) => <LastReview row={r} /> },
          {
            key: 'size',
            header: 'Tamanho',
            sortable: true,
            className: 'hidden text-right whitespace-nowrap tabular-nums @5xl:table-cell',
            render: (r) => <span title={r.changedFiles ? `${count(r.changedFiles, 'arquivo', 'arquivos')}, ${count(r.commits ?? 0, 'commit', 'commits')}` : undefined}>{sizeText(r.additions, r.deletions)}</span>,
          },
          {
            key: 'remoteUpdatedAt',
            header: 'Atualizada',
            sortable: true,
            className: 'hidden whitespace-nowrap text-muted @2xl:table-cell',
            render: (r) => <span title={time(r.remoteUpdatedAt ?? r.updatedAt)}>{relative(r.remoteUpdatedAt ?? r.updatedAt)}</span>,
          },
          { key: 'actions', header: '', className: 'w-10', render: (r) => <Menu label={`Ações para ${r.key}`} items={actions.items(r)} /> },
        ]}
      />
      {actions.dialog}
    </>
  );
}
