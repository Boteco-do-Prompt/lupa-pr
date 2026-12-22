import { ArrowDown, ArrowUp, Eye, ListFilter, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  promptKinds,
  type FinalPromptFocus,
  type FinalPromptPreview,
  type FocusRow,
  type PromptKind,
  type PromptRow,
} from '../../service/types.ts';
import { api } from '../api.ts';
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
  inputClass,
  Modal,
  PageHeader,
  Select,
  Switch,
  Tabs,
  textareaClass,
} from '../components.tsx';
import { DataTable } from '../DataTable.tsx';
import { percent, promptKindText, time } from '../format.ts';
import { useAppState } from '../context.ts';
import { go, href, useParams } from '../router.ts';

type Tab = 'prompts' | 'focos';
type PromptOption = { id: number; name: string; kind: PromptKind; focusId: number | null };
type FocusOption = { id: number; slug: string; name: string; enabled: boolean };

export function NewPromptModal({
  open,
  onClose,
  initialKind = 'focus',
  initialFocus,
  from,
}: {
  open: boolean;
  onClose: () => void;
  initialKind?: PromptKind;
  initialFocus?: number;
  from?: PromptOption;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<PromptKind>(initialKind);
  const [focusId, setFocusId] = useState('');
  const [base, setBase] = useState('');
  const [prompts, setPrompts] = useState<PromptOption[]>([]);
  const [focuses, setFocuses] = useState<FocusOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(from ? `${from.name} (cópia)` : '');
    setDescription('');
    setKind(from?.kind ?? initialKind);
    setBase(from ? String(from.id) : '');
    setError(null);
    api.options().then((o) => {
      setPrompts(o.prompts);
      setFocuses(o.focuses);
      setFocusId(String(from?.focusId ?? initialFocus ?? o.focuses[0]?.id ?? ''));
    });
  }, [open]);

  const sources = prompts.filter(
    (p) => p.kind === kind && (kind !== 'focus' || String(p.focusId) === focusId),
  );
  const create = () => {
    setBusy(true);
    setError(null);
    api
      .createPrompt({
        name,
        kind,
        description,
        from: base ? Number(base) : undefined,
        focusId: kind === 'focus' ? Number(focusId) : undefined,
      })
      .then((id) => {
        onClose();
        go(['prompt', id]);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  return (
    <Modal
      open={open}
      title={from ? 'Duplicar prompt' : 'Novo prompt'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            disabled={busy || !name.trim() || (kind === 'focus' && !focusId)}
            onClick={create}
          >
            Criar e editar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Nome" htmlFor="p-name">
          <input
            id="p-name"
            className={inputClass}
            autoFocus
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: OWASP Top 10"
          />
        </Field>
        <Field label="Descrição" htmlFor="p-desc" hint="Opcional. Ajuda a lembrar quando usar este prompt.">
          <input
            id="p-desc"
            className={inputClass}
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        {!from && (
          <div className="grid grid-cols-2 gap-4">
            <Field label="Categoria" htmlFor="p-kind">
              <Select<PromptKind>
                id="p-kind"
                value={kind}
                onChange={(v) => {
                  setKind(v);
                  setBase('');
                }}
                options={promptKinds.map((k) => ({ value: k, label: promptKindText[k] }))}
              />
            </Field>
            {kind === 'focus' ? (
              <Field label="Foco" htmlFor="p-focus">
                <Select
                  id="p-focus"
                  value={focusId}
                  onChange={(v) => {
                    setFocusId(v);
                    setBase('');
                  }}
                  options={focuses.map((f) => ({ value: String(f.id), label: f.name }))}
                />
              </Field>
            ) : (
              <div />
            )}
          </div>
        )}
        {!from && (
          <Field label="Começar a partir de" htmlFor="p-base">
            <Select
              id="p-base"
              value={base}
              onChange={setBase}
              options={[
                {
                  value: '',
                  label:
                    kind === 'focus' ? 'Rascunho a partir da descrição do foco' : 'Texto original do app',
                },
                ...sources.map((p) => ({ value: String(p.id), label: p.name })),
              ]}
            />
          </Field>
        )}
        {error && <p className="text-sm text-bad">{error}</p>}
      </div>
    </Modal>
  );
}

function FocusModal({
  focus,
  open,
  onClose,
}: {
  focus: FocusRow | null;
  open: boolean;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setName(focus?.name ?? '');
    setDescription(focus?.description ?? '');
    setError(null);
  }, [open, focus]);
  const save = () =>
    (focus
      ? api.updateFocus(focus.id, { name, description }).then(onClose)
      : api.createFocus({ name, description }).then((r) => {
          onClose();
          go(['prompt', r.promptId]);
        })
    ).catch((e: Error) => setError(e.message));
  return (
    <Modal
      open={open}
      title={focus ? `Editar foco “${focus.name}”` : 'Novo foco'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={save}>
            {focus ? 'Salvar' : 'Criar e escrever o prompt'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Nome" htmlFor="f-name">
          <input
            id="f-name"
            className={inputClass}
            autoFocus
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: LGPD e privacidade"
          />
        </Field>
        <Field
          label="Descrição"
          htmlFor="f-desc"
          hint={
            focus ? undefined : 'Vira o primeiro rascunho do prompt do foco, que você edita em seguida.'
          }
        >
          <textarea
            id="f-desc"
            className={textareaClass + ' font-sans'}
            rows={3}
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        {focus && (
          <p className="text-xs text-muted">
            Identificador: <code>{focus.slug}</code>. É o valor que o agente usa para marcar o foco de cada
            apontamento e não muda.
          </p>
        )}
        {error && <p className="text-sm text-bad">{error}</p>}
      </div>
    </Modal>
  );
}

const focusStateText: Record<FinalPromptFocus['state'], string> = {
  used: 'No prompt',
  'repo-on': 'No prompt (ligado só neste repositório)',
  off: 'Fora: desligado',
  'repo-off': 'Fora: desligado neste repositório',
  'no-prompt': 'Fora: nenhum prompt ativo',
};

function PromptText({ text }: { text: string }) {
  return (
    <pre className="max-h-[42vh] overflow-auto rounded-lg bg-soft p-4 font-mono text-xs whitespace-pre-wrap">
      {text.split('\n').map((line, i) => (
        <span
          key={i}
          className={
            line.startsWith('### ')
              ? 'font-semibold text-brand'
              : line.startsWith('## ')
                ? 'font-semibold text-fg'
                : undefined
          }
        >
          {line}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

export function FinalPromptModal({
  open,
  onClose,
  initialRepo = '',
}: {
  open: boolean;
  onClose: () => void;
  initialRepo?: string;
}) {
  const [repo, setRepo] = useState(initialRepo);
  const [repos, setRepos] = useState<string[]>([]);
  const [data, setData] = useState<FinalPromptPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setRepo(initialRepo);
    api.options().then((o) => setRepos(o.repos));
  }, [open]);
  useEffect(() => {
    if (!open) return;
    setError(null);
    api
      .previewFinalPrompt(repo || undefined)
      .then(setData)
      .catch((e: Error) => setError(e.message));
  }, [open, repo]);
  const used = data?.focuses.filter((f) => f.state === 'used' || f.state === 'repo-on') ?? [];
  const out = data?.focuses.filter((f) => f.state !== 'used' && f.state !== 'repo-on') ?? [];
  return (
    <Modal
      open={open}
      wide
      title="Prompt final da revisão"
      onClose={onClose}
      footer={<Button onClick={onClose}>Fechar</Button>}
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
          <Field
            label="Ver como fica para"
            htmlFor="final-repo"
            hint="Cada repositório pode trocar o prompt base e ligar ou desligar focos."
          >
            <Select
              id="final-repo"
              value={repo}
              onChange={setRepo}
              options={[
                { value: '', label: 'Padrão (repositórios sem configuração própria)' },
                ...repos.map((r) => ({ value: r, label: r })),
              ]}
            />
          </Field>
          {data && (
            <div className="self-start pt-6 text-right text-xs text-muted">
              {data.prompt.length.toLocaleString('pt-BR')} caracteres
              <br />≈ {Math.round(data.prompt.length / 4).toLocaleString('pt-BR')} tokens
            </div>
          )}
        </div>
        {error && <p className="text-sm text-bad">{error}</p>}
        {data && (
          <>
            <div className="flex flex-col gap-2 text-sm">
              <p>
                <span className="text-muted">Prompt base: </span>
                <a
                  className="font-medium text-brand hover:underline"
                  href={href(['prompt', data.base.id])}
                  onClick={onClose}
                >
                  {data.base.name}
                </a>
                <span className="text-muted">
                  {' · '}nits {data.allowNits ? 'aceitos' : 'não aceitos'} · checks{' '}
                  {data.checks ? 'verificados' : 'não verificados'}
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-muted">Entram ({used.length}):</span>
                {used.map((f) => (
                  <Badge key={f.slug} tone="ok">
                    {f.name}
                    {f.prompts.length > 1 ? ` · ${f.prompts.length} prompts` : ''}
                    {f.state === 'repo-on' ? ' · só aqui' : ''}
                  </Badge>
                ))}
                {!used.length && (
                  <span className="text-warn">nenhum foco; o agente aponta só problemas graves.</span>
                )}
              </div>
              {out.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-1 text-muted">Ficam fora ({out.length}):</span>
                  {out.map((f) => (
                    <Badge key={f.slug} tone={f.state === 'no-prompt' ? 'warn' : 'neutral'}>
                      <span title={focusStateText[f.state]}>
                        {f.name}
                        {f.state === 'no-prompt'
                          ? ' · sem prompt ativo'
                          : f.state === 'repo-off'
                            ? ' · desligado aqui'
                            : ''}
                      </span>
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            <PromptText text={data.prompt} />
            <p className="text-xs text-muted">
              A PR, o diff e os checks são de exemplo. Numa revisão real entram os dados da PR, os
              apontamentos já publicados e os arquivos de instrução do repositório.
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}

export function PromptsPage() {
  const [creating, setCreating] = useState(false);
  const [showFinal, setShowFinal] = useState(false);
  const [editingFocus, setEditingFocus] = useState<FocusRow | null | 'new'>(null);
  const [deleting, setDeleting] = useState<FocusRow | null>(null);
  const [focuses, setFocuses] = useState<FocusOption[]>([]);
  const [promptCount, setPromptCount] = useState<number>();
  const [error, setError] = useState<string | null>(null);
  const { get, set } = useParams();
  const focusFilter = get('f_focus');
  const { version } = useAppState();
  const tab: Tab = get('tab') === 'focos' ? 'focos' : 'prompts';

  useEffect(() => {
    api.options().then((o) => {
      setFocuses(o.focuses);
      setPromptCount(o.prompts.length);
    });
  }, [creating, editingFocus, deleting, version]);

  const focusOn = (id: number | null) => focuses.find((f) => f.id === id)?.enabled ?? false;
  const filterBy = (id: number) => set({ tab: undefined, f_focus: String(id), page: undefined });

  return (
    <>
      <PageHeader
        title="Prompts"
        description="Cada revisão junta o prompt base, os dados da PR, os prompts ativos de cada foco ligado (um bloco por foco), as instruções do repositório e as regras fixas do app. O agente marca a qual foco pertence cada apontamento."
        actions={
          <>
            <Button onClick={() => setShowFinal(true)}>
              <Eye className="size-4" />
              Ver prompt final
            </Button>
            {tab === 'focos' ? (
              <Button variant="primary" onClick={() => setEditingFocus('new')}>
                <Plus className="size-4" />
                Novo foco
              </Button>
            ) : (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus className="size-4" />
                Novo prompt
              </Button>
            )}
          </>
        }
      />
      <Tabs<Tab>
        label="Seções da página de prompts"
        value={tab}
        onChange={(v) => set({ tab: v === 'prompts' ? undefined : v })}
        tabs={[
          { value: 'prompts', label: 'Prompts', count: promptCount },
          { value: 'focos', label: 'Focos', count: focuses.length || undefined },
        ]}
      />
      {error && <p className="text-sm text-bad">{error}</p>}
      {tab === 'focos' && (
        <div className="rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-sm">
          <p>
            <strong>Usar na revisão ligado</strong> = o foco entra no prompt de toda revisão, com os prompts
            ativos dele, nesta ordem. <strong>Desligado</strong> = o foco fica fora do prompt.
          </p>
          <p className="mt-1 text-xs text-muted">
            Um foco ligado sem nenhum prompt ativo também fica fora. Cada repositório pode ligar ou desligar
            focos na configuração própria, em Repositórios. Use “Ver prompt final” para conferir o
            resultado.
          </p>
        </div>
      )}
      {tab === 'focos' ? (
        <DataTable<FocusRow>
          key="focuses"
          title="Focos"
          source="focuses"
          prefix="fo_"
          rowKey={(f) => f.id}
          defaultPageSize={25}
          searchPlaceholder="Buscar foco"
          filters={[
            {
              key: 'enabled',
              label: 'Na revisão',
              options: [
                { value: 'yes', label: 'Usados na revisão' },
                { value: 'no', label: 'Fora da revisão' },
              ],
            },
          ]}
          onRowClick={(f) => filterBy(f.id)}
          empty="Nenhum foco encontrado."
          columns={[
            {
              key: 'position',
              header: 'Ordem',
              sortable: true,
              render: (f) => (
                <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  <span className="w-6 text-muted">{f.position}º</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Subir"
                    onClick={() => api.moveFocus(f.id, -1)}
                  >
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Descer"
                    onClick={() => api.moveFocus(f.id, 1)}
                  >
                    <ArrowDown className="size-4" />
                  </Button>
                </div>
              ),
            },
            {
              key: 'enabled',
              header: 'Usar na revisão',
              className: 'whitespace-nowrap',
              render: (f) => (
                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <Switch
                    label={'Usar ' + f.name + ' na revisão'}
                    checked={f.enabled}
                    onChange={(enabled) => api.updateFocus(f.id, { enabled })}
                  />
                  <span
                    className={f.enabled && f.activePrompts > 0 ? 'text-xs text-ok' : 'text-xs text-muted'}
                  >
                    {!f.enabled ? 'Fora' : f.activePrompts > 0 ? 'No prompt' : 'Fora'}
                  </span>
                </div>
              ),
            },
            {
              key: 'name',
              header: 'Foco',
              sortable: true,
              render: (f) => (
                <div className="max-w-[52ch] min-w-[24ch]">
                  <p className="font-medium">
                    {f.name} <code className="ml-1 text-xs font-normal text-muted">{f.slug}</code>
                  </p>
                  {f.description && <p className="text-xs text-muted">{f.description}</p>}
                </div>
              ),
            },
            {
              key: 'prompts',
              header: 'Prompts ativos',
              sortable: true,
              className: 'text-right whitespace-nowrap',
              render: (f) =>
                f.activePrompts === 0 && f.enabled ? (
                  <Badge tone="warn">Nenhum ativo: fica fora</Badge>
                ) : (
                  `${f.activePrompts} de ${f.prompts}`
                ),
            },
            {
              key: 'findings',
              header: 'Apontamentos',
              sortable: true,
              className: 'text-right',
              render: (f) => f.findings,
            },
            {
              key: 'actions',
              header: '',
              render: (f) => (
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button
                    size="sm"
                    variant="ghost"
                    title="Ver prompts deste foco"
                    aria-label="Ver prompts"
                    onClick={() => filterBy(f.id)}
                  >
                    <ListFilter className="size-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Editar foco"
                    onClick={() => setEditingFocus(f)}
                  >
                    <Pencil className="size-4" />
                  </Button>
                  {!f.builtin && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label="Excluir foco"
                      onClick={() => setDeleting(f)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      ) : (
        <DataTable<PromptRow>
          key="prompts"
          title="Prompts"
          source="prompts"
          rowKey={(p) => p.id}
          searchPlaceholder="Buscar por nome ou descrição"
          filters={[
            {
              key: 'kind',
              label: 'Categoria',
              options: promptKinds.map((k) => ({ value: k, label: promptKindText[k] })),
            },
            {
              key: 'focus',
              label: 'Foco',
              options: focuses.map((f) => ({ value: String(f.id), label: f.name })),
            },
            {
              key: 'state',
              label: 'Situação',
              options: [
                { value: 'active', label: 'Em uso' },
                { value: 'inactive', label: 'Inativos' },
              ],
            },
          ]}
          toolbar={
            focusFilter ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => set({ f_focus: undefined, page: undefined })}
              >
                Limpar foco
              </Button>
            ) : undefined
          }
          onRowClick={(p) => go(['prompt', p.id])}
          empty="Nenhum prompt encontrado."
          columns={[
            {
              key: 'name',
              header: 'Prompt',
              sortable: true,
              render: (p) => (
                <div className="max-w-[44ch]">
                  <p className="font-medium">{p.name}</p>
                  {p.description && <p className="truncate text-xs text-muted">{p.description}</p>}
                </div>
              ),
            },
            {
              key: 'kind',
              header: 'Categoria',
              sortable: true,
              className: 'whitespace-nowrap',
              render: (p) =>
                p.kind === 'focus' ? <span>Foco · {p.focusName}</span> : promptKindText[p.kind],
            },
            {
              key: 'state',
              header: 'Uso',
              render: (p) => (
                <div className="flex flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
                  {p.kind === 'focus' && (
                    <span className="flex items-center gap-2">
                      <Switch
                        label={'Usar ' + p.name + ' no prompt do foco'}
                        checked={p.enabled}
                        onChange={(enabled) =>
                          api.setPromptFocus(p.id, { enabled }).catch((e: Error) => setError(e.message))
                        }
                      />
                      <span
                        className={
                          p.enabled && focusOn(p.focusId) ? 'text-xs text-ok' : 'text-xs text-muted'
                        }
                      >
                        {!p.enabled ? 'Fora' : focusOn(p.focusId) ? 'No prompt' : 'Fora: foco desligado'}
                      </span>
                    </span>
                  )}
                  {p.isDefault && <Badge tone="brand">Padrão</Badge>}
                  {p.repos > 0 && <Badge>{p.repos} repositório(s)</Badge>}
                </div>
              ),
            },
            {
              key: 'rounds',
              header: 'Rodadas',
              sortable: true,
              className: 'text-right',
              render: (p) => p.rounds,
            },
            {
              key: 'changes',
              header: 'Mudanças',
              className: 'text-right',
              render: (p) => (p.kind === 'confirm' ? '—' : percent(p.changes, p.rounds)),
            },
            {
              key: 'findings',
              header: 'Apont./rodada',
              className: 'text-right whitespace-nowrap',
              render: (p) =>
                p.findingsAvg === null || p.kind === 'confirm' ? '—' : p.findingsAvg.toFixed(1),
            },
            {
              key: 'updatedAt',
              header: 'Atualizado',
              sortable: true,
              className: 'whitespace-nowrap',
              render: (p) => time(p.updatedAt),
            },
          ]}
        />
      )}
      <FinalPromptModal open={showFinal} onClose={() => setShowFinal(false)} />
      <NewPromptModal
        open={creating}
        onClose={() => setCreating(false)}
        initialFocus={focusFilter ? Number(focusFilter) : undefined}
      />
      <FocusModal
        open={editingFocus !== null}
        focus={editingFocus === 'new' ? null : editingFocus}
        onClose={() => setEditingFocus(null)}
      />
      <ConfirmDialog
        open={!!deleting}
        title={`Excluir o foco “${deleting?.name}”?`}
        confirmLabel="Excluir foco e prompts"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const f = deleting!;
          setDeleting(null);
          api.deleteFocus(f.id).catch((e: Error) => setError(e.message));
        }}
      >
        Os {deleting?.prompts} prompt(s) deste foco também serão excluídos, e as configurações de
        repositório que ligavam ou desligavam este foco voltam ao padrão. Os apontamentos antigos continuam
        marcados com <code>{deleting?.slug}</code>.
      </ConfirmDialog>
    </>
  );
}
