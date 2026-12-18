import { useEffect, useState } from 'react';
import type { RoundRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { PageHeader } from '../components.tsx';
import { DataTable } from '../DataTable.tsx';
import { decisionText, options, time } from '../format.ts';
import { go } from '../router.ts';
import { DecisionBadge } from '../Status.tsx';
import { PrCell } from './Overview.tsx';

export function PendingPage() {
  const [repos, setRepos] = useState<string[]>([]);
  useEffect(() => {
    api.options().then((o) => setRepos(o.repos));
  }, []);
  return (
    <>
      <PageHeader
        title="Pendentes de você"
        description="Rodadas prontas que aguardam sua aprovação para ir ao GitHub. Abra uma para editar, publicar ou descartar."
      />
      <DataTable<RoundRow>
        source="pending"
        rowKey={(r) => r.id}
        searchPlaceholder="Buscar por título, repositório ou agente"
        filters={[
          { key: 'repo', label: 'Repositório', options: repos.map((r) => ({ value: r, label: r })) },
          { key: 'decision', label: 'Decisão', options: options(decisionText) },
        ]}
        onRowClick={(r) => go(['round', r.id])}
        empty="Nada aguardando você."
        columns={[
          { key: 'title', header: 'Pull request', sortable: true, render: (r) => <PrCell repo={r.repo} number={r.number} title={r.title} /> },
          { key: 'seq', header: 'Rodada', render: (r) => '#' + r.seq },
          { key: 'decision', header: 'Decisão sugerida', sortable: true, render: (r) => <DecisionBadge decision={r.decision} /> },
          { key: 'findings', header: 'Apontamentos', sortable: true, className: 'text-right', render: (r) => r.findings },
          { key: 'agent', header: 'Agente', sortable: true, render: (r) => r.agent },
          { key: 'startedAt', header: 'Revisada', className: 'whitespace-nowrap', sortable: true, render: (r) => time(r.startedAt) },
        ]}
      />
    </>
  );
}
