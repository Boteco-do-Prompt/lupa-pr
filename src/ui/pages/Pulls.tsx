import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { discoverySources, eligibilityCodes, pullStates, pullViews, type PullRow, type PullView } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Menu, PageHeader, Tabs } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { decisionText, eligibilityText, githubReviewText, options, pullStateText, relative, sizeText, sourceText, time } from '../format.ts';
import { usePullActions } from '../pullActions.tsx';
import { go, useParams } from '../router.ts';
import { EligibilityBadge, PriorityBadge, PullStateBadge, SourceList } from '../Status.tsx';

const viewLabels: Record<PullView, string> = {
  active: 'Ativas',
  queue: 'Na fila',
  blocked: 'Não elegíveis',
  disabled: 'Automação desligada',
  ignored: 'Ignoradas',
  closed: 'Fechadas',
  all: 'Todas',
};

const viewHelp: Record<PullView, string> = {
  active: 'PRs abertas que o app acompanha. As ignoradas ficam fora desta lista.',
  queue: 'Na ordem em que vão rodar. A página Fila mostra a execução em andamento.',
  blocked: 'Abertas, mas que não vão rodar agora. A coluna Situação diz o motivo de cada uma.',
  disabled: 'Não rodam sozinhas. “Revisar agora” continua funcionando.',
  ignored: 'Fora da fila e da lista principal. Nada mudou no GitHub. Restaure quando quiser.',
  closed: 'Fechadas ou mescladas. O histórico de revisões continua guardado.',
  all: 'Todas as PRs conhecidas pelo app.',
};

export function PullCell({ row }: { row: Pick<PullRow, 'title' | 'repo' | 'number' | 'branch' | 'draft' | 'labels' | 'merged' | 'open'> }) {
  return (
    <div className="max-w-[52ch] min-w-0">
      <p className="flex items-center gap-1.5">
        <span className="truncate font-medium">{row.title}</span>
        {row.draft && <Badge>Rascunho</Badge>}
        {!row.open && <Badge>{row.merged ? 'Mesclada' : 'Fechada'}</Badge>}
      </p>
      <p className="truncate text-xs text-muted">
        {row.repo}#{row.number}
        {row.branch && <> · {row.branch}</>}
        {row.labels.length > 0 && <> · {row.labels.slice(0, 3).join(', ')}</>}
      </p>
    </div>
  );
}

export function QueueNote({ row }: { row: Pick<PullRow, 'queue'> }) {
  const q = row.queue;
  if (!q) return null;
  if (q.status === 'running') return <p className="text-xs text-brand">revisando agora</p>;
  return (
    <p className="text-xs text-muted">
      {q.position ? `${q.position}º na fila` : 'na fila'}
      {q.manual && ' · manual'}
      {q.notBefore && Date.parse(q.notBefore) > Date.now() && ` · tenta ${relative(q.notBefore)}`}
    </p>
  );
}

export function LastReview({ row }: { row: Pick<PullRow, 'reviewedAt' | 'reviewedBy' | 'reviewedState' | 'newCommits' | 'decision'> }) {
  if (!row.reviewedAt) return <span className="text-xs text-muted">Nunca revisada</span>;
  const state = row.reviewedState ? (githubReviewText[row.reviewedState] ?? row.reviewedState) : null;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="whitespace-nowrap">{time(row.reviewedAt)}</span>
      <span className="text-xs text-muted">
        {row.reviewedBy === 'github' ? 'por você no GitHub' : 'pelo app'}
        {state && ` · ${state}`}
      </span>
      {row.newCommits && (
        <span>
          <Badge tone="warn">Commits novos</Badge>
        </span>
      )}
    </div>
  );
}

