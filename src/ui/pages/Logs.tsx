import type { LogRow } from '../../service/types.ts';
import { Badge, PageHeader } from '../components.tsx';
import { DataTable } from '../DataTable.tsx';
import { time } from '../format.ts';

export function LogsPage() {
  return (
    <>
      <PageHeader title="Registro de atividade" description="O que o serviço fez e os erros que encontrou. Guarda as últimas 5000 entradas." />
      <DataTable<LogRow>
        source="logs"
        rowKey={(r) => r.id}
        defaultPageSize={50}
        searchPlaceholder="Buscar no registro"
        filters={[{ key: 'level', label: 'Nível', options: [{ value: 'info', label: 'Informação' }, { value: 'warn', label: 'Aviso' }, { value: 'error', label: 'Erro' }] }]}
        empty="Nada registrado."
        columns={[
          { key: 'at', header: 'Quando', sortable: true, className: 'whitespace-nowrap', render: (r) => time(r.at) },
          {
            key: 'level',
            header: 'Nível',
            sortable: true,
            render: (r) => <Badge tone={r.level === 'error' ? 'bad' : r.level === 'warn' ? 'warn' : 'neutral'}>{r.level === 'error' ? 'Erro' : r.level === 'warn' ? 'Aviso' : 'Info'}</Badge>,
          },
          { key: 'message', header: 'Mensagem', render: (r) => <span className="break-words">{r.message}</span> },
        ]}
      />
    </>
  );
}
