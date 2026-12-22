import { ArrowDown, ArrowUp, CheckCircle2, CircleMinus, CircleX, Download, FlaskConical, FolderSearch, Loader2, RefreshCw, Star, Stethoscope } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { AgentDiagnostics, AgentId, AgentInfo, AgentSetting, AgentTestResult } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, CopyButton, Field, inputBase, inputClass, Modal, PageHeader, Row, Section, Select, Switch, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';
import { agentSourceText, duration, time } from '../format.ts';
import { href } from '../router.ts';
import { AgentStatusBadge } from '../Status.tsx';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children}</dd>
    </div>
  );
}

function ModelInput({ setting, save }: { setting: AgentSetting; save: (model: string) => void }) {
  const [value, setValue] = useState(setting.model);
  useEffect(() => setValue(setting.model), [setting.model]);
  return (
    <input
      id={'model-' + setting.id}
      className={inputBase + ' h-8 w-full'}
      placeholder={setting.id === 'ollama' ? 'qwen2.5-coder:7b' : 'padrão do agente'}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value !== setting.model && save(value)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function PathDialog({ setting, info, onClose }: { setting: AgentSetting | null; info: AgentInfo | undefined; onClose: () => void }) {
  const [value, setValue] = useState('');
  const { busy, run, note } = useBusy();
  useEffect(() => setValue(setting?.path ?? ''), [setting]);
  if (!setting) return null;
  const submit = (path: string) => run(() => api.setAgentPath(setting.id, path).then(onClose));
  return (
    <Modal
      open
      title={`Caminho do ${info?.label ?? setting.id}`}
      onClose={onClose}
      footer={
        <>
          {setting.path && (
            <Button variant="ghost" disabled={busy} onClick={() => submit('')}>
              Voltar a procurar sozinho
            </Button>
          )}
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={busy || !value.trim()} onClick={() => submit(value)}>
            Usar este caminho
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-muted">
          Use quando o agente está instalado num lugar que o app não encontra. No terminal, <code>{setting.id === 'ollama' ? 'which ollama' : `which ${setting.id}`}</code> mostra o caminho.
        </p>
        <Field label="Caminho completo do executável" htmlFor="agent-path">
          <input id="agent-path" className={inputClass + ' font-mono'} value={value} onChange={(e) => setValue(e.target.value)} placeholder={`/home/voce/.local/bin/${setting.id}`} autoFocus />
        </Field>
        {info?.path && !setting.path && <p className="text-xs text-muted">Encontrado hoje em {info.path}.</p>}
        {note}
      </div>
    </Modal>
  );
}

function DiagnosticsDialog({ id, onClose }: { id: AgentId | null; onClose: () => void }) {
  const [data, setData] = useState<AgentDiagnostics | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    setError(null);
    if (id)
      api
        .agentDiagnostics(id)
        .then(setData)
        .catch((e: Error) => setError(e.message));
  }, [id]);
  if (!id) return null;
  const text = data
    ? [
        `Agente: ${data.id} (${data.status})`,
        data.reason ? `Motivo: ${data.reason}` : '',
        ...data.checks.map((c) => `${c.ok === true ? '[ok]' : c.ok === false ? '[falha]' : '[—]'} ${c.label}: ${c.detail}`),
        `PATH do shell: ${data.shell.status} — ${data.shell.detail}`,
        `Pastas pesquisadas: ${data.searched.total} (PATH ${data.searched.path}, shell ${data.searched.shell}, conhecidas ${data.searched.known})`,
        `Sistema: ${data.platform}`,
        `Verificado: ${data.checkedAt ?? '—'} (${data.durationMs ?? '—'} ms)`,
      ]
        .filter(Boolean)
        .join('\n')
    : '';
  return (
    <Modal
      open
      wide
      title="Diagnóstico do agente"
      onClose={onClose}
      footer={
        <>
          <CopyButton disabled={!data} text={text} copied="Diagnóstico copiado">
            Copiar diagnóstico
          </CopyButton>
          <Button variant="primary" onClick={onClose}>
            Fechar
          </Button>
        </>
      }
    >
      {error && <p className="text-bad">{error}</p>}
      {!data && !error && (
        <p className="flex items-center gap-2 text-muted">
          <Loader2 className="size-4 animate-spin" />
          Carregando…
        </p>
      )}
      {data && (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <AgentStatusBadge status={data.status} />
            {data.reason && <span className="text-muted">{data.reason}</span>}
          </div>
          <ul className="flex flex-col divide-y divide-line rounded-lg border border-line">
            {data.checks.map((c) => (
              <li key={c.label} className="flex items-start gap-3 px-3 py-2">
                {c.ok === true ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : c.ok === false ? <CircleX className="mt-0.5 size-4 shrink-0 text-bad" /> : <CircleMinus className="mt-0.5 size-4 shrink-0 text-muted" />}
                <div className="min-w-0">
                  <p className="font-medium">{c.label}</p>
                  <p className="text-xs break-all text-muted">{c.detail}</p>
                </div>
              </li>
            ))}
          </ul>
          <dl className="grid grid-cols-2 gap-3">
            <Fact label="PATH do seu shell">{data.shell.detail}</Fact>
            <Fact label="Pastas pesquisadas">
              {data.searched.total} ({data.searched.path} do app, {data.searched.shell} do shell, {data.searched.known} conhecidas)
            </Fact>
            <Fact label="Última verificação">
              {time(data.checkedAt)} · {duration(data.durationMs)}
            </Fact>
            <Fact label="Sistema">{data.platform}</Fact>
          </dl>
          <p className="text-xs text-muted">O diagnóstico não inclui tokens, e-mails nem chaves: só caminhos, versões e o resultado de cada verificação.</p>
        </div>
      )}
    </Modal>
  );
}

function AgentCard({
  info,
  setting,
  index,
  total,
  update,
  move,
  onPath,
  onDiagnose,
}: {
  info: AgentInfo | undefined;
  setting: AgentSetting;
  index: number;
  total: number;
  update: (patch: Partial<AgentSetting>) => void;
  move: (delta: number) => void;
  onPath: () => void;
  onDiagnose: () => void;
}) {
  const [result, setResult] = useState<AgentTestResult | 'running' | null>(null);
  const { busy, run, note } = useBusy();
  const label = info?.label ?? setting.id;
  const status = info?.status ?? 'checking';
  const test = () => {
    setResult('running');
    api.testAgent(setting.id).then(setResult, (e: Error) => setResult({ ok: false, ms: 0, message: e.message }));
  };
  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-8 place-items-center rounded-full bg-soft text-sm font-semibold" aria-label={`Posição ${index + 1}`}>
          {index + 1}
        </span>
        <h2 className="text-base font-semibold">{label}</h2>
        <AgentStatusBadge status={status} />
        {info?.isDefault && (
          <Badge tone="brand">
            <Star className="size-3.5" />
            Usado primeiro
          </Badge>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" aria-label={`Subir ${label}`} disabled={index === 0} onClick={() => move(-1)}>
            <ArrowUp className="size-4" />
          </Button>
          <Button size="sm" variant="ghost" aria-label={`Descer ${label}`} disabled={index === total - 1} onClick={() => move(1)}>
            <ArrowDown className="size-4" />
          </Button>
          <span className="ml-2 text-sm text-muted">Usar</span>
          <Switch label={'Usar ' + label} checked={setting.enabled} onChange={(enabled) => update({ enabled })} />
        </div>
      </div>
      {info?.reason && status !== 'available' && <p className={'text-sm ' + (status === 'error' ? 'text-bad' : 'text-muted')}>{info.reason}</p>}
      {info?.cooldownUntil && <p className="text-sm text-warn">Em pausa até {time(info.cooldownUntil)}{info.lastError ? `: ${info.lastError}` : ''}. Volta sozinho quando o prazo acabar.</p>}
      <dl className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <Fact label="Versão">{info?.version ?? '—'}</Fact>
        <div className="col-span-2 min-w-0">
          <Fact label="Executável">
            {info?.path ? (
              <>
                <code className="text-xs [overflow-wrap:anywhere]">{info.path}</code>
                <span className="block text-xs text-muted">{info.source ? agentSourceText[info.source] : ''}</span>
              </>
            ) : (
              '—'
            )}
          </Fact>
        </div>
        <Fact label={setting.id === 'ollama' ? 'Serviço' : 'Login'}>
          {setting.id === 'ollama'
            ? info?.authenticated
              ? `Rodando · ${info.models.length} modelo(s)`
              : 'Não responde'
            : info?.authenticated === true
              ? (info.authDetail ?? 'Logado')
              : info?.authenticated === false
                ? 'Sem login'
                : 'Não confirmado'}
        </Fact>
        <Fact label="Última verificação">
          {time(info?.checkedAt ?? null)}
          {info?.durationMs !== null && info?.durationMs !== undefined && <span className="block text-xs text-muted">em {duration(info.durationMs)}</span>}
        </Fact>
        <div className="min-w-0">
          <label className="text-xs text-muted" htmlFor={'model-' + setting.id}>
            Modelo
          </label>
          <div className="mt-0.5">
            <ModelInput setting={setting} save={(model) => update({ model })} />
          </div>
        </div>
      </dl>
      {info?.capabilities.length ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs text-muted">Como o app usa:</span>
          {info.capabilities.map((c) => (
            <Badge key={c}>{c}</Badge>
          ))}
        </div>
      ) : null}
      {info?.error && status !== 'error' && <p className="text-xs text-bad">{info.error}</p>}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <Button size="sm" disabled={result === 'running' || !info?.installed} onClick={test} title={info?.installed ? 'Pede uma revisão de uma PR de exemplo.' : 'Instale o agente primeiro.'}>
          {result === 'running' ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
          {result === 'running' ? 'Testando…' : 'Testar'}
        </Button>
        <Button size="sm" onClick={onDiagnose}>
          <Stethoscope className="size-4" />
          Diagnóstico
        </Button>
        <Button size="sm" onClick={onPath}>
          <FolderSearch className="size-4" />
          {setting.path ? 'Caminho manual' : 'Informar caminho'}
        </Button>
        <Button size="sm" disabled={busy || index === 0} onClick={() => run(() => api.setDefaultAgent(setting.id), `${label} passa a ser usado primeiro.`)}>
          <Star className="size-4" />
          Usar primeiro
        </Button>
        {info?.loginCommand && info.installed && info.authenticated === false && (
          <CopyButton size="sm" variant="ghost" text={info.loginCommand} copied="Comando copiado" title="Copiar o comando para rodar no terminal">
            <code>{info.loginCommand}</code>
          </CopyButton>
        )}
        {info?.installUrl && !info.installed && (
          <Button size="sm" variant="ghost" onClick={() => api.openUrl(info.installUrl)}>
            <Download className="size-4" />
            Como instalar
          </Button>
        )}
      </div>
      {result && result !== 'running' && (
        <p className={'text-sm ' + (result.ok ? 'text-ok' : 'text-bad')}>
          {result.ok ? 'Funcionou' : 'Falhou'} em {duration(result.ms)} · {result.message}
        </p>
      )}
      {note}
    </Card>
  );
}

export function AgentsPage() {
  const { settings, agents } = useAppState();
  const { busy, run, note } = useBusy();
  const [prompts, setPrompts] = useState<{ id: number; name: string }[]>([]);
  const [pathFor, setPathFor] = useState<AgentSetting | null>(null);
  const [diagnose, setDiagnose] = useState<AgentId | null>(null);
  useEffect(() => {
    api.options().then((o) => setPrompts(o.prompts.filter((p) => p.kind === 'confirm')));
  }, []);

  const save = (next: AgentSetting[]) => api.saveSettings({ agents: next });
  const move = (index: number, delta: number) => {
    const next = [...settings.agents];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    void save(next);
  };
  const update = (id: AgentId, patch: Partial<AgentSetting>) => save(settings.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  const available = agents.filter((a) => a.available).length;

  return (
    <>
      <PageHeader
        title="Agentes"
        description="O app usa o primeiro agente disponível nesta ordem. Se ele falhar por cota, login ou ausência, entra em pausa temporária e o próximo assume na mesma rodada. Um agente com problema nunca trava os outros."
        actions={
          <>
            <Button disabled={busy} onClick={() => run(() => api.rediscoverAgents(), 'Busca refeita: PATH do shell, pastas conhecidas e caminhos manuais.')} title="Lê de novo o PATH do seu shell e procura os executáveis outra vez.">
              <FolderSearch className="size-4" />
              Procurar de novo
            </Button>
            <Button disabled={busy} onClick={() => run(() => api.refreshAgents(), 'Agentes verificados.')}>
              <RefreshCw className="size-4" />
              Verificar agora
            </Button>
          </>
        }
      />
      <p className="-mt-2 text-sm text-muted">
        {available ? `${available} de ${agents.length} agente(s) disponível(is).` : 'Nenhum agente disponível agora. Veja o motivo em cada um.'} O app procura no PATH, no PATH do seu shell de login (nvm, asdf, mise,
        Volta, Homebrew…) e em pastas comuns de instalação.
      </p>
      {note}
      {settings.agents.map((setting, index) => (
        <AgentCard
          key={setting.id}
          setting={setting}
          info={agents.find((a) => a.id === setting.id)}
          index={index}
          total={settings.agents.length}
          update={(patch) => void update(setting.id, patch)}
          move={(delta) => move(index, delta)}
          onPath={() => setPathFor(setting)}
          onDiagnose={() => setDiagnose(setting.id)}
        />
      ))}
      <Section title="Segunda opinião" description="Antes de pedir mudanças, outro agente da lista confere os apontamentos bloqueantes. Os que ele não confirmar viram “importantes”. Dobra o consumo nas PRs com bloqueio.">
        <Row title="Confirmar bloqueantes com um segundo agente">
          <Switch label="Segunda opinião" checked={settings.secondOpinion} onChange={(secondOpinion) => api.saveSettings({ secondOpinion })} />
        </Row>
        <Row
          title="Prompt da segunda opinião"
          description={
            <>
              Edite ou crie outros em{' '}
              <a className="text-brand hover:underline" href={href(['prompts'], { f_kind: 'confirm' })}>
                Prompts
              </a>
              .
            </>
          }
        >
          <div className="w-72">
            <Select label="Prompt da segunda opinião" value={String(settings.confirmPrompt)} onChange={(v) => api.saveSettings({ confirmPrompt: Number(v) })} options={prompts.map((p) => ({ value: String(p.id), label: p.name }))} />
          </div>
        </Row>
      </Section>
      <PathDialog setting={pathFor} info={agents.find((a) => a.id === pathFor?.id)} onClose={() => setPathFor(null)} />
      <DiagnosticsDialog id={diagnose} onClose={() => setDiagnose(null)} />
    </>
  );
}
