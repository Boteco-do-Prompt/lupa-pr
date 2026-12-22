import type { LogRow } from '../../service/types.ts';
import { Badge, PageHeader } from '../components.tsx';
import { DataTable, type Filter } from '../DataTable.tsx';
import { time } from '../format.ts';

const filters: Filter[] = [
  {
    key: 'level',
    label: 'Nível',
    options: [
      { value: 'error', label: 'Erro' },
      { value: 'warn', label: 'Aviso' },
      { value: 'info', label: 'Informação' },
    ],
  },
];

function Level({ level }: { level: string }) {
  if (level === 'error') return <Badge tone="bad">Erro</Badge>;
  if (level === 'warn') return <Badge tone="warn">Aviso</Badge>;
  return <span className="text-xs text-muted">Informação</span>;
}

export function LogsPage() {
  return (
    <>
      <PageHeader title="Registro de atividade" description="O que o app fez e os erros que encontrou. Guarda as últimas 5 mil linhas." />
      <DataTable<LogRow>
        source="logs"
        rowKey={(r) => r.id}
        defaultPageSize={50}
        searchPlaceholder="Buscar no registro"
        filters={filters}
        empty="Nada registrado."
        columns={[
          { key: 'at', header: 'Quando', sortable: true, className: 'align-top! whitespace-nowrap text-muted tabular-nums', render: (r) => time(r.at) },
          { key: 'level', header: 'Nível', sortable: true, className: 'align-top!', render: (r) => <Level level={r.level} /> },
          { key: 'message', header: 'Mensagem', className: 'w-full', render: (r) => <span className="wrap-anywhere">{r.message}</span> },
        ]}
      />
    </>
  );
}
