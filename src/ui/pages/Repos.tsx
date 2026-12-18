import { CloudDownload, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { agentIds, type AgentId, type DecisionMode, type PublishMode, type RepoOverrides, type RepoRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, Field, inputClass, Modal, PageHeader, Select, Switch, textareaClass, useBusy } from '../components.tsx';
import { useAppState } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { decisionModeText, options, publishModeText, time } from '../format.ts';
import { useParams } from '../router.ts';

const agentText: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex', ollama: 'Ollama' };

function OverridesEditor({ repo, onClose }: { repo: string | null; onClose: () => void }) {
  const [draft, setDraft] = useState<RepoOverrides>({});
  const [paths, setPaths] = useState('');
  const { busy, run, note } = useBusy();
  const [prompts, setPrompts] = useState<{ id: number; name: string }[]>([]);
  const [focuses, setFocuses] = useState<{ slug: string; name: string; enabled: boolean }[]>([]);
  useEffect(() => {
    if (!repo) return;
    api.options().then((o) => {
      setPrompts(o.prompts.filter((p) => p.kind === 'review'));
      setFocuses(o.focuses);
    });
    api.repoOverrides(repo).then((o) => {
      setDraft(o);
      setPaths((o.ignoredPaths ?? []).join('\n'));
    });
  }, [repo]);
  const set = <K extends keyof RepoOverrides>(key: K, value: RepoOverrides[K] | undefined) => setDraft((d) => ({ ...d, [key]: value }));
  const focusValue = (k: string) => (draft.focus?.[k] === undefined ? '' : draft.focus[k] ? 'on' : 'off');
  const setFocus = (k: string, v: string) => {
    const focus = { ...draft.focus };
    if (v === '') delete focus[k];
    else focus[k] = v === 'on';
    set('focus', focus);
  };
  return (
    <Modal
      open={!!repo}
      title={`Configuração de ${repo ?? ''}`}
      wide
      onClose={onClose}
      footer={
        <>
          <Button onClick={() => setDraft({})}>Limpar tudo</Button>
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api.setRepoOverrides(repo!, { ...draft, ignoredPaths: paths.split('\n').map((p) => p.trim()).filter(Boolean) });
                onClose();
              })
            }
          >
            Salvar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-muted">Deixe em “Padrão” para usar as Regras de revisão globais.</p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Modo de decisão" htmlFor="o-decision">
            <Select<'' | DecisionMode> id="o-decision" value={draft.decisionMode ?? ''} onChange={(v) => set('decisionMode', v || undefined)} options={[{ value: '', label: 'Padrão' }, ...options(decisionModeText)]} />
          </Field>
          <Field label="Publicação" htmlFor="o-publish">
            <Select<'' | PublishMode> id="o-publish" value={draft.publishMode ?? ''} onChange={(v) => set('publishMode', v || undefined)} options={[{ value: '', label: 'Padrão' }, ...options(publishModeText)]} />
          </Field>
          <Field label="Agente preferido" htmlFor="o-agent" hint="Vai para o topo do ranking neste repositório.">
            <Select<'' | AgentId> id="o-agent" value={draft.agent ?? ''} onChange={(v) => set('agent', v || undefined)} options={[{ value: '', label: 'Padrão (ranking global)' }, ...agentIds.map((a) => ({ value: a, label: agentText[a] }))]} />
          </Field>
          <Field label="Modelo" htmlFor="o-model">
            <input id="o-model" className={inputClass} placeholder="padrão do agente" value={draft.model ?? ''} onChange={(e) => set('model', e.target.value || undefined)} />
          </Field>
        </div>
        <Field label="Prompt de revisão" htmlFor="o-prompt">
          <Select id="o-prompt" value={draft.prompt ? String(draft.prompt) : ''} onChange={(v) => set('prompt', v ? Number(v) : undefined)} options={[{ value: '', label: 'Padrão (Regras de revisão)' }, ...prompts.map((p) => ({ value: String(p.id), label: p.name }))]} />
        </Field>
        <Field label="Focos" hint="Liga ou desliga focos só neste repositório.">
          <div className="grid max-h-64 grid-cols-2 gap-x-6 gap-y-2 overflow-y-auto pr-2">
            {focuses.map(({ slug: k, name, enabled }) => (
              <label key={k} className="flex items-center justify-between gap-2 text-sm">
                {name}
                <select className="h-8 rounded border border-line bg-bg px-1 text-xs" value={focusValue(k)} onChange={(e) => setFocus(k, e.target.value)}>
                  <option value="">Padrão ({enabled ? 'usado' : 'fora'})</option>
                  <option value="on">Usar na revisão</option>
                  <option value="off">Fora da revisão</option>
                </select>
              </label>
            ))}
          </div>
        </Field>
        <Field label="Detalhes (nit)" htmlFor="o-nits">
          <Select
            id="o-nits"
            value={draft.allowNits === undefined ? '' : draft.allowNits ? 'on' : 'off'}
            onChange={(v) => set('allowNits', v === '' ? undefined : v === 'on')}
            options={[
              { value: '', label: 'Padrão (Regras de revisão)' },
              { value: 'on', label: 'Aceitar' },
              { value: 'off', label: 'Não aceitar' },
            ]}
          />
        </Field>
        <Field label="Instruções extras" htmlFor="o-instr" hint="Somadas às instruções globais e aos arquivos AGENTS.md/CLAUDE.md do repositório.">
          <textarea id="o-instr" className={textareaClass} rows={4} value={draft.instructions ?? ''} onChange={(e) => set('instructions', e.target.value || undefined)} />
        </Field>
        <Field label="Arquivos ignorados extras" htmlFor="o-paths" hint="Um padrão por linha, somado à lista global.">
          <textarea id="o-paths" className={textareaClass} rows={3} value={paths} onChange={(e) => setPaths(e.target.value)} />
        </Field>
        {note}
      </div>
    </Modal>
  );
}

