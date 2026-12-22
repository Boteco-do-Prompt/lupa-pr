import { Send, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RoundRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, ConfirmDialog, PageHeader, useBusy } from '../components.tsx';
import { DataTable } from '../DataTable.tsx';
import { decisionText, options, scopeText, time } from '../format.ts';
import { go } from '../router.ts';
import { DecisionBadge } from '../Status.tsx';
import { PrCell } from './Overview.tsx';

type Bulk = { action: 'publish' | 'discard'; rows: RoundRow[]; clear: () => void };

export function PendingPage() {
  const [repos, setRepos] = useState<string[]>([]);
  const [bulk, setBulk] = useState<Bulk | null>(null);
  const { busy, run, note, setMessage } = useBusy();
  useEffect(() => {
    api.options().then((o) => setRepos(o.repos));
  }, []);

  const execute = ({ action, rows, clear }: Bulk) =>
    run(async () => {
      const failures: string[] = [];
      for (const row of rows) {
        try {
          await (action === 'publish' ? api.publish(row.id) : api.discard(row.id));
        } catch (error) {
          failures.push(`${row.repo}#${row.number}: ${(error as Error).message}`);
        }
      }
      clear();
      const done = rows.length - failures.length;
      const verb = action === 'publish' ? 'publicada(s)' : 'descartada(s)';
      setMessage({ text: failures.length ? `${done} de ${rows.length} rodada(s) ${verb}. Falharam: ${failures.slice(0, 3).join('; ')}` : `${done} rodada(s) ${verb}.`, error: done === 0 && failures.length > 0 });
    });

  const outdated = bulk?.rows.filter((r) => r.outdated).length ?? 0;

  return (
    <>
      <PageHeader
        title="Pendentes de você"
        description="Rodadas prontas que esperam sua aprovação para ir ao GitHub. Abra uma para editar, ou selecione várias para publicar ou descartar de uma vez."
      />
      {note}
      <DataTable<RoundRow>
        source="pending"
        rowKey={(r) => r.id}
        searchPlaceholder="Buscar por título, repositório ou agente"
        filters={[
          { key: 'repo', label: 'Repositório', options: repos.map((r) => ({ value: r, label: r })) },
          { key: 'decision', label: 'Decisão', options: options(decisionText) },
        ]}
        selectable
        bulkActions={(rows, clear) => (
          <>
            <Button size="sm" variant="primary" disabled={busy} onClick={() => setBulk({ action: 'publish', rows, clear })}>
              <Send className="size-4" />
              Publicar
            </Button>
            <Button size="sm" variant="danger" disabled={busy} onClick={() => setBulk({ action: 'discard', rows, clear })}>
              <XCircle className="size-4" />
              Descartar
            </Button>
            <Button size="sm" variant="ghost" onClick={clear}>
              Limpar seleção
            </Button>
          </>
        )}
        onRowClick={(r) => go(['round', r.id])}
        empty="Nada esperando por você."
        columns={[
          { key: 'title', header: 'Pull request', sortable: true, render: (r) => <PrCell repo={r.repo} number={r.number} title={r.title} /> },
          {
            key: 'seq',
            header: 'Rodada',
            render: (r) => (
              <span className="flex items-center gap-1">
                #{r.seq}
                {r.outdated && <Badge tone="warn">commit antigo</Badge>}
              </span>
            ),
          },
          { key: 'scope', header: 'Escopo', render: (r) => <span className="text-xs">{scopeText[r.scope]}</span> },
          { key: 'decision', header: 'Decisão sugerida', sortable: true, render: (r) => <DecisionBadge decision={r.decision} /> },
          { key: 'findings', header: 'Apontamentos', sortable: true, className: 'text-right', render: (r) => r.findings },
          { key: 'agent', header: 'Agente', sortable: true, render: (r) => r.agent },
          { key: 'startedAt', header: 'Revisada', className: 'whitespace-nowrap', sortable: true, render: (r) => time(r.startedAt) },
        ]}
      />
      {bulk && (
        <ConfirmDialog
          open
          danger={bulk.action === 'discard'}
          title={bulk.action === 'publish' ? `Publicar ${bulk.rows.length} rodada(s) no GitHub?` : `Descartar ${bulk.rows.length} rodada(s)?`}
          confirmLabel={bulk.action === 'publish' ? 'Publicar' : 'Descartar'}
          onCancel={() => setBulk(null)}
          onConfirm={() => {
            const chosen = bulk;
            setBulk(null);
            void execute(chosen);
          }}
        >
          {bulk.action === 'publish' ? (
            <>
              Cada revisão vai em seu nome, com a decisão sugerida de cada uma (aprovar, pedir mudanças ou comentar).
              {outdated > 0 && ` ${outdated} delas foi feita num commit antigo; o GitHub mostra a revisão nesse commit.`}
            </>
          ) : (
            'Nada será publicado. Essas PRs só voltam a ser revisadas sozinhas quando houver mudança nova, ou com “Revisar agora”.'
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
