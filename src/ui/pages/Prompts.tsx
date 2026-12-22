import { Eye, ListFilter, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  promptKinds,
  type FinalPromptFocus,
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
  LoadError,
  Loading,
  Menu,
  Modal,
  PageHeader,
  Select,
  Switch,
  Tabs,
  textareaClass,
  useBusy,
  useLoad,
} from '../components.tsx';
import { DataTable } from '../DataTable.tsx';
import { count, percent, promptKindText, relative, time } from '../format.ts';
import { useAppState } from '../context.ts';
import { OrderButtons } from '../OrderButtons.tsx';
import { Picker } from '../Picker.tsx';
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
            className={textareaClass}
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
    <pre className="rounded-lg bg-soft p-4 font-mono text-xs whitespace-pre-wrap">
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

function FocusNames({ label, focuses, render }: { label: string; focuses: FinalPromptFocus[]; render: (f: FinalPromptFocus) => ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="mr-1 text-muted">
        {label} ({focuses.length}):
      </span>
      {focuses.map(render)}
    </div>
  );
}

function FinalPromptModal({ onClose }: { onClose: () => void }) {
  const [repo, setRepo] = useState('');
  const { data: choices } = useLoad(() => api.options(), []);
  const { data, error, reload } = useLoad(() => api.previewFinalPrompt(repo || undefined), [repo]);
  const used = data?.focuses.filter((f) => f.state === 'used' || f.state === 'repo-on') ?? [];
  const out = data?.focuses.filter((f) => f.state !== 'used' && f.state !== 'repo-on') ?? [];
  return (
    <Modal open wide title="Prompt final da revisão" onClose={onClose} footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="flex flex-col gap-4">
        <Field label="Ver como fica em" htmlFor="final-repo" hint="Cada repositório pode trocar o prompt base e escolher os focos.">
          <Picker
            id="final-repo"
            label="Ver como fica em"
            searchPlaceholder="Buscar repositório"
            value={repo}
            onChange={setRepo}
            options={[{ value: '', label: 'Repositórios com as regras gerais' }, ...(choices?.repos ?? []).map((r) => ({ value: r, label: r }))]}
          />
        </Field>
        {error ? (
          <LoadError message={error} onRetry={reload} />
        ) : !data ? (
          <Loading />
        ) : (
          <>
            <div className="flex flex-col gap-2 text-sm">
              <p>
                <span className="text-muted">Prompt base: </span>
                <a className="font-medium text-brand hover:underline" href={href(['prompt', data.base.id])} onClick={onClose}>
                  {data.base.name}
                </a>
                <span className="text-muted">
                  {' · '}detalhes {data.allowNits ? 'aceitos' : 'não aceitos'} · checks {data.checks ? 'verificados' : 'não verificados'} · {data.prompt.length.toLocaleString('pt-BR')} caracteres (cerca de{' '}
                  {Math.round(data.prompt.length / 4).toLocaleString('pt-BR')} tokens)
                </span>
              </p>
              {used.length ? (
                <FocusNames
                  label="Focos que entram"
                  focuses={used}
                  render={(f) => (
                    <Badge key={f.slug} tone="ok">
                      {f.name}
                      {f.prompts.length > 1 && ` · ${f.prompts.length} prompts`}
                      {f.state === 'repo-on' && ' · só aqui'}
                    </Badge>
                  )}
                />
              ) : (
                <p className="text-warn">Nenhum foco entra: o agente aponta só problemas graves.</p>
              )}
              {out.length > 0 && (
                <FocusNames
                  label="Focos de fora"
                  focuses={out}
                  render={(f) => (
                    <Badge key={f.slug} tone={f.state === 'no-prompt' ? 'warn' : 'neutral'}>
                      <span title={focusStateText[f.state]}>
                        {f.name}
                        {f.state === 'no-prompt' ? ' · sem prompt ativo' : f.state === 'repo-off' ? ' · desligado aqui' : ''}
                      </span>
                    </Badge>
                  )}
                />
              )}
            </div>
            <p className="text-xs text-muted">
              A PR, o diff e os checks são de exemplo. Numa revisão real entram os dados da PR, os apontamentos já publicados e os arquivos de instrução do repositório.
            </p>
            <PromptText text={data.prompt} />
          </>
        )}
      </div>
    </Modal>
  );
}

