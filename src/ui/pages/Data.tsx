import { FolderOpen } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import type { DataScope, DataStats, StorageInfo } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, Card, Check, ConfirmDialog, CopyButton, Field, inputClass, LoadError, Loading, NumberField, PageHeader, Row, Section, useBusy, useLoad } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { bytes, count } from '../format.ts';
import { href } from '../router.ts';

type Scope = Exclude<DataScope, 'queue'>;
type Plan = { title: string; button: string; removes: string[]; keeps: string[]; recover: string; danger?: boolean };

const FACTORY_PHRASE = 'apagar tudo';
const DEFAULT_DAYS = 30;
const MAX_DAYS = 3650;

const published = 'O que já foi publicado continua no GitHub, e o app não revisa de novo sozinho os commits que já analisou.';

const plans: Record<Scope, Plan> = {
  cache: { title: '', button: 'Limpar cache', removes: [], keeps: [], recover: '' },
  'old-rounds': {
    title: 'Apagar as revisões antigas?',
    button: 'Apagar antigas',
    removes: ['as rodadas mais antigas que o prazo, com apontamentos e etapas'],
    keeps: ['as rodadas recentes', 'a lista de PRs e as suas escolhas em cada uma', 'a memória do que já foi publicado, para não repetir comentários'],
    recover: `Não dá para desfazer. ${published}`,
  },
  history: {
    title: 'Apagar todo o histórico de revisões?',
    button: 'Apagar histórico',
    removes: ['todas as rodadas, apontamentos e etapas', 'as revisões pendentes de você, ainda não publicadas', 'o que ainda não começou na fila'],
    keeps: ['a lista de PRs e as suas escolhas em cada uma', 'configurações, prompts e repositórios'],
    recover: `Não dá para desfazer. ${published}`,
    danger: true,
  },
  logs: {
    title: 'Limpar o registro de atividade?',
    button: 'Limpar registro',
    removes: ['todas as linhas do registro'],
    keeps: ['todo o resto'],
    recover: 'Não dá para desfazer. O registro só serve para entender o que o app fez.',
  },
  synced: {
    title: 'Montar a lista de PRs do zero?',
    button: 'Montar do zero',
    removes: ['a cópia local das PRs que nunca foram revisadas', 'as suas revisões lidas do GitHub', 'os repositórios em que você não mexeu'],
    keeps: ['o histórico de rodadas', 'PRs ignoradas, com prioridade ou com automação desligada', 'configurações'],
    recover: 'Volta sozinho: a próxima sincronização lê tudo de novo do GitHub.',
  },
  settings: {
    title: 'Restaurar as configurações de fábrica?',
    button: 'Restaurar padrão',
    removes: ['critérios de descoberta, regras, agenda, agentes e aparência, que voltam ao padrão'],
    keeps: ['a pausa, a conexão com o GitHub e o início com o sistema', 'histórico, PRs, prompts e focos'],
    recover: 'Não dá para desfazer: as escolhas atuais não ficam guardadas.',
    danger: true,
  },
  factory: {
    title: 'Apagar tudo e recomeçar?',
    button: 'Apagar tudo',
    removes: ['PRs, histórico, fila e registro', 'prompts e focos que você criou', 'repositórios, agentes e configurações', 'cache e atualizações baixadas'],
    keeps: ['tudo o que está no GitHub', 'o login do gh e dos agentes', 'a opção de iniciar com o sistema'],
    recover: 'Não dá para desfazer. O serviço fica pausado até você retomar, para nada ser revisado sem você pedir.',
    danger: true,
  },
};

type Kind = { id: string; name: string; detail: ReactNode; size: number | null; after: string; scope?: Scope; link?: { label: string; to: string } };