export function PullsPage() {
  const { counts, github } = useAppState();
  const { get, set } = useParams();
  const view = (pullViews as readonly string[]).includes(get('view')) ? (get('view') as PullView) : 'active';
  const [repos, setRepos] = useState<string[]>([]);
  const actions = usePullActions();

  useEffect(() => {
    api.options().then((o) => setRepos(o.repos));
  }, []);

  return (
    <>
      <PageHeader
        title="Pull requests"
        description="Todas as PRs que o app encontrou pelos critérios de descoberta, com o motivo de cada uma estar ou não na fila."
        actions={
          <>
            <Button onClick={() => go(['discovery'])}>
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
      <Tabs<PullView> label="Visões das PRs" value={view} onChange={(v) => set({ view: v === 'active' ? undefined : v, page: undefined })} tabs={pullViews.map((v) => ({ value: v, label: viewLabels[v], count: counts[v] }))} />
      <p className="-mt-2 text-sm text-muted">{viewHelp[view]}</p>
      {actions.note}
      <DataTable<PullRow>
        key={view}
        source="pulls"
        rowKey={(r) => r.key}
        fixedFilters={{ view }}
        searchPlaceholder="Buscar por título, repositório, autor, branch ou número"
        filters={[
          { key: 'repo', label: 'Repositório', options: repos.map((r) => ({ value: r, label: r })) },
          { key: 'eligibility', label: 'Situação', options: eligibilityCodes.filter((c) => c !== 'unknown').map((c) => ({ value: c, label: eligibilityText[c] })) },
          { key: 'source', label: 'Origem', options: discoverySources.map((s) => ({ value: s, label: sourceText[s] })) },
          { key: 'priority', label: 'Prioridade', options: [{ value: '1', label: 'Alta' }, { value: '0', label: 'Normal' }, { value: '-1', label: 'Baixa' }] },
          { key: 'state', label: 'Última rodada', options: pullStates.map((s) => ({ value: s, label: pullStateText[s] })) },
          { key: 'decision', label: 'Decisão', options: options(decisionText) },
        ]}
        selectable
        bulkActions={(rows, clear) => actions.bulk(rows, clear, view)}
        onRowClick={(r) => go(['pull', r.key])}
        empty={view === 'ignored' ? 'Nenhuma PR ignorada.' : view === 'queue' ? 'A fila está vazia.' : 'Nenhuma PR por aqui. Ajuste os filtros ou os critérios de descoberta.'}
        columns={[
          {
            key: 'eligibility',
            header: 'Situação',
            sortable: true,
            render: (r) => (
              <div className="flex max-w-[26ch] flex-col gap-0.5">
                <span className="flex flex-wrap gap-1">
                  <EligibilityBadge eligibility={r.eligibility} />
                  {r.priority !== 0 && <PriorityBadge priority={r.priority} />}
                </span>
                <QueueNote row={r} />
              </div>
            ),
          },
          { key: 'title', header: 'Pull request', sortable: true, render: (r) => <PullCell row={r} /> },
          { key: 'author', header: 'Autor', sortable: true, render: (r) => r.author },
          { key: 'sources', header: 'Encontrada por', render: (r) => <SourceList sources={r.sources} /> },
          { key: 'size', header: 'Tamanho', sortable: true, className: 'whitespace-nowrap', render: (r) => <span title={r.changedFiles ? `${r.changedFiles} arquivo(s), ${r.commits ?? '?'} commit(s)` : undefined}>{sizeText(r.additions, r.deletions)}</span> },
          {
            key: 'review',
            header: 'Última revisão',
            render: (r) => (
              <div className="flex flex-col gap-1">
                <LastReview row={r} />
                {r.rounds > 0 && r.state !== 'approved' && r.state !== 'changes' && r.state !== 'commented' && (
                  <span title="Estado da última rodada do app">
                    <PullStateBadge state={r.state} />
                  </span>
                )}
              </div>
            ),
          },
          { key: 'remoteUpdatedAt', header: 'Atualizada', sortable: true, className: 'whitespace-nowrap', render: (r) => time(r.remoteUpdatedAt ?? r.updatedAt) },
          {
            key: 'actions',
            header: '',
            className: 'w-10',
            render: (r) => (
              <div onClick={(e) => e.stopPropagation()}>
                <Menu label={`Ações para ${r.repo}#${r.number}`} items={actions.items(r)} />
              </div>
            ),
          },
        ]}
      />
      {actions.dialog}
    </>
  );
}
