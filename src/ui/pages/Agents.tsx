import { ArrowDown, ArrowUp, Copy, FlaskConical, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AgentId, AgentInfo, AgentSetting } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, inputClass, PageHeader, Row, Section, Select, Switch, useBusy } from '../components.tsx';
import { href } from '../router.ts';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { duration, time } from '../format.ts';

type AgentRow = AgentSetting & { rank: number; info: AgentInfo | undefined };

function StatusCell({ info }: { info: AgentInfo | undefined }) {
  if (!info) return <span className="text-muted">Verificando…</span>;
  if (!info.installed) return <Badge>Não instalado</Badge>;
  if (!info.authenticated) return <Badge tone="warn">{info.id === 'ollama' ? 'Sem modelos' : 'Sem login'}</Badge>;
  if (info.cooldownUntil)
    return (
      <div>
        <Badge tone="warn">Em pausa até {time(info.cooldownUntil)}</Badge>
        {info.lastError && <p className="mt-1 max-w-[40ch] text-xs text-muted">{info.lastError}</p>}
      </div>
    );
  return <Badge tone="ok">Disponível</Badge>;
}

function ModelInput({ agent, save }: { agent: AgentRow; save: (model: string) => void }) {
  const [value, setValue] = useState(agent.model);
  return (
    <input
      className={inputClass + ' h-8 w-52'}
      aria-label={'Modelo do ' + agent.id}
      placeholder={agent.id === 'ollama' ? 'qwen2.5-coder:7b' : 'padrão do agente'}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value !== agent.model && save(value)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export function AgentsPage() {
  const { settings, agents } = useAppState();
  const [results, setResults] = useState<Partial<Record<AgentId, { ok: boolean; ms: number; message: string } | 'running'>>>({});
  const { busy, run, note } = useBusy();
  const [prompts, setPrompts] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    api.options().then((o) => setPrompts(o.prompts.filter((p) => p.kind === 'confirm')));
  }, []);

  const rows: AgentRow[] = useMemo(() => settings.agents.map((a, i) => ({ ...a, rank: i + 1, info: agents.find((x) => x.id === a.id) })), [settings.agents, agents]);
  const save = (next: AgentSetting[]) => api.saveSettings({ agents: next });
  const move = (index: number, delta: number) => {
    const next = [...settings.agents];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item!);
    void save(next);
  };
  const update = (id: AgentId, patch: Partial<AgentSetting>) => save(settings.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  const test = (id: AgentId) => {
    setResults((r) => ({ ...r, [id]: 'running' }));
    api.testAgent(id).then((result) => setResults((r) => ({ ...r, [id]: result })));
  };

  return (
    <>
      <PageHeader
        title="Agentes"
        description="O app usa o primeiro agente disponível do ranking. Se ele falhar por cota, login ou ausência, entra em pausa temporária e o próximo assume na mesma rodada."
        actions={
          <Button disabled={busy} onClick={() => run(() => api.refreshAgents(), 'Agentes verificados.')}>
            <RefreshCw className="size-4" />
            Verificar de novo
          </Button>
        }
      />
      {note}
      <DataTable<AgentRow>
        source={{ rows }}
        rowKey={(r) => r.id}
        defaultPageSize={10}
        columns={[
          {
            key: 'rank',
            header: 'Prioridade',
            render: (r) => (
              <div className="flex items-center gap-1">
                <span className="w-5 font-semibold">{r.rank}º</span>
                <Button size="sm" variant="ghost" aria-label="Subir" disabled={r.rank === 1} onClick={() => move(r.rank - 1, -1)}>
                  <ArrowUp className="size-4" />
                </Button>
                <Button size="sm" variant="ghost" aria-label="Descer" disabled={r.rank === rows.length} onClick={() => move(r.rank - 1, 1)}>
                  <ArrowDown className="size-4" />
                </Button>
              </div>
            ),
          },
          { key: 'enabled', header: 'Usar', render: (r) => <Switch label={'Usar ' + r.id} checked={r.enabled} onChange={(enabled) => update(r.id, { enabled })} /> },
          {
            key: 'name',
            header: 'Agente',
            render: (r) => (
              <div>
                <p className="font-medium">{r.info?.label ?? r.id}</p>
                <p className="max-w-[36ch] truncate text-xs text-muted">{r.info?.detail}</p>
              </div>
            ),
          },
          { key: 'status', header: 'Situação', render: (r) => <StatusCell info={r.info} /> },
          { key: 'model', header: 'Modelo', render: (r) => <ModelInput key={r.model} agent={r} save={(model) => update(r.id, { model })} /> },
          {
            key: 'login',
            header: 'Login',
            render: (r) =>
              r.info?.loginCommand && r.info.installed && !r.info.authenticated ? (
                <button type="button" className="inline-flex cursor-pointer items-center gap-1 rounded bg-soft px-2 py-1 font-mono text-xs" onClick={() => navigator.clipboard.writeText(r.info!.loginCommand!)} title="Copiar comando">
                  {r.info.loginCommand}
                  <Copy className="size-3" />
                </button>
              ) : (
                <span className="text-xs text-muted">—</span>
              ),
          },
          {
            key: 'test',
            header: 'Teste',
            render: (r) => {
              const result = results[r.id];
              return (
                <div className="flex max-w-[44ch] flex-col gap-1">
                  <Button size="sm" disabled={result === 'running' || !r.info?.installed} onClick={() => test(r.id)}>
                    <FlaskConical className="size-4" />
                    {result === 'running' ? 'Testando…' : 'Testar'}
                  </Button>
                  {result && result !== 'running' && (
                    <p className={'text-xs ' + (result.ok ? 'text-ok' : 'text-bad')}>
                      {result.ok ? 'OK' : 'Falhou'} em {duration(result.ms)} · {result.message}
                    </p>
                  )}
                </div>
              );
            },
          },
        ]}
      />
      <Section title="Segunda opinião" description="Antes de pedir mudanças, outro agente do ranking confere os apontamentos bloqueantes. Os que ele não confirmar viram “importantes”. Dobra o consumo nas PRs com bloqueio.">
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
    </>
  );
}
