import { useEffect, useState } from 'react';
import { pullStates, type PullRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, PageHeader } from '../components.tsx';
import { DataTable } from '../DataTable.tsx';
import { decisionText, options, pullStateText, time } from '../format.ts';
import { go } from '../router.ts';
import { DecisionBadge, PullStateBadge } from '../Status.tsx';
import { PrCell } from './Overview.tsx';

export function PullsPage() {
  const [repos, setRepos] = useState<string[]>([]);
  useEffect(() => {
    api.options().then((o) => setRepos(o.repos));
  }, []);
  return (
    <>
      <PageHeader title="Pull requests" description="Uma linha por PR, com o estado da última rodada. Abra uma PR para ver todas as rodadas." />
      <DataTable<PullRow>
        source="pulls"
        rowKey={(r) => r.key}
        searchPlaceholder="Buscar por título, repositório, autor ou número"
        filters={[
          { key: 'repo', label: 'Repositório', options: repos.map((r) => ({ value: r, label: r })) },
          { key: 'state', label: 'Estado', options: pullStates.map((s) => ({ value: s, label: pullStateText[s] })) },
          { key: 'decision', label: 'Decisão', options: options(decisionText) },
        ]}
        onRowClick={(r) => go(['pull', r.key])}
        empty="Nenhuma PR encontrada."
        columns={[
          { key: 'state', header: 'Estado', sortable: true, render: (r) => <PullStateBadge state={r.state} /> },
          { key: 'title', header: 'Pull request', sortable: true, render: (r) => <PrCell repo={r.repo} number={r.number} title={r.title} /> },
          { key: 'author', header: 'Autor', sortable: true, render: (r) => r.author },
          { key: 'decision', header: 'Última decisão', render: (r) => <DecisionBadge decision={r.decision} /> },
          { key: 'rounds', header: 'Rodadas', sortable: true, className: 'text-right', render: (r) => r.rounds },
          { key: 'ignored', header: '', render: (r) => (r.ignored ? <Badge tone="warn">Ignorada</Badge> : null) },
          { key: 'updatedAt', header: 'Atualizada', className: 'whitespace-nowrap', sortable: true, render: (r) => time(r.updatedAt) },
        ]}
      />
    </>
  );
}
