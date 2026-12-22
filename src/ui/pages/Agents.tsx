import { CheckCircle2, CircleMinus, CircleX, ExternalLink, FlaskConical, FolderSearch, Loader2, Pencil, Plus, RefreshCw, Star, Stethoscope, Trash2, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AgentInfo, AgentTarget, AgentTestResult, ProviderId, ProviderInfo } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, Card, ConfirmDialog, CopyButton, Facts, Field, inputClass, Loading, LoadError, Menu, Modal, Notice, PageHeader, Row, Section, Select, Switch, useBusy, useLoad, type MenuItem } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { agentSourceText, count, duration, time } from '../format.ts';
import { ModelPicker, modelLabel, useModels } from '../ModelPicker.tsx';
import { OrderButtons } from '../OrderButtons.tsx';
import { Picker } from '../Picker.tsx';
import { href } from '../router.ts';
import { AgentStatusBadge } from '../Status.tsx';

const MAX_NAME = 60;

type Test = AgentTestResult | 'running' | undefined;

function runTest(target: AgentTarget, report: (result: Test) => void) {
  report('running');
  api.testAgent(target).then(report, (e: Error) => report({ ok: false, ms: 0, message: e.message }));
}

function TestResult({ result }: { result: Test }) {
  if (!result) return null;
  if (result === 'running')
    return (
      <span role="status" className="inline-flex items-center gap-1.5 text-muted">
        <Loader2 className="size-3.5 animate-spin" />
        Testando com uma PR de exemplo…
      </span>
    );
  return (
    <span role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-ok' : 'text-bad'} title={result.message}>
      {result.ok ? `Teste: funcionou em ${duration(result.ms)}` : `Teste: ${result.message}`}
    </span>
  );
}

function roleOf(agent: AgentInfo) {
  if (!agent.enabled) return 'Fora do revezamento';
  if (agent.active) return 'Revisa primeiro';
  if (agent.confirms) return 'Reserva e segunda opinião';
  return agent.available ? 'Reserva' : 'Volta quando ficar disponível';
}

function freeName(base: string, taken: string[]) {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  return name.slice(0, MAX_NAME);
}

