import { CloudDownload, Settings2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { DecisionMode, ProviderId, PublishMode, RepoOverrides, RepoRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Button, Choice, Field, LinesField, Loading, LoadError, Modal, Notice, PageHeader, Select, Switch, textareaClass, useBusy, useLoad } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable, type Filter } from '../DataTable.tsx';
import { count, decisionModeText, options, publishModeText, relative, time } from '../format.ts';
import { ModelPicker, useModels } from '../ModelPicker.tsx';
import { useParams } from '../router.ts';

const filters: Filter[] = [
  { key: 'owner', label: 'Organização' },
  {
    key: 'enabled',
    label: 'Revisão',
    options: [
      { value: 'yes', label: 'Ligada' },
      { value: 'no', label: 'Desligada' },
    ],
  },
  {
    key: 'custom',
    label: 'Regras',
    options: [
      { value: 'yes', label: 'Próprias' },
      { value: 'no', label: 'Iguais às gerais' },
    ],
  },
];

const overrideText: Record<keyof RepoOverrides, string> = {
  publishMode: 'publicação',
  decisionMode: 'decisão',
  agent: 'agente',
  model: 'modelo',
  prompt: 'prompt',
  focus: 'focos',
  allowNits: 'detalhes',
  instructions: 'instruções',
  ignoredPaths: 'arquivos ignorados',
};

const changedIn = (overrides: RepoOverrides) => (Object.keys(overrideText) as (keyof RepoOverrides)[]).filter((k) => overrides[k] !== undefined).map((k) => overrideText[k]);

function ModelField({ provider, value, inherit, onChange }: { provider: ProviderId; value: string; inherit: string; onChange: (model: string) => void }) {
  const models = useModels(provider);
  return <ModelPicker id="o-model" provider={provider} models={models} value={value} onChange={onChange} inherit={inherit} />;
}