function FocusTable({ onEdit, onDelete }: { onEdit: (f: FocusRow) => void; onDelete: (f: FocusRow) => void }) {
  const { set } = useParams();
  const { run, note } = useBusy();
  const showPrompts = (id: number) => set({ tab: undefined, f_focus: String(id), page: undefined });
  return (
    <>
      <p className="max-w-[90ch] text-sm text-muted">
        Um foco ligado acrescenta ao prompt de toda revisão os prompts ativos dele, nesta ordem. Sem nenhum prompt ativo, ele fica de fora. Cada repositório pode ligar ou desligar focos nas próprias regras.
      </p>
      {note}
      <DataTable<FocusRow>
        key="focuses"
        source="focuses"
        prefix="fo_"
        rowKey={(f) => f.id}
        defaultPageSize={25}
        searchPlaceholder="Buscar foco"
        filters={[
          {
            key: 'enabled',
            label: 'Revisão',
            options: [
              { value: 'yes', label: 'Usados' },
              { value: 'no', label: 'Desligados' },
            ],
          },
        ]}
        onRowClick={(f) => showPrompts(f.id)}
        empty="Nenhum foco encontrado."
        columns={[
          {
            key: 'position',
            header: 'Ordem',
            sortable: true,
            sortFirst: 'asc',
            className: 'w-20',
            render: (f) => <OrderButtons position={f.position} name={f.name} onMove={(delta) => void run(() => api.moveFocus(f.id, delta))} />,
          },
          {
            key: 'name',
            header: 'Foco',
            sortable: true,
            sortFirst: 'asc',
            className: 'w-full max-w-0 min-w-56',
            render: (f) => (
              <div className="min-w-0">
                <span className="font-medium">{f.name}</span>
                {f.description && <span className="line-clamp-2 text-xs text-muted">{f.description}</span>}
              </div>
            ),
          },
          {
            key: 'prompts',
            header: 'Prompts ativos',
            sortable: true,
            className: 'whitespace-nowrap',
            render: (f) => (f.activePrompts === 0 && f.enabled ? <Badge tone="warn">Nenhum: fica de fora</Badge> : `${f.activePrompts} de ${f.prompts}`),
          },
          { key: 'findings', header: 'Apontamentos', sortable: true, className: 'hidden text-right tabular-nums @3xl:table-cell', render: (f) => f.findings },
          { key: 'enabled', header: 'Usar', render: (f) => <Switch label={`Usar o foco ${f.name}`} checked={f.enabled} onChange={(enabled) => void run(() => api.updateFocus(f.id, { enabled }))} /> },
          {
            key: 'actions',
            header: '',
            className: 'w-10',
            render: (f) => (
              <Menu
                label={`Ações do foco ${f.name}`}
                items={[
                  { label: 'Ver os prompts', icon: ListFilter, onSelect: () => showPrompts(f.id) },
                  { label: 'Editar', icon: Pencil, onSelect: () => onEdit(f) },
                  { label: 'Excluir', icon: Trash2, danger: true, disabled: f.builtin, hint: f.builtin ? 'Focos do app não podem ser excluídos. Desligue para não usar.' : undefined, onSelect: () => onDelete(f) },
                ]}
              />
            ),
          },
        ]}
      />
    </>
  );
}