function kindsOf(stats: DataStats, storage: StorageInfo): Kind[] {
  const size = stats.groupBytes;
  const kinds: Kind[] = [
    {
      id: 'history',
      name: 'Histórico de revisões',
      detail: `${count(stats.rounds, 'rodada', 'rodadas')} e ${count(stats.findings, 'apontamento', 'apontamentos')}`,
      size: size?.history ?? null,
      after: 'Não volta',
      scope: stats.rounds ? 'old-rounds' : undefined,
    },
    {
      id: 'pulls',
      name: 'Cópia do GitHub',
      detail: `${count(stats.pulls, 'PR', 'PRs')}, ${count(stats.repos, 'repositório', 'repositórios')} e ${count(stats.githubReviews, 'revisão sua', 'revisões suas')}`,
      size: size?.pulls ?? null,
      after: 'Volta na próxima sincronização',
      scope: 'synced',
    },
    {
      id: 'cache',
      name: 'Cache',
      detail: `Arquivos da janela, detecção dos agentes e ${count(stats.snapshots, 'comparação de commits', 'comparações de commits')}`,
      size: (size?.snapshots ?? 0) + (storage.windowBytes ?? 0),
      after: 'Volta sozinho',
      scope: 'cache',
    },
    { id: 'log', name: 'Registro de atividade', detail: count(stats.logs, 'linha', 'linhas'), size: size?.log ?? null, after: 'Não volta', scope: stats.logs ? 'logs' : undefined },
    {
      id: 'prompts',
      name: 'Prompts e focos',
      detail: `${count(stats.customPrompts, 'prompt seu', 'prompts seus')} e ${count(stats.promptVersions, 'versão guardada', 'versões guardadas')}`,
      size: size?.prompts ?? null,
      after: 'Não volta',
      link: { label: 'Ver prompts', to: href(['prompts']) },
    },
    { id: 'settings', name: 'Configurações', detail: 'Automação, agentes e aparência', size: size?.settings ?? null, after: 'Não volta' },
  ];
  if (storage.updatesBytes) kinds.push({ id: 'updates', name: 'Atualização baixada', detail: 'Sai sozinha depois de instalada', size: storage.updatesBytes, after: 'Baixa de novo' });
  return kinds.sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
}

function Size({ value, total }: { value: number | null; total: number }) {
  const share = value && total ? value / total : 0;
  return (
    <span className="flex items-center gap-3">
      <span aria-hidden className="hidden h-1.5 w-24 overflow-hidden rounded-r-sm bg-brand/10 @2xl:block @5xl:w-40">
        {share > 0 && <span className="block h-full rounded-r-sm bg-brand" style={{ width: `max(${share * 100}%, 2px)` }} />}
      </span>
      <span className="w-16 text-right whitespace-nowrap tabular-nums" title={value === null ? undefined : `${Math.round(share * 100)}% do total`}>
        {bytes(value)}
      </span>
    </span>
  );
}