function RulesForm({ draft, set }: { draft: RepoOverrides; set: (changes: Partial<RepoOverrides>) => void }) {
  const { settings, agents } = useAppState();
  const { data } = useLoad(() => api.options(), []);
  const prompts = (data?.prompts ?? []).filter((p) => p.kind === 'review');
  const agent = agents.find((a) => a.id === draft.agent);
  const defaultPrompt = prompts.find((p) => p.id === settings.reviewPrompt)?.name;
  const setFocus = (slug: string, choice: string) => {
    const focus = { ...draft.focus };
    if (choice === '') delete focus[slug];
    else focus[slug] = choice === 'on';
    set({ focus: Object.keys(focus).length ? focus : undefined });
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Quando uma revisão termina" htmlFor="o-publish">
          <Select<'' | PublishMode> id="o-publish" value={draft.publishMode ?? ''} onChange={(v) => set({ publishMode: v || undefined })} options={[{ value: '', label: `Geral: ${publishModeText[settings.publishMode]}` }, ...options(publishModeText)]} />
        </Field>
        <Field label="O que o app pode decidir" htmlFor="o-decision">
          <Select<'' | DecisionMode> id="o-decision" value={draft.decisionMode ?? ''} onChange={(v) => set({ decisionMode: v || undefined })} options={[{ value: '', label: `Geral: ${decisionModeText[settings.decisionMode]}` }, ...options(decisionModeText)]} />
        </Field>
        <Field label="Agente que revisa primeiro" htmlFor="o-agent" hint="Se ele não estiver disponível, os outros assumem.">
          <Select id="o-agent" value={draft.agent ?? ''} onChange={(v) => set({ agent: v || undefined, model: undefined })} options={[{ value: '', label: 'Geral: a ordem em Agentes' }, ...agents.map((a) => ({ value: a.id, label: a.enabled ? a.name : `${a.name} (desligado)` }))]} />
        </Field>
        {agent && (
          <Field label="Modelo" htmlFor="o-model">
            <ModelField provider={agent.provider} value={draft.model ?? ''} inherit={`O do agente: ${agent.modelLabel}`} onChange={(model) => set({ model: model || undefined })} />
          </Field>
        )}
        <Field label="Prompt de revisão" htmlFor="o-prompt">
          <Select id="o-prompt" value={draft.prompt ? String(draft.prompt) : ''} onChange={(v) => set({ prompt: v ? Number(v) : undefined })} options={[{ value: '', label: defaultPrompt ? `Geral: ${defaultPrompt}` : 'Geral' }, ...prompts.map((p) => ({ value: String(p.id), label: p.name }))]} />
        </Field>
        <Field label="Detalhes de estilo" htmlFor="o-nits">
          <Select
            id="o-nits"
            value={draft.allowNits === undefined ? '' : draft.allowNits ? 'on' : 'off'}
            onChange={(v) => set({ allowNits: v === '' ? undefined : v === 'on' })}
            options={[
              { value: '', label: `Geral: ${settings.allowNits ? 'Aceitar' : 'Não aceitar'}` },
              { value: 'on', label: 'Aceitar' },
              { value: 'off', label: 'Não aceitar' },
            ]}
          />
        </Field>
      </div>
      {draft.publishMode && draft.publishMode !== 'simulate' && settings.publishMode === 'simulate' && (
        <Notice tone="neutral" icon={<TriangleAlert className="size-4" />} title="A simulação geral prevalece">
          Enquanto a configuração geral estiver em “{publishModeText.simulate}”, nada deste repositório vai para o GitHub. Esta escolha passa a valer quando você mudar a geral.
        </Notice>
      )}
      {draft.publishMode === 'auto' && settings.publishMode === 'review' && (
        <Notice tone="warn" icon={<TriangleAlert className="size-4" />} title="Neste repositório, publica direto">
          As revisões vão para o GitHub em seu nome assim que terminarem, sem passar por você.
        </Notice>
      )}
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Focos da revisão</legend>
        <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {(data?.focuses ?? []).map(({ slug, name, enabled }) => (
            <label key={slug} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate" title={name}>
                {name}
              </span>
              <span className="w-32 shrink-0">
                <Select
                  value={draft.focus?.[slug] === undefined ? '' : draft.focus[slug] ? 'on' : 'off'}
                  onChange={(v) => setFocus(slug, v)}
                  options={[
                    { value: '', label: `Geral: ${enabled ? 'usar' : 'não usar'}` },
                    { value: 'on', label: 'Usar' },
                    { value: 'off', label: 'Não usar' },
                  ]}
                />
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Instruções só deste repositório" htmlFor="o-instr" hint="Somadas às gerais e aos arquivos AGENTS.md, CLAUDE.md e .lupa.md dele.">
        <textarea id="o-instr" className={textareaClass} rows={3} value={draft.instructions ?? ''} onChange={(e) => set({ instructions: e.target.value || undefined })} />
      </Field>
      <Field label="Outros arquivos que não entram na revisão" htmlFor="o-paths" hint="Um padrão por linha, somado à lista geral.">
        <LinesField id="o-paths" rows={3} value={draft.ignoredPaths ?? []} onChange={(paths) => set({ ignoredPaths: paths.length ? paths : undefined })} />
      </Field>
    </div>
  );
}

function RulesDialog({ repo, onClose }: { repo: string; onClose: () => void }) {
  const { data: saved, error, reload } = useLoad(() => api.repoOverrides(repo), [repo]);
  const [edits, setEdits] = useState<RepoOverrides | null>(null);
  const { busy, run, note } = useBusy();
  const draft = edits ?? saved;
  const save = () => void run(() => api.setRepoOverrides(repo, draft!).then(onClose));
  return (
    <Modal
      open
      title={`Regras de ${repo}`}
      wide
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" disabled={busy || !draft || !changedIn(draft).length} onClick={() => setEdits({})}>
            Voltar às regras gerais
          </Button>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={busy || !edits} onClick={save}>
            Salvar
          </Button>
        </>
      }
    >
      {error ? <LoadError message={error} onRetry={reload} /> : draft ? <RulesForm draft={draft} set={(changes) => setEdits({ ...draft, ...changes })} /> : <Loading />}
      {note && <div className="mt-3">{note}</div>}
    </Modal>
  );
}

export function ReposPage() {
  const { settings, github } = useAppState();
  const [editing, setEditing] = useState<string | null>(null);
  const { busy, run, note, setMessage } = useBusy();
  const { getAll } = useParams();
  const owners = getAll('f_owner');
  const whole = owners.length === 1 ? owners[0]! : `${owners.length} organizações`;
  const setOwners = (enabled: boolean) => run(async () => void (await Promise.all(owners.map((o) => api.setOwnerEnabled(o, enabled)))), `Revisão ${enabled ? 'ligada' : 'desligada'} em todos os repositórios de ${whole}.`);
  const load = () =>
    run(async () => {
      const found = await api.loadRepositories();
      setMessage({ text: `${count(found, 'repositório encontrado', 'repositórios encontrados')} na sua conta.`, error: false });
    });

  return (
    <>
      <PageHeader
        title="Repositórios"
        description="Onde o app revisa sozinho. Cada repositório segue as regras gerais da Automação, a menos que tenha regras próprias."
        actions={
          <Button disabled={busy || github.state !== 'connected'} onClick={load} title={github.state === 'connected' ? 'Busca todos os repositórios a que a sua conta tem acesso.' : 'Conecte o GitHub para buscar.'}>
            <CloudDownload className="size-4" />
            Buscar no GitHub
          </Button>
        }
      />
      <Choice
        label="Revisar PRs de"
        columns
        value={settings.repoScope}
        onChange={(repoScope) => void run(() => api.saveSettings({ repoScope }))}
        options={[
          { value: 'all', label: 'Todos os repositórios', description: 'Inclusive os novos. Desligue as exceções na tabela.' },
          { value: 'selected', label: 'Só os que eu ligar', description: 'Pedidos em repositórios desligados aparecem como aviso no Painel.' },
        ]}
      />
      {note}
      <DataTable<RepoRow>
        source="repos"
        rowKey={(r) => r.name}
        rowLabel={(r) => r.name}
        searchPlaceholder="Buscar repositório"
        selectable
        filters={filters}
        onRowClick={(r) => setEditing(r.name)}
        toolbar={
          owners.length > 0 && (
            <>
              <Button size="sm" disabled={busy} onClick={() => setOwners(true)}>
                Ligar todos de {whole}
              </Button>
              <Button size="sm" disabled={busy} onClick={() => setOwners(false)}>
                Desligar todos
              </Button>
            </>
          )
        }
        bulkActions={(rows, clear) => (
          <>
            <Button size="sm" onClick={() => api.setReposEnabled(rows.map((r) => r.name), true).then(clear)}>
              Ligar revisão
            </Button>
            <Button size="sm" onClick={() => api.setReposEnabled(rows.map((r) => r.name), false).then(clear)}>
              Desligar revisão
            </Button>
            <Button size="sm" variant="ghost" onClick={clear}>
              Limpar seleção
            </Button>
          </>
        )}
        empty={
          <p>
            Nenhum repositório ainda. Use <strong className="text-fg">Buscar no GitHub</strong> ou espere a primeira sincronização.
          </p>
        }
        columns={[
          { key: 'enabled', header: 'Revisar', sortable: true, render: (r) => <Switch label={`Revisar ${r.name}`} checked={r.enabled} onChange={(on) => api.setReposEnabled([r.name], on)} /> },
          {
            key: 'name',
            header: 'Repositório',
            sortable: true,
            sortFirst: 'asc',
            className: 'w-full max-w-0 min-w-56',
            render: (r) => {
              const own = changedIn(r.overrides);
              return (
                <div className="min-w-0">
                  <span className="block truncate font-medium" title={r.name}>
                    {r.name}
                  </span>
                  {own.length > 0 && <span className="block truncate text-xs text-muted">Regras próprias: {own.join(', ')}</span>}
                </div>
              );
            },
          },
          { key: 'pulls', header: 'PRs', sortable: true, className: 'hidden text-right tabular-nums @xl:table-cell', render: (r) => r.pulls },
          { key: 'rounds', header: 'Rodadas', sortable: true, className: 'hidden text-right tabular-nums @2xl:table-cell', render: (r) => r.rounds },
          { key: 'seenAt', header: 'Visto', sortable: true, className: 'hidden whitespace-nowrap text-muted @3xl:table-cell', render: (r) => <span title={time(r.seenAt)}>{relative(r.seenAt)}</span> },
          {
            key: 'actions',
            header: '',
            render: (r) => (
              <Button size="sm" variant="ghost" onClick={() => setEditing(r.name)} aria-label={`Regras de ${r.name}`}>
                <Settings2 className="size-4" />
                Regras
              </Button>
            ),
          },
        ]}
      />
      {editing && <RulesDialog key={editing} repo={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
