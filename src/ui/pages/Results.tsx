import type { AgentUsageRow, FocusResultRow, OutcomeCounts } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Card, Loading, LoadError, PageHeader, Select, useLoad } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable, type Column } from '../DataTable.tsx';
import { count, percent, tokens } from '../format.ts';
import { href, useParams } from '../router.ts';

type Period = '30' | '90' | '0';

const periods: { value: Period; label: string }[] = [
  { value: '30', label: 'Últimos 30 dias' },
  { value: '90', label: 'Últimos 90 dias' },
  { value: '0', label: 'Desde o início' },
];

const MIN_SAMPLE = 5;
const LOW_USE = 0.6;

const used = (c: OutcomeCounts) => c.total - c.dismissed - c.removed;
const plain = (n: number) => n.toLocaleString('pt-BR');

function Use({ counts }: { counts: OutcomeCounts }) {
  if (counts.total < MIN_SAMPLE) return <span className="whitespace-nowrap text-muted">poucos dados</span>;
  return <Badge tone={used(counts) / counts.total < LOW_USE ? 'warn' : 'ok'}>{percent(used(counts), counts.total)}</Badge>;
}

const number = (key: keyof OutcomeCounts, header: string): Column<FocusResultRow> => ({ key, header, className: 'text-right tabular-nums', render: (r) => plain(r[key]) });

const focusColumns: Column<FocusResultRow>[] = [
  { key: 'name', header: 'Foco', className: 'w-full', render: (r) => r.name },
  number('total', 'Apontamentos'),
  number('fixed', 'Corrigidos'),
  number('open', 'Sem desfecho'),
  number('dismissed', 'Motivo aceito'),
  number('removed', 'Removidos'),
  { key: 'use', header: 'Aproveitamento', className: 'text-right', render: (r) => <Use counts={r} /> },
];

const agentColumns: Column<AgentUsageRow>[] = [
  {
    key: 'agent',
    header: 'Agente',
    className: 'w-full',
    render: (r) => (
      <>
        {r.agent}
        {r.model && <span className="text-muted"> ({r.model})</span>}
      </>
    ),
  },
  { key: 'calls', header: 'Chamadas', className: 'text-right tabular-nums', render: (r) => plain(r.calls) },
  { key: 'failures', header: 'Falhas', className: 'text-right tabular-nums', render: (r) => plain(r.failures) },
  { key: 'tokens', header: 'Total', className: 'text-right whitespace-nowrap tabular-nums', render: (r) => (r.measured ? tokens(r.tokens) : 'não informado') },
  { key: 'average', header: 'Por chamada', className: 'text-right whitespace-nowrap tabular-nums', render: (r) => (r.measured ? tokens(r.tokens / r.measured) : '—') },
];

export function ResultsPage() {
  const { version } = useAppState();
  const { get, set } = useParams('');
  const period = periods.find((p) => p.value === get('days'))?.value ?? '90';
  const { data, error, reload } = useLoad(() => api.results(Number(period)), [period, version]);
  return (
    <>
      <PageHeader
        title="Resultados"
        description="O que aconteceu com os apontamentos e quanto os agentes consumiram. Ajuda a decidir quais focos manter."
        actions={<Select<Period> label="Período" value={period} onChange={(days) => set({ days })} options={periods} />}
      />
      {error && !data && (
        <Card>
          <LoadError message={error} onRetry={reload} />
        </Card>
      )}
      {!data && !error && <Loading />}
      {data && (
        <>
          <DataTable<FocusResultRow>
            title="Apontamentos por foco"
            prefix="r_"
            source={{ rows: data.focuses }}
            rowKey={(r) => r.slug ?? ''}
            columns={focusColumns}
            empty="Nenhum apontamento publicado ou removido neste período."
          />
          <div className="flex max-w-[90ch] flex-col gap-1 text-sm text-muted">
            {data.total > 0 && (
              <p>
                {count(data.total, 'apontamento', 'apontamentos')} no período: {plain(data.fixed)} deixaram de aparecer depois de uma mudança no arquivo, {plain(data.dismissed)} tiveram o motivo do autor aceito, {plain(data.removed)} você
                removeu e {plain(data.edited)} você editou antes de publicar.
              </p>
            )}
            <p>
              Aproveitamento é a parte que não foi removida nem dispensada, a partir de {MIN_SAMPLE} apontamentos. Se um foco ficar baixo, ajuste o prompt dele ou desligue-o em{' '}
              <a className="rounded text-brand hover:underline" href={href(['prompts'])}>
                Prompts
              </a>
              .
            </p>
          </div>
          <DataTable<AgentUsageRow>
            title="Consumo por agente"
            prefix="a_"
            source={{ rows: data.agents }}
            rowKey={(r) => `${r.agent}/${r.model}`}
            columns={agentColumns}
            empty="Nenhuma rodada neste período."
          />
          <p className="max-w-[90ch] text-sm text-muted">
            Os tokens somam o que o agente leu e escreveu, como o próprio programa informa. Rodadas mais antigas podem não ter o número. O peso na sua cota depende do plano.
          </p>
        </>
      )}
    </>
  );
}