function AgentEditor({ agent, start, onClose }: { agent: AgentInfo | null; start: ProviderId; onClose: () => void }) {
  const { providers, agents } = useAppState();
  const [provider, setProvider] = useState<ProviderId>(agent?.provider ?? start);
  const [model, setModel] = useState(agent?.model ?? '');
  const [typed, setTyped] = useState<string | null>(agent?.name ?? null);
  const [test, setTest] = useState<Test>();
  const { busy, run, note } = useBusy();
  const models = useModels(provider);
  const info = providers.find((p) => p.id === provider)!;
  const needsModel = provider === 'ollama' && !model;
  const label = modelLabel(models, model);
  const name = typed ?? freeName(model ? `${info.label} ${label}` : info.label, agents.map((a) => a.name));
  const missing = agent?.status === 'model-missing' && agent.provider === provider && agent.model === model;

  const choose = (changes: { provider?: ProviderId; model?: string }) => {
    setTest(undefined);
    if (changes.provider && changes.provider !== provider) {
      setProvider(changes.provider);
      setModel('');
    }
    if (changes.model !== undefined) setModel(changes.model);
  };
  const save = () =>
    run(async () => {
      const draft = { name, provider, model };
      await (agent ? api.updateAgent(agent.id, draft) : api.createAgent(draft));
      onClose();
    });

  return (
    <Modal
      open
      title={agent ? `Editar ${agent.name}` : 'Novo agente'}
      onClose={onClose}
      footer={
        <>
          <Button className="mr-auto" disabled={!info.ready || needsModel || test === 'running'} title="Pede a revisão de uma PR de exemplo. Usa um pouco da sua cota." onClick={() => runTest({ provider, model }, setTest)}>
            {test === 'running' ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
            Testar
          </Button>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={busy || needsModel || !name.trim()} onClick={save}>
            {agent ? 'Salvar' : 'Criar agente'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Provedor" htmlFor="agent-provider">
          <Picker
            id="agent-provider"
            label="Provedor"
            options={providers.map((p) => ({ value: p.id, label: p.label, hint: p.version ?? undefined, unavailable: p.ready || p.id === agent?.provider ? null : p.reason }))}
            value={provider}
            onChange={(v) => choose({ provider: v as ProviderId })}
          />
        </Field>
        {!info.ready && (
          <Notice tone="warn" icon={<TriangleAlert className="size-4" />} title={`${info.label} não está pronto`}>
            {info.reason} O agente só entra em uso depois disso.
          </Notice>
        )}
        <Field label="Modelo" htmlFor="agent-model" hint={missing ? <span className="text-warn">{agent.reason}</span> : undefined}>
          <ModelPicker id="agent-model" provider={provider} models={models} value={model} onChange={(next) => choose({ model: next })} />
        </Field>
        <Field label="Nome" htmlFor="agent-name" hint="Aparece nas revisões e no histórico.">
          <input id="agent-name" className={inputClass} maxLength={MAX_NAME} value={name} onChange={(e) => setTyped(e.target.value)} onBlur={() => typed?.trim() === '' && setTyped(null)} />
        </Field>
        {test && (
          <p className="text-sm">
            <TestResult result={test} />
          </p>
        )}
        {note}
      </div>
    </Modal>
  );
}

function AgentTable({ onEdit, onDelete }: { onEdit: (agent: AgentInfo) => void; onDelete: (agent: AgentInfo) => void }) {
  const { agents, providers } = useAppState();
  const [tests, setTests] = useState<Record<string, Test>>({});
  const { busy, run, note } = useBusy();
  const source = useMemo(() => ({ rows: agents }), [agents]);
  const ready = providers.some((p) => p.ready);
  const checked = providers.some((p) => p.checkedAt);
  const items = (agent: AgentInfo): MenuItem[] => [
    { label: 'Editar', icon: Pencil, onSelect: () => onEdit(agent) },
    {
      label: 'Testar',
      icon: FlaskConical,
      disabled: tests[agent.id] === 'running' || !providers.find((p) => p.id === agent.provider)?.installed,
      hint: 'Pede a revisão de uma PR de exemplo. Usa um pouco da sua cota.',
      onSelect: () => runTest({ id: agent.id }, (result) => setTests((t) => ({ ...t, [agent.id]: result }))),
    },
    ...(agent.rank > 0 ? [{ label: 'Usar primeiro', icon: Star, onSelect: () => void run(() => api.setDefaultAgent(agent.id)) }] : []),
    'separator',
    { label: 'Excluir', icon: Trash2, danger: true, onSelect: () => onDelete(agent) },
  ];
  return (
    <>
      {note}
      <DataTable<AgentInfo>
        source={source}
        defaultPageSize={50}
        rowKey={(a) => a.id}
        onRowClick={onEdit}
        empty={
          !checked ? (
            'Procurando os agentes instalados…'
          ) : (
            <div>
              <p className="font-medium text-fg">Nenhum agente cadastrado</p>
              <p>{ready ? 'Crie um para o app começar a revisar.' : 'Nenhum provedor está pronto nesta máquina. Veja o que falta em Provedores, logo abaixo.'}</p>
            </div>
          )
        }
        columns={[
          {
            key: 'rank',
            header: 'Ordem',
            className: 'w-20',
            render: (a) => (agents.length > 1 ? <OrderButtons position={a.rank + 1} name={a.name} last={a.rank === agents.length - 1} disabled={busy} onMove={(delta) => void run(() => api.moveAgent(a.id, delta))} /> : '1º'),
          },
          {
            key: 'name',
            header: 'Agente',
            className: 'w-1/2 min-w-44',
            render: (a) => (
              <div className="min-w-0">
                <span className="font-medium wrap-break-word">{a.name}</span>
                <span className="block text-xs text-muted">
                  {roleOf(a)}
                  {a.repos > 0 && (
                    <>
                      {' · '}
                      <a className="hover:text-brand hover:underline" href={href(['repos'], { f_custom: 'yes' })}>
                        preferido em {count(a.repos, 'repositório', 'repositórios')}
                      </a>
                    </>
                  )}
                </span>
              </div>
            ),
          },
          { key: 'provider', header: 'Provedor', className: 'hidden whitespace-nowrap @3xl:table-cell', render: (a) => a.providerLabel },
          {
            key: 'model',
            header: 'Modelo',
            className: 'min-w-40',
            render: (a) => (
              <div>
                <span className="wrap-break-word">{a.modelLabel}</span>
                <span className="block text-xs text-muted @3xl:hidden">{a.providerLabel}</span>
              </div>
            ),
          },
          {
            key: 'status',
            header: 'Situação',
            className: 'w-1/2 min-w-44',
            render: (a) => (
              <div className="flex max-w-[48ch] flex-col items-start gap-0.5">
                <AgentStatusBadge status={a.status} />
                <span className="text-xs text-muted">
                  {tests[a.id] ? (
                    <TestResult result={tests[a.id]} />
                  ) : (
                    <>
                      {a.cooldownUntil && `Volta ${time(a.cooldownUntil)}. `}
                      {a.enabled && a.reason}
                    </>
                  )}
                </span>
              </div>
            ),
          },
          { key: 'enabled', header: 'Usar', render: (a) => <Switch label={`Usar ${a.name}`} checked={a.enabled} disabled={busy} onChange={(enabled) => run(() => api.updateAgent(a.id, { enabled }))} /> },
          { key: 'actions', header: '', className: 'w-10', render: (a) => <Menu label={`Ações de ${a.name}`} items={items(a)} /> },
        ]}
      />
    </>
  );
}

function SecondOpinion() {
  const { settings, agents } = useAppState();
  const { data } = useLoad(() => api.options(), []);
  const { run, note } = useBusy();
  const prompts = (data?.prompts ?? []).filter((p) => p.kind === 'confirm');
  const enabled = agents.filter((a) => a.enabled);
  const save = (patch: Parameters<typeof api.saveSettings>[0]) => void run(() => api.saveSettings(patch));
  return (
    <Section title="Segunda opinião">
      <div className="divide-y divide-line">
        <Row title="Conferir antes de pedir mudanças" description="Outro agente confere os apontamentos que levariam a pedir mudanças. Os que ele não confirmar viram “importantes”. Dobra o consumo nessas PRs.">
          <Switch label="Conferir antes de pedir mudanças" checked={settings.secondOpinion} onChange={(secondOpinion) => save({ secondOpinion })} />
        </Row>
        {settings.secondOpinion && (
          <>
            <Row title="Quem confere" description="Nunca é o mesmo agente que revisou.">
              <span className="w-60 shrink-0">
                <Select
                  label="Quem confere"
                  value={settings.confirmAgent}
                  onChange={(confirmAgent) => save({ confirmAgent })}
                  options={[{ value: '', label: 'O próximo disponível na ordem' }, ...agents.map((a) => ({ value: a.id, label: a.enabled ? a.name : `${a.name} (desligado)` }))]}
                />
              </span>
            </Row>
            <Row
              title="Prompt"
              description={
                <>
                  Crie outros em{' '}
                  <a className="text-brand hover:underline" href={href(['prompts'], { f_kind: 'confirm' })}>
                    Prompts
                  </a>
                  .
                </>
              }
            >
              <span className="w-60 shrink-0">
                <Select label="Prompt da segunda opinião" value={String(settings.confirmPrompt)} onChange={(v) => save({ confirmPrompt: Number(v) })} options={prompts.map((p) => ({ value: String(p.id), label: p.name }))} />
              </span>
            </Row>
          </>
        )}
      </div>
      {settings.secondOpinion && enabled.length < 2 && (
        <Notice tone="warn" icon={<TriangleAlert className="size-4" />} title="Falta um segundo agente ligado">
          Enquanto isso, o pedido de mudanças sai sem conferência e a revisão avisa no texto.
        </Notice>
      )}
      {note}
    </Section>
  );
}

function readyFacts(p: ProviderInfo) {
  const parts = [p.version, p.id === 'ollama' ? count(p.models.length, 'modelo baixado', 'modelos baixados') : p.authenticated ? (p.authDetail ?? 'Login feito') : null].filter(Boolean);
  return parts.join(' · ');
}

function Providers({ onCreate, onPath, onDiagnose }: { onCreate: (id: ProviderId) => void; onPath: (p: ProviderInfo) => void; onDiagnose: (p: ProviderInfo) => void }) {
  const { providers, agents } = useAppState();
  return (
    <Card>
      <div className="px-5 pt-5 pb-3">
        <h2 className="font-semibold">Provedores</h2>
        <p className="text-sm text-muted">Os programas que o app sabe usar e o estado de cada um nesta máquina. Só os disponíveis podem virar agentes.</p>
      </div>
      <ul className="divide-y divide-line border-t border-line">
        {providers.map((p) => {
          const users = agents.filter((a) => a.provider === p.id).length;
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <div className="min-w-64 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {p.label}
                  <AgentStatusBadge status={p.status} />
                </p>
                <p className={'mt-0.5 text-xs wrap-break-word ' + (p.status === 'error' ? 'text-bad' : 'text-muted')}>
                  {p.ready ? readyFacts(p) : p.reason}
                  {p.ready && p.authenticated === null && ` · ${p.reason}`}
                  {p.cooldownUntil && ` Volta ${time(p.cooldownUntil)}.`}
                  {p.ready && ` · ${users ? `usado por ${count(users, 'agente', 'agentes')}` : 'nenhum agente usa'}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {p.ready && (
                  <Button size="sm" onClick={() => onCreate(p.id)}>
                    <Plus className="size-4" />
                    Criar agente
                  </Button>
                )}
                {p.status === 'unauthenticated' && p.loginCommand && (
                  <CopyButton size="sm" text={p.loginCommand} copied="Comando copiado" title="Cole no terminal para fazer login">
                    Copiar “{p.loginCommand}”
                  </CopyButton>
                )}
                {p.status === 'missing' && (
                  <Button size="sm" onClick={() => api.openUrl(p.installUrl)}>
                    <ExternalLink className="size-4" />
                    Como instalar
                  </Button>
                )}
                <Menu
                  label={`Mais opções do ${p.label}`}
                  size="sm"
                  items={[
                    { label: 'Diagnóstico', icon: Stethoscope, onSelect: () => onDiagnose(p) },
                    { label: p.customPath ? 'Trocar o caminho manual' : 'Informar o caminho', icon: FolderSearch, hint: 'Para quando está instalado e o app não encontra.', onSelect: () => onPath(p) },
                  ]}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function PathDialog({ provider, onClose }: { provider: ProviderInfo; onClose: () => void }) {
  const [value, setValue] = useState(provider.customPath);
  const { busy, run, note } = useBusy();
  const submit = (path: string) => void run(() => api.setProviderPath(provider.id, path).then(onClose));
  return (
    <Modal
      open
      title={`Caminho do ${provider.label}`}
      onClose={onClose}
      footer={
        <>
          {provider.customPath && (
            <Button variant="ghost" className="mr-auto" disabled={busy} onClick={() => submit('')}>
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
          No terminal, <code>which {provider.id}</code> mostra onde ele está.
        </p>
        <Field label="Caminho completo do executável" htmlFor="provider-path" hint={provider.path && !provider.customPath ? `Encontrado hoje em ${provider.path}.` : undefined}>
          <input id="provider-path" className={inputClass + ' font-mono'} value={value} onChange={(e) => setValue(e.target.value)} placeholder={`/home/voce/.local/bin/${provider.id}`} autoFocus spellCheck={false} />
        </Field>
        {note}
      </div>
    </Modal>
  );
}

function DiagnosticsDialog({ provider, onClose }: { provider: ProviderInfo; onClose: () => void }) {
  const { data, error, reload } = useLoad(() => api.providerDiagnostics(provider.id), [provider.id]);
  const text = data
    ? [
        `Provedor: ${data.id} (${data.status})`,
        data.reason ? `Situação: ${data.reason}` : '',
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
      title={`Diagnóstico do ${provider.label}`}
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
      {error ? (
        <LoadError message={error} onRetry={reload} />
      ) : !data ? (
        <Loading />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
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
          <Facts
            items={[
              { label: 'Como o app usa', value: provider.capabilities.join(' · ') },
              provider.source && { label: 'Encontrado em', value: agentSourceText[provider.source] },
              { label: 'PATH do seu shell', value: data.shell.detail },
              { label: 'Pastas pesquisadas', value: `${data.searched.total} (${data.searched.path} do app, ${data.searched.shell} do shell, ${data.searched.known} conhecidas)` },
              { label: 'Última verificação', value: `${time(data.checkedAt)} · ${duration(data.durationMs)}` },
              { label: 'Sistema', value: data.platform },
            ]}
          />
          <p className="text-xs text-muted">Não inclui tokens, e-mails nem chaves: só caminhos, versões e o resultado de cada verificação.</p>
        </div>
      )}
    </Modal>
  );
}

export function AgentsPage() {
  const { agents, providers } = useAppState();
  const { busy, run, note } = useBusy();
  const [editing, setEditing] = useState<{ agent: AgentInfo | null; start: ProviderId } | null>(null);
  const [deleting, setDeleting] = useState<AgentInfo | null>(null);
  const [path, setPath] = useState<ProviderInfo | null>(null);
  const [diagnose, setDiagnose] = useState<ProviderInfo | null>(null);
  const first = providers.find((p) => p.ready);
  const last = !!deleting?.available && agents.filter((a) => a.available).length === 1;

  return (
    <>
      <PageHeader
        title="Agentes"
        description="As IAs que revisam suas PRs. O app usa a primeira disponível nesta ordem; se ela falhar por cota, login ou erro, a próxima assume na mesma rodada."
        actions={
          <>
            <Button disabled={busy} onClick={() => run(() => api.rediscoverAgents(), 'Verificação concluída.')} title="Procura os programas de novo e confere versão, login e modelos.">
              <RefreshCw className={busy ? 'size-4 animate-spin' : 'size-4'} />
              {busy ? 'Verificando…' : 'Verificar de novo'}
            </Button>
            <Button variant="primary" disabled={!first} title={first ? undefined : 'Nenhum provedor está pronto. Veja o que falta em Provedores.'} onClick={() => first && setEditing({ agent: null, start: first.id })}>
              <Plus className="size-4" />
              Novo agente
            </Button>
          </>
        }
      />
      {note}
      <AgentTable onEdit={(agent) => setEditing({ agent, start: agent.provider })} onDelete={setDeleting} />
      <Providers onCreate={(start) => setEditing({ agent: null, start })} onPath={setPath} onDiagnose={setDiagnose} />
      <SecondOpinion />
      {editing && <AgentEditor agent={editing.agent} start={editing.start} onClose={() => setEditing(null)} />}
      {path && <PathDialog provider={path} onClose={() => setPath(null)} />}
      {diagnose && <DiagnosticsDialog provider={diagnose} onClose={() => setDiagnose(null)} />}
      <ConfirmDialog
        open={!!deleting}
        danger
        title={`Excluir o agente ${deleting?.name ?? ''}?`}
        confirmLabel="Excluir"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const agent = deleting!;
          setDeleting(null);
          void run(async () => void (await api.deleteAgent(agent.id)), `${agent.name} foi excluído.`);
        }}
      >
        <p>As revisões que ele fez continuam no histórico. O programa e o login continuam na sua máquina.</p>
        {!!deleting?.repos && <p className="mt-2">{count(deleting.repos, 'repositório prefere', 'repositórios preferem')} este agente e volta a seguir a ordem geral.</p>}
        {last && <p className="mt-2 font-medium text-warn">É o único disponível agora: sem ele, as revisões falham até outro ficar pronto.</p>}
      </ConfirmDialog>
    </>
  );
}
