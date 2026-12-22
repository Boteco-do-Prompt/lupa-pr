import { Eraser, FolderOpen, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { DataScope, DataStats, StorageInfo } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, Card, Check, ConfirmDialog, inputBase, inputClass, Notice, PageHeader, Stat, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';
import { bytes, dataScopeText } from '../format.ts';

type Plan = { removes: string[]; keeps: string[]; recover: string; danger?: boolean; button: string };

const plans: Record<DataScope, Plan> = {
  cache: {
    removes: ['fotos de diff usadas para comparar commits', 'detecção dos agentes e PATH lido do shell', 'pausas temporárias dos agentes', 'cache da janela do app'],
    keeps: ['histórico, fila, PRs e preferências por PR', 'configurações e prompts'],
    recover: 'Sim: tudo é refeito sozinho na próxima verificação.',
    button: 'Limpar cache',
  },
  'old-rounds': {
    removes: ['rodadas e apontamentos mais antigos que o prazo'],
    keeps: ['rodadas recentes e a que está rodando', 'marcas do que já foi publicado (não repete comentários)', 'PRs e preferências'],
    recover: 'Não. O que já foi publicado continua no GitHub. Commits já analisados não são revisados de novo sozinhos.',
    button: 'Apagar antigas',
  },
  history: {
    removes: ['todas as rodadas, apontamentos e etapas', 'a revisão em andamento (é cancelada)', 'itens da fila que ainda não começaram'],
    keeps: ['PRs e preferências por PR (ignorada, prioridade, automação)', 'configurações, prompts e repositórios', 'suas revisões registradas do GitHub'],
    recover: 'Não. O que já foi publicado continua no GitHub. Commits já analisados não são revisados de novo sozinhos.',
    danger: true,
    button: 'Apagar histórico',
  },
  logs: {
    removes: ['todas as linhas do registro de atividade'],
    keeps: ['todo o resto'],
    recover: 'Não.',
    button: 'Limpar registro',
  },
  queue: {
    removes: ['itens da fila que ainda não começaram'],
    keeps: ['a revisão em andamento', 'PRs, histórico e preferências'],
    recover: 'Sim: os commits atuais ficam marcados como cancelados e voltam com um novo commit ou com “Revisar agora”.',
    button: 'Esvaziar fila',
  },
  synced: {
    removes: ['revisões do GitHub registradas', 'fotos de diff', 'PRs sem rodadas nem preferências', 'repositórios sem configuração', 'origens e situação de cada PR'],
    keeps: ['histórico de rodadas', 'preferências por PR', 'configurações'],
    recover: 'Sim: a lista volta a ser montada a partir do GitHub na próxima sincronização.',
    button: 'Apagar sincronizados',
  },
  settings: {
    removes: ['regras de revisão, critérios de descoberta, agentes, horário e aparência (voltam ao padrão)'],
    keeps: ['pausa do serviço, conexão com o GitHub e início com o sistema', 'histórico, PRs, prompts e focos'],
    recover: 'Não: as configurações anteriores não ficam guardadas.',
    danger: true,
    button: 'Restaurar padrão',
  },
  factory: {
    removes: ['todo o banco local: PRs, histórico, fila, registro, prompts e focos personalizados, repositórios e configurações', 'cache e armazenamento da janela', 'atualizações baixadas e ainda não instaladas'],
    keeps: [
      'tudo no GitHub (PRs, revisões e comentários publicados)',
      'o login do gh e dos agentes, que ficam fora do app',
      'os agentes instalados na máquina',
      'a opção de iniciar com o sistema',
    ],
    recover: 'Não. O serviço fica pausado até você retomar, para nada ser revisado de novo sem você pedir.',
    danger: true,
    button: 'Apagar tudo',
  },
};

const order: DataScope[] = ['cache', 'logs', 'queue', 'old-rounds', 'history', 'synced', 'settings', 'factory'];
const FACTORY_PHRASE = 'apagar tudo';

function List({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <p className="text-xs font-semibold text-fg">{title}</p>
      <ul className="list-disc pl-5 text-xs">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

function ScopeRow({ scope, onRun, busy, extra }: { scope: DataScope; onRun: () => void; busy: boolean; extra?: ReactNode }) {
  const plan = plans[scope];
  return (
    <div className="flex flex-wrap items-start gap-4 py-4">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{dataScopeText[scope]}</p>
        <div className="mt-1 grid gap-2 text-muted md:grid-cols-3">
          <List title="Remove" items={plan.removes} />
          <List title="Mantém" items={plan.keeps} />
          <div>
            <p className="text-xs font-semibold text-fg">Dá para recuperar?</p>
            <p className="text-xs">{plan.recover}</p>
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {extra}
        <Button variant={plan.danger ? 'danger' : 'secondary'} disabled={busy} onClick={onRun}>
          <Eraser className="size-4" />
          {plan.button}
        </Button>
      </div>
    </div>
  );
}

export function DataPage() {
  const { version, status } = useAppState();
  const [stats, setStats] = useState<DataStats | null>(null);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [days, setDays] = useState(30);
  const [confirm, setConfirm] = useState<DataScope | null>(null);
  const [forgetPosted, setForgetPosted] = useState(false);
  const [includeRepoSettings, setIncludeRepoSettings] = useState(false);
  const [phrase, setPhrase] = useState('');
  const { busy, run, note, setMessage } = useBusy();

  useEffect(() => {
    api.stats().then(setStats);
  }, [version]);
  useEffect(() => {
    api.storageInfo().then(setStorage);
  }, []);

  const execute = (scope: DataScope) =>
    run(async () => {
      const result = await api.clearData(scope, { days, forgetPosted, includeRepoSettings });
      setMessage({ text: result.message, error: false });
      setForgetPosted(false);
      setIncludeRepoSettings(false);
      setStats(await api.stats());
    });

  const open = (scope: DataScope) => {
    setPhrase('');
    setConfirm(scope);
  };

  return (
    <>
      <PageHeader
        title="Dados locais"
        description="Tudo fica nesta máquina, num banco SQLite. Nada é enviado a servidores do app. Limpar dados locais nunca apaga nada no GitHub nem desinstala os agentes."
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Banco de dados" value={stats ? bytes(stats.bytes + stats.walBytes) : '—'} />
        <Stat label="PRs" value={stats?.pulls ?? '—'} />
        <Stat label="Rodadas" value={stats?.rounds ?? '—'} />
        <Stat label="Apontamentos" value={stats?.findings ?? '—'} />
        <Stat label="Na fila" value={stats?.queue ?? '—'} />
        <Stat label="Revisões do GitHub" value={stats?.githubReviews ?? '—'} />
        <Stat label="Registro" value={stats?.logs ?? '—'} />
        <Stat label="Fotos de diff" value={stats?.snapshots ?? '—'} />
      </div>
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Pasta de dados</p>
          <p className="truncate font-mono text-xs text-muted" title={storage?.dataDir}>
            {storage?.dataDir ?? '—'}
          </p>
          <p className="text-xs text-muted">
            {stats ? `${stats.customPrompts} prompt(s) personalizado(s), ${stats.repos} repositório(s), ${stats.preferences} PR(s) com preferência, ${stats.posted} comentário(s) publicados lembrados` : ''}
            {storage?.profileBytes !== null && storage?.profileBytes !== undefined && ` · cache da janela: ${bytes(storage.profileBytes)}`}
          </p>
        </div>
        <Button onClick={() => api.openDataDir().catch((e: Error) => setMessage({ text: e.message, error: true }))}>
          <FolderOpen className="size-4" />
          Abrir pasta
        </Button>
      </Card>
      {status.current && (
        <Notice tone="warn" icon={<TriangleAlert className="size-4" />} title={`Há uma revisão em andamento (${status.current})`}>
          Limpar o histórico ou apagar tudo cancela essa revisão antes. As outras opções esperam ela terminar.
        </Notice>
      )}
      {note}
      <Card className="divide-y divide-line px-5">
        {order.map((scope) => (
          <ScopeRow
            key={scope}
            scope={scope}
            busy={busy}
            onRun={() => open(scope)}
            extra={
              scope === 'old-rounds' ? (
                <label className="flex items-center gap-2 text-sm text-muted">
                  Mais de
                  <input type="number" min={1} max={3650} className={inputBase + ' w-20'} value={days} onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))} aria-label="Dias" />
                  dias
                </label>
              ) : undefined
            }
          />
        ))}
      </Card>
      {confirm && (
        <ConfirmDialog
          open
          danger={plans[confirm].danger}
          title={`${plans[confirm].button}?`}
          confirmLabel={plans[confirm].button}
          confirmDisabled={confirm === 'factory' && phrase.trim().toLowerCase() !== FACTORY_PHRASE}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const scope = confirm;
            setConfirm(null);
            void execute(scope);
          }}
        >
          <div className="flex flex-col gap-3">
            <List
              title="Remove"
              items={
                confirm === 'old-rounds'
                  ? [`rodadas e apontamentos com mais de ${days} dias`]
                  : confirm === 'history' && forgetPosted
                    ? [...plans.history.removes, 'marcas do que já foi publicado']
                    : plans[confirm].removes
              }
            />
            <List title="Mantém" items={confirm === 'history' && !forgetPosted ? [...plans.history.keeps, 'marcas do que já foi publicado, para não repetir comentários'] : plans[confirm].keeps} />
            <p className="text-xs">
              <span className="font-semibold text-fg">Recuperação: </span>
              {plans[confirm].recover}
            </p>
            {confirm === 'history' && (
              <Check
                checked={forgetPosted}
                onChange={setForgetPosted}
                label="Esquecer também o que já foi publicado (o app pode repetir comentários em PRs abertas)"
              />
            )}
            {confirm === 'settings' && <Check checked={includeRepoSettings} onChange={setIncludeRepoSettings} label="Apagar também as configurações por repositório" />}
            {confirm === 'factory' && (
              <label className="flex flex-col gap-1 text-xs">
                Para confirmar, digite <strong className="text-fg">{FACTORY_PHRASE}</strong>
                <input className={inputClass} value={phrase} onChange={(e) => setPhrase(e.target.value)} aria-label="Confirmação" autoComplete="off" />
              </label>
            )}
          </div>
        </ConfirmDialog>
      )}
    </>
  );
}
