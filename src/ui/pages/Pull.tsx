import { ExternalLink, Eye, EyeOff, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { roundStatuses, type PullRow, type RoundRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, Card, useBusy } from '../components.tsx';
import { useAppState, useCrumbs } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { decisionText, duration, options, roundStatusText, time } from '../format.ts';
import { go, href } from '../router.ts';
import { DecisionBadge, PullStateBadge, RoundStatusBadge } from '../Status.tsx';

export function PullPage({ prKey }: { prKey: string }) {
  const { version } = useAppState();
  const [pull, setPull] = useState<PullRow | null | undefined>(undefined);
  const { busy, run, note } = useBusy();
  useCrumbs([{ label: 'Revisão' }, { label: 'Pull requests', href: href(['pulls']) }, { label: prKey }]);

  useEffect(() => {
    api.pull(prKey).then(setPull);
  }, [prKey, version]);

  if (pull === undefined) return <p className="text-muted">Carregando…</p>;
  if (pull === null) return <p>PR não encontrada.</p>;

  return (
    <>
      <Card className="p-5">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">
              {pull.repo}#{pull.number} · por {pull.author} · atualizada {time(pull.updatedAt)}
            </p>
            <h1 className="mt-1 text-xl font-semibold">{pull.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <PullStateBadge state={pull.state} />
              <DecisionBadge decision={pull.decision} />
              <span className="text-xs text-muted">{pull.rounds} rodada(s)</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => api.openUrl(pull.url)}>
              <ExternalLink className="size-4" />
              Abrir no GitHub
            </Button>
            <Button disabled={busy || pull.state === 'reviewing'} onClick={() => run(() => api.rerun(pull.repo, pull.number), 'Nova rodada adicionada à fila.')}>
              <RefreshCw className="size-4" />
              Revisar de novo
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => run(() => api.ignore(pull.key, !pull.ignored), pull.ignored ? 'A PR volta a ser revisada automaticamente.' : 'A PR não será mais revisada automaticamente.')}
            >
              {pull.ignored ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
              {pull.ignored ? 'Voltar a revisar' : 'Ignorar PR'}
            </Button>
          </div>
        </div>
        {note && <div className="mt-3">{note}</div>}
      </Card>
      <DataTable<RoundRow>
        title="Rodadas de revisão"
        source="rounds"
        prefix="r_"
        fixedFilters={{ pr: pull.key }}
        defaultPageSize={10}
        rowKey={(r) => r.id}
        filters={[
          { key: 'status', label: 'Estado', options: roundStatuses.map((s) => ({ value: s, label: roundStatusText[s] })) },
          { key: 'decision', label: 'Decisão', options: options(decisionText) },
        ]}
        onRowClick={(r) => go(['round', r.id])}
        empty="Esta PR ainda não foi revisada."
        columns={[
          { key: 'seq', header: 'Rodada', sortable: true, render: (r) => <span className="font-medium">#{r.seq}</span> },
          { key: 'status', header: 'Estado', sortable: true, render: (r) => <RoundStatusBadge status={r.status} /> },
          { key: 'decision', header: 'Decisão', sortable: true, render: (r) => <DecisionBadge decision={r.decision} /> },
          { key: 'headSha', header: 'Commit', render: (r) => <code className="text-xs">{r.headSha.slice(0, 7)}</code> },
          { key: 'agent', header: 'Agente', sortable: true, render: (r) => r.agent || '—' },
          { key: 'findings', header: 'Apontamentos', sortable: true, className: 'text-right', render: (r) => r.findings },
          { key: 'durationMs', header: 'Duração', className: 'whitespace-nowrap', sortable: true, render: (r) => duration(r.durationMs) },
          { key: 'startedAt', header: 'Início', className: 'whitespace-nowrap', sortable: true, render: (r) => time(r.startedAt) },
          { key: 'error', header: 'Observação', render: (r) => <span className="line-clamp-1 max-w-[40ch] text-xs text-muted">{r.error ?? (r.publishedAt ? 'publicada ' + time(r.publishedAt) : '')}</span> },
        ]}
      />
    </>
  );
}