function PromptTable({ focuses }: { focuses: FocusOption[] }) {
  const { run, note } = useBusy();
  const focusOn = (id: number | null) => focuses.find((f) => f.id === id)?.enabled ?? false;
  return (
    <>
      {note}
      <DataTable<PromptRow>
        key="prompts"
        source="prompts"
        rowKey={(p) => p.id}
        searchPlaceholder="Buscar nome ou descrição"
        filters={[
          { key: 'kind', label: 'Categoria', options: promptKinds.map((k) => ({ value: k, label: promptKindText[k] })) },
          { key: 'focus', label: 'Foco', options: focuses.map((f) => ({ value: String(f.id), label: f.name })) },
          {
            key: 'state',
            label: 'Uso',
            options: [
              { value: 'active', label: 'Em uso' },
              { value: 'inactive', label: 'Sem uso' },
            ],
          },
        ]}
        onRowClick={(p) => go(['prompt', p.id])}
        empty="Nenhum prompt encontrado."
        columns={[
          {
            key: 'name',
            header: 'Prompt',
            sortable: true,
            sortFirst: 'asc',
            className: 'w-full max-w-0 min-w-56',
            render: (p) => (
              <div className="min-w-0">
                <a href={href(['prompt', p.id])} className="rounded font-medium hover:text-brand">
                  {p.name}
                </a>
                {p.description && (
                  <span className="block truncate text-xs text-muted" title={p.description}>
                    {p.description}
                  </span>
                )}
              </div>
            ),
          },
          {
            key: 'kind',
            header: 'Categoria',
            sortable: true,
            className: 'hidden whitespace-nowrap @2xl:table-cell',
            render: (p) => (
              <div>
                {promptKindText[p.kind]}
                {p.kind === 'focus' && p.focusName !== p.name && <span className="block text-xs text-muted">{p.focusName}</span>}
              </div>
            ),
          },
          {
            key: 'rounds',
            header: 'Resultado',
            sortable: true,
            className: 'hidden whitespace-nowrap text-muted @3xl:table-cell',
            render: (p) =>
              p.kind === 'confirm' || !p.rounds ? (
                '—'
              ) : (
                <div>
                  <span className="text-fg">{count(p.rounds, 'rodada', 'rodadas')}</span>
                  <span className="block text-xs">{percent(p.changes, p.rounds)} pediram mudanças</span>
                </div>
              ),
          },
          { key: 'updatedAt', header: 'Atualizado', sortable: true, className: 'hidden whitespace-nowrap text-muted @4xl:table-cell', render: (p) => <span title={time(p.updatedAt)}>{relative(p.updatedAt)}</span> },
          {
            key: 'state',
            header: 'Uso',
            render: (p) =>
              p.kind === 'focus' ? (
                <div className="flex flex-col items-start gap-0.5">
                  <Switch label={`Usar ${p.name} no foco`} checked={p.enabled} onChange={(enabled) => void run(() => api.setPromptFocus(p.id, { enabled }))} />
                  {p.enabled && !focusOn(p.focusId) && <span className="text-xs whitespace-nowrap text-muted">foco desligado</span>}
                </div>
              ) : p.isDefault ? (
                <Badge tone="brand">Padrão</Badge>
              ) : (
                <span className="text-xs whitespace-nowrap text-muted">{p.repos ? count(p.repos, 'repositório', 'repositórios') : 'Sem uso'}</span>
              ),
          },
        ]}
      />
    </>
  );
}

export function PromptsPage() {
  const [creating, setCreating] = useState(false);
  const [showFinal, setShowFinal] = useState(false);
  const [editingFocus, setEditingFocus] = useState<FocusRow | null | 'new'>(null);
  const [deleting, setDeleting] = useState<FocusRow | null>(null);
  const { version } = useAppState();
  const { get, getAll, set } = useParams();
  const { data } = useLoad(() => api.options(), [version]);
  const { run, note } = useBusy();
  const focuses = data?.focuses ?? [];
  const [focusFilter] = getAll('f_focus');
  const tab: Tab = get('tab') === 'focos' ? 'focos' : 'prompts';

  return (
    <>
      <PageHeader
        title="Prompts"
        description="O que o app pede ao agente. Cada revisão junta um prompt base, os focos ligados, as instruções do repositório e as regras fixas do app."
        actions={
          <>
            <Button onClick={() => setShowFinal(true)}>
              <Eye className="size-4" />
              Ver prompt final
            </Button>
            <Button variant="primary" onClick={() => (tab === 'focos' ? setEditingFocus('new') : setCreating(true))}>
              <Plus className="size-4" />
              {tab === 'focos' ? 'Novo foco' : 'Novo prompt'}
            </Button>
          </>
        }
      />
      <Tabs<Tab>
        label="Prompts e focos"
        value={tab}
        onChange={(v) => set({ tab: v === 'prompts' ? undefined : v })}
        tabs={[
          { value: 'prompts', label: 'Prompts', count: data?.prompts.length },
          { value: 'focos', label: 'Focos', count: data?.focuses.length },
        ]}
      />
      {note}
      {tab === 'focos' ? <FocusTable onEdit={setEditingFocus} onDelete={setDeleting} /> : <PromptTable focuses={focuses} />}
      {showFinal && <FinalPromptModal onClose={() => setShowFinal(false)} />}
      <NewPromptModal open={creating} onClose={() => setCreating(false)} initialFocus={focusFilter ? Number(focusFilter) : undefined} />
      <FocusModal open={editingFocus !== null} focus={editingFocus === 'new' ? null : editingFocus} onClose={() => setEditingFocus(null)} />
      <ConfirmDialog
        open={!!deleting}
        danger
        title={`Excluir o foco “${deleting?.name}”?`}
        confirmLabel="Excluir foco e prompts"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const f = deleting!;
          setDeleting(null);
          void run(() => api.deleteFocus(f.id), `Foco “${f.name}” excluído.`);
        }}
      >
        {deleting && count(deleting.prompts, 'prompt deste foco também sai', 'prompts deste foco também saem')}. As regras próprias dos repositórios deixam de citar este foco, e os apontamentos antigos
        continuam marcados com ele.
      </ConfirmDialog>
    </>
  );
}
