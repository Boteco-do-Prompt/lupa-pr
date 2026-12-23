import { RefreshCw, Send, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { Decision, RoundRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, ConfirmDialog, PageHeader, summarizeResults, useBusy } from '../components.tsx';
import { DataTable, type Filter } from '../DataTable.tsx';
import { count, decisionText, options, relative, time } from '../format.ts';
import { PrCell } from '../PrCell.tsx';
import { go, href } from '../router.ts';
import { DecisionBadge } from '../Status.tsx';

type Bulk = { action: 'publish' | 'discard'; rows: RoundRow[]; clear: () => void };

const filters: Filter[] = [
  { key: 'decision', label: 'Decisão', options: options(decisionText) },
  { key: 'repo', label: 'Repositório' },
  { key: 'agent', label: 'Agente' },
];

const unconfirmed = (r: RoundRow) => r.delivery?.phase === 'posting';
const publishable = (r: RoundRow) => unconfirmed(r) || (!r.outdated && !r.closed);

function outdatedText({ updating }: RoundRow) {
  if (updating === 'running') return 'atualizando agora';
  return updating ? 'tem commits novos, atualização na fila' : 'tem commits novos';
}

function progressText({ delivery }: RoundRow) {
  if (!delivery) return null;
  if (delivery.phase === 'posting') return 'envio sem confirmação';
  if (delivery.phase === 'replies') return 'faltam respostas';
  return 'o app tenta publicar sozinho';
}

export function PendingPage() {
  const [bulk, setBulk] = useState<Bulk | null>(null);
  const { busy, run, note, setMessage } = useBusy();

  const execute = ({ action, rows, clear }: Bulk) =>
    run(async () => {
      const failures: string[] = [];
      for (const row of rows) {
        try {
          await (action === 'publish' ? api.publish(row.id) : api.discard(row.id));
        } catch (error) {
          failures.push(`${row.prKey}: ${(error as Error).message}`);
        }
      }
      clear();
      const done = rows.length - failures.length;
      const result = action === 'publish' ? count(done, 'revisão publicada', 'revisões publicadas') : count(done, 'revisão descartada', 'revisões descartadas');
      setMessage({ text: failures.length ? `${result}. Não foi possível em ${failures.length}: ${failures.slice(0, 3).join('; ')}` : `${result}.`, error: done === 0 && failures.length > 0 });
    });

  const summary = (Object.keys(decisionText) as Decision[])
    .map((d) => ({ d, n: bulk?.rows.filter((r) => r.decision === d).length ?? 0 }))
    .filter((x) => x.n)
    .map((x) => `${x.n} com “${decisionText[x.d]}”`)
    .join(', ');

  return (
    <>
      <PageHeader title="Pendentes de você" description="Revisões prontas que só vão para o GitHub com a sua aprovação. Abra uma para conferir e ajustar, ou selecione várias." />
      {note}
      <DataTable<RoundRow>
        source="pending"
        rowKey={(r) => r.id}
        rowLabel={(r) => r.prKey}
        searchPlaceholder="Buscar título, repositório ou número"
        filters={filters}
        selectable
        bulkActions={(rows, clear) => {
          const ready = rows.filter(publishable);
          const stale = rows.filter((r) => r.outdated && !r.closed);
          return (
            <>
              <Button size="sm" variant="primary" disabled={busy || !ready.length} title={ready.length ? undefined : 'As selecionadas não podem mais ser publicadas.'} onClick={() => setBulk({ action: 'publish', rows: ready, clear })}>
                <Send className="size-4" />
                Publicar {ready.length > 0 && ready.length < rows.length ? ready.length : ''}
              </Button>
              {stale.length > 0 && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const results = await api.pullAction(
                        stale.map((r) => r.prKey),
                        'review',
                      );
                      clear();
                      setMessage({ text: summarizeResults(results, 'Adicionadas à fila'), error: results.every((r) => !r.ok) });
                    })
                  }
                >
                  <RefreshCw className="size-4" />
                  Atualizar {stale.length < rows.length ? stale.length : ''}
                </Button>
              )}
              <Button size="sm" variant="danger" disabled={busy} onClick={() => setBulk({ action: 'discard', rows, clear })}>
                <XCircle className="size-4" />
                Descartar
              </Button>
              <Button size="sm" variant="ghost" onClick={clear}>
                Limpar seleção
              </Button>
            </>
          );
        }}
        onRowClick={(r) => go(['round', r.id])}
        empty="Nada esperando por você."
        columns={[
          {
            key: 'title',
            header: 'Pull request',
            sortable: true,
            sortFirst: 'asc',
            className: 'w-full max-w-0 min-w-64',
            render: (r) => <PrCell title={r.title} repo={r.repo} number={r.number} to={href(['round', r.id])} />,
          },
          {
            key: 'decision',
            header: 'Decisão sugerida',
            sortable: true,
            render: (r) => (
              <div className="flex flex-col items-start gap-0.5">
                <DecisionBadge decision={r.decision} />
                {r.closed ? <span className="text-xs text-muted">PR encerrada</span> : r.outdated && <span className="text-xs text-warn">{outdatedText(r)}</span>}
                {r.delivery && <span className={`text-xs ${unconfirmed(r) ? 'text-warn' : 'text-muted'}`}>{progressText(r)}</span>}
              </div>
            ),
          },
          { key: 'findings', header: 'Apontamentos', sortable: true, className: 'text-right tabular-nums', render: (r) => r.findings },
          { key: 'agent', header: 'Agente', sortable: true, sortFirst: 'asc', className: 'hidden whitespace-nowrap @4xl:table-cell', render: (r) => r.agent || '—' },
          { key: 'startedAt', header: 'Revisada', className: 'hidden whitespace-nowrap text-muted @2xl:table-cell', sortable: true, render: (r) => <span title={time(r.startedAt)}>{relative(r.startedAt)}</span> },
        ]}
      />
      {bulk && (
        <ConfirmDialog
          open
          danger={bulk.action === 'discard'}
          title={bulk.action === 'publish' ? `Publicar ${count(bulk.rows.length, 'revisão', 'revisões')} no GitHub?` : `Descartar ${count(bulk.rows.length, 'revisão', 'revisões')}?`}
          confirmLabel={bulk.action === 'publish' ? 'Publicar' : 'Descartar'}
          onCancel={() => setBulk(null)}
          onConfirm={() => {
            const chosen = bulk;
            setBulk(null);
            void execute(chosen);
          }}
        >
          {bulk.action === 'publish' ? `Vão em seu nome: ${summary}.` : 'Nada será publicado. Essas PRs só voltam a ser revisadas sozinhas quando o código mudar, ou se você pedir.'}
        </ConfirmDialog>
      )}
    </>
  );
}