export function ReposPage() {
  const { settings } = useAppState();
  const [owners, setOwners] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const { busy, run, note } = useBusy();
  const { get } = useParams();
  const owner = get('f_owner');
  useEffect(() => {
    api.options().then((o) => setOwners(o.owners));
  }, [busy]);

  return (
    <>
      <PageHeader
        title="Repositórios"
        description="Escolha onde o app revisa automaticamente e ajuste regras por repositório."
        actions={
          <Button disabled={busy} onClick={() => run(async () => `${await api.loadRepositories()}`, 'Repositórios carregados do GitHub.')}>
            <CloudDownload className="size-4" />
            Carregar meus repositórios
          </Button>
        }
      />
      <Card className="p-5">
        <div className="flex flex-wrap gap-3">
          {(
            [
              ['all', 'Revisar todos', 'Toda PR que pedir sua revisão é analisada. Desligue as exceções na tabela.'],
              ['selected', 'Só os selecionados', 'Nada é revisado até você ligar o repositório. Pedidos em outros repositórios aparecem como aviso no Painel.'],
            ] as const
          ).map(([value, label, description]) => (
            <label key={value} className={'flex flex-1 cursor-pointer gap-3 rounded-lg border p-4 ' + (settings.repoScope === value ? 'border-brand bg-brand/5' : 'border-line')}>
              <input type="radio" name="scope" className="mt-1 accent-[var(--brand)]" checked={settings.repoScope === value} onChange={() => api.saveSettings({ repoScope: value })} />
              <span>
                <span className="block text-sm font-medium">{label}</span>
                <span className="text-xs text-muted">{description}</span>
              </span>
            </label>
          ))}
        </div>
        {note && <div className="mt-3">{note}</div>}
      </Card>
      <DataTable<RepoRow>
        source="repos"
        rowKey={(r) => r.name}
        searchPlaceholder="Buscar repositório"
        selectable
        filters={[
          { key: 'owner', label: 'Organização', options: owners.map((o) => ({ value: o, label: o })) },
          { key: 'enabled', label: 'Revisão', options: [{ value: 'yes', label: 'Ligada' }, { value: 'no', label: 'Desligada' }] },
          { key: 'custom', label: 'Configuração', options: [{ value: 'yes', label: 'Personalizada' }] },
        ]}
        toolbar={
          owner ? (
            <>
              <Button size="sm" onClick={() => api.setOwnerEnabled(owner, true)}>Ligar toda a organização</Button>
              <Button size="sm" onClick={() => api.setOwnerEnabled(owner, false)}>Desligar toda a organização</Button>
            </>
          ) : undefined
        }
        bulkActions={(rows, clear) => (
          <>
            <Button size="sm" onClick={() => api.setReposEnabled(rows.map((r) => r.name), true).then(clear)}>Ligar revisão</Button>
            <Button size="sm" onClick={() => api.setReposEnabled(rows.map((r) => r.name), false).then(clear)}>Desligar revisão</Button>
          </>
        )}
        empty={
          <>
            Nenhum repositório ainda. Use <strong>Carregar meus repositórios</strong> ou aguarde a primeira verificação.
          </>
        }
        columns={[
          {
            key: 'enabled',
            header: 'Revisar',
            sortable: true,
            render: (r) => (
              <div onClick={(e) => e.stopPropagation()}>
                <Switch label={'Revisar ' + r.name} checked={r.enabled} onChange={(v) => api.setReposEnabled([r.name], v)} />
              </div>
            ),
          },
          { key: 'name', header: 'Repositório', sortable: true, render: (r) => <span className="font-medium">{r.name}</span> },
          { key: 'owner', header: 'Organização', sortable: true, render: (r) => r.owner },
          { key: 'pulls', header: 'PRs', sortable: true, className: 'text-right', render: (r) => r.pulls },
          { key: 'rounds', header: 'Rodadas', sortable: true, className: 'text-right', render: (r) => r.rounds },
          {
            key: 'custom',
            header: 'Configuração',
            render: (r) => (Object.keys(r.overrides).length ? <Badge tone="brand">Personalizada</Badge> : <span className="text-xs text-muted">{r.explicit ? 'Escolha manual' : 'Padrão'}</span>),
          },
          { key: 'seenAt', header: 'Visto em', className: 'whitespace-nowrap', sortable: true, render: (r) => time(r.seenAt) },
          {
            key: 'actions',
            header: '',
            render: (r) => (
              <Button size="sm" variant="ghost" onClick={() => setEditing(r.name)} aria-label={'Configurar ' + r.name}>
                <Settings2 className="size-4" />
                Configurar
              </Button>
            ),
          },
        ]}
      />
      <OverridesEditor repo={editing} onClose={() => setEditing(null)} />
    </>
  );
}