function Summary({ stats, storage, onError }: { stats: DataStats; storage: StorageInfo; onError: (message: string) => void }) {
  const database = stats.bytes + stats.walBytes;
  const total = database + (storage.windowBytes ?? 0) + (storage.updatesBytes ?? 0);
  const parts = [
    ['Banco de dados', database],
    ['Arquivos da janela', storage.windowBytes],
    ['Atualizações', storage.updatesBytes],
  ] as const;
  return (
    <Card>
      <div className="flex flex-wrap items-end gap-x-10 gap-y-3 p-5">
        <div>
          <p className="text-sm text-muted">Espaço em uso</p>
          <p className="text-3xl font-semibold whitespace-nowrap">{bytes(total)}</p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2 pb-1">
          {parts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-sm font-medium tabular-nums">{bytes(value)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-5 py-3 text-sm">
        <span className="text-muted">Pasta</span>
        <code className="min-w-40 flex-1 truncate text-xs" title={storage.dbFile}>
          {storage.dataDir}
        </code>
        <span className="flex gap-2">
          <CopyButton size="sm" text={storage.dataDir}>
            Copiar
          </CopyButton>
          <Button size="sm" onClick={() => api.openDataDir().catch((e: Error) => onError(e.message))}>
            <FolderOpen className="size-4" />
            Abrir pasta
          </Button>
        </span>
      </div>
    </Card>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="font-medium text-fg">{title}</p>
      <ul className="list-disc pl-5">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

type Options = { days: number; forgetPosted: boolean; includeRepoSettings: boolean };

function ClearDialog({ scope, onCancel, onConfirm }: { scope: Scope; onCancel: () => void; onConfirm: (options: Options) => void }) {
  const { status } = useAppState();
  const [options, setOptions] = useState<Options>({ days: DEFAULT_DAYS, forgetPosted: false, includeRepoSettings: false });
  const [phrase, setPhrase] = useState('');
  const { data: affected } = useLoad(() => (scope === 'old-rounds' ? api.oldRounds(options.days) : Promise.resolve(null)), [scope, options.days]);
  const plan = plans[scope];
  const set = (changes: Partial<Options>) => setOptions((o) => ({ ...o, ...changes }));
  const removes = [...plan.removes, options.forgetPosted && 'a memória do que já foi publicado', options.includeRepoSettings && 'as regras próprias de cada repositório'].filter((x): x is string => !!x);
  const keeps = [
    ...plan.keeps,
    scope === 'history' && !options.forgetPosted && 'a memória do que já foi publicado, para não repetir comentários',
    scope === 'settings' && !options.includeRepoSettings && 'as regras próprias de cada repositório',
  ].filter((x): x is string => !!x);
  const cancels = scope === 'history' || scope === 'factory';
  return (
    <ConfirmDialog
      open
      danger={plan.danger || scope === 'old-rounds'}
      title={plan.title}
      confirmLabel={scope === 'old-rounds' && affected ? `Apagar ${count(affected, 'rodada', 'rodadas')}` : plan.button}
      confirmDisabled={(scope === 'factory' && phrase.trim().toLowerCase() !== FACTORY_PHRASE) || (scope === 'old-rounds' && !affected)}
      onCancel={onCancel}
      onConfirm={() => onConfirm(options)}
    >
      <div className="flex flex-col gap-3">
        {scope === 'old-rounds' && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-fg">
            <label htmlFor="days">Com mais de</label>
            <NumberField id="days" min={1} max={MAX_DAYS} unit="dias" value={options.days} onChange={(days) => set({ days })} />
            <span role="status" className="text-muted">
              {affected === null ? '' : affected ? count(affected, 'rodada', 'rodadas') : 'Nenhuma rodada é tão antiga.'}
            </span>
          </div>
        )}
        <List title="Apaga" items={removes} />
        <List title="Mantém" items={keeps} />
        <p>{plan.recover}</p>
        {status.current && <p className="font-medium text-warn">{cancels ? `A revisão de ${status.current}, em andamento, é cancelada.` : `Espera a revisão de ${status.current} terminar.`}</p>}
        {scope === 'history' && <Check checked={options.forgetPosted} onChange={(forgetPosted) => set({ forgetPosted })} label="Esquecer também o que já foi publicado (pode repetir comentários em PRs abertas)" />}
        {scope === 'settings' && <Check checked={options.includeRepoSettings} onChange={(includeRepoSettings) => set({ includeRepoSettings })} label="Apagar também as regras próprias de cada repositório" />}
        {scope === 'factory' && (
          <Field label={`Para confirmar, digite “${FACTORY_PHRASE}”`} htmlFor="phrase">
            <input id="phrase" className={inputClass} value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" />
          </Field>
        )}
      </div>
    </ConfirmDialog>
  );
}

export function DataPage() {
  const { version, update } = useAppState();
  const [cleaned, setCleaned] = useState(0);
  const [asking, setAsking] = useState<Scope | null>(null);
  const { busy, run, note, setMessage } = useBusy();
  const stats = useLoad(() => api.stats(), [version, cleaned]);
  const storage = useLoad(() => api.storageInfo(), [cleaned, update?.state]);
  const source = useMemo(() => (stats.data && storage.data ? { rows: kindsOf(stats.data, storage.data) } : null), [stats.data, storage.data]);
  const total = stats.data && storage.data ? stats.data.bytes + stats.data.walBytes + (storage.data.windowBytes ?? 0) + (storage.data.updatesBytes ?? 0) : 0;
  const error = stats.error ?? storage.error;

  const clear = (scope: Scope, options?: Options) => {
    setAsking(null);
    void run(async () => {
      const result = await api.clearData(scope, options);
      setCleaned((n) => n + 1);
      setMessage({ text: result.message, error: false });
    });
  };
  const start = (scope: Scope) => (scope === 'cache' ? clear(scope) : setAsking(scope));

  return (
    <>
      <PageHeader title="Dados locais" description="Tudo o que o app guarda fica nesta máquina. Limpar aqui nunca apaga nada no GitHub nem desinstala os agentes." />
      {note}
      {error && !source ? (
        <Card>
          <LoadError message={error} onRetry={() => [stats, storage].forEach((s) => s.reload())} />
        </Card>
      ) : !source ? (
        <Loading label="Medindo o espaço em uso…" />
      ) : (
        <>
          <Summary stats={stats.data!} storage={storage.data!} onError={(text) => setMessage({ text, error: true })} />
          <DataTable<Kind>
            title="O que está guardado"
            source={source}
            prefix="d_"
            rowKey={(k) => k.id}
            columns={[
              {
                key: 'name',
                header: 'Dados',
                className: 'w-full max-w-0 min-w-48',
                render: (k) => (
                  <div className="min-w-0">
                    <span className="font-medium">{k.name}</span>
                    <span className="block text-xs text-muted">{k.detail}</span>
                    <span className="block text-xs text-muted @4xl:hidden">Se apagar: {k.after.charAt(0).toLowerCase() + k.after.slice(1)}</span>
                  </div>
                ),
              },
              { key: 'size', header: 'Tamanho', render: (k) => <Size value={k.size} total={total} /> },
              { key: 'after', header: 'Se apagar', className: 'hidden whitespace-nowrap text-muted @4xl:table-cell', render: (k) => k.after },
              {
                key: 'actions',
                header: '',
                className: 'text-right whitespace-nowrap',
                render: (k) =>
                  k.scope ? (
                    <Button size="sm" disabled={busy} onClick={() => start(k.scope!)}>
                      {plans[k.scope].button}
                    </Button>
                  ) : (
                    k.link && (
                      <a className="rounded px-1 text-sm font-medium text-brand hover:underline" href={k.link.to}>
                        {k.link.label}
                      </a>
                    )
                  ),
              },
            ]}
          />
          <Section title="Apagar sem volta" description="Estas ações não podem ser desfeitas. Cada uma mostra o que sai e o que fica antes de confirmar.">
            <div className="divide-y divide-line">
              <Row title="Todo o histórico de revisões" description="Inclui as pendentes de você. As PRs e as configurações ficam.">
                <Button variant="danger" className="shrink-0" disabled={busy || !stats.data!.rounds} onClick={() => start('history')}>
                  Apagar histórico
                </Button>
              </Row>
              <Row title="Todas as configurações" description="Automação, agentes e aparência voltam ao padrão. O histórico e os prompts ficam.">
                <Button variant="danger" className="shrink-0" disabled={busy} onClick={() => start('settings')}>
                  Restaurar padrão
                </Button>
              </Row>
              <Row title="Tudo o que o app guarda" description="Volta ao estado de recém-instalado, pausado.">
                <Button variant="danger" className="shrink-0" disabled={busy} onClick={() => start('factory')}>
                  Apagar tudo
                </Button>
              </Row>
            </div>
          </Section>
        </>
      )}
      {asking && <ClearDialog scope={asking} onCancel={() => setAsking(null)} onConfirm={(options) => clear(asking, options)} />}
    </>
  );
}
