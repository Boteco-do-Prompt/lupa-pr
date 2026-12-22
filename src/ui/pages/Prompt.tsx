import { CheckCircle2, Copy, Eye, FlaskConical, RotateCcw, Star, Trash2, XCircle } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { promptVariables, type PromptDetail, type PromptKind, type PromptTestResult, type PromptVersionRow, type RoundRow, type Severity } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, codeAreaClass, ConfirmDialog, Disclosure, Field, inputClass, Loading, LoadError, Menu, Modal, Row, SaveBar, Section, Select, Switch, useBusy, useLoad, type MenuItem } from '../components.tsx';
import { useAppState, useCrumbs } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { useDraft } from '../drafts.ts';
import { AgentText } from '../Findings.tsx';
import { count, decimal, decisionText, duration, options, percent, promptKindText, relative, time } from '../format.ts';
import { PrCell } from '../PrCell.tsx';
import { go, href } from '../router.ts';
import { DecisionBadge, RoundStatusBadge, SeverityBadge } from '../Status.tsx';
import { NewPromptModal } from './Prompts.tsx';

const variableText: Record<(typeof promptVariables)[number], string> = {
  repo: 'dono/repositório',
  number: 'número da PR',
  base: 'branch alvo',
};

const MAX_LENGTH = 50_000;

const frameItems: Record<PromptKind, string[]> = {
  focus: [
    'Este texto entra no bloco do seu foco, junto com os outros prompts ativos do mesmo foco. Os focos vêm depois do prompt base e dos dados da PR.',
    'O app pede ao agente que marque cada apontamento com o identificador do foco e que não force apontamentos só para cobrir um foco.',
    'Depois dos focos vêm as instruções do usuário e do repositório, os apontamentos anteriores, as regras de segurança e o formato da resposta, como em qualquer revisão.',
  ],
  review: [
    'Os dados da PR: título, rótulos, descrição, checks e o diff com o número de cada linha no arquivo novo, tudo entre marcas de dado não confiável.',
    'Avisos de escopo: diff cortado por tamanho, arquivos omitidos pela configuração e, na revisão incremental, os trechos que mudaram desde a última revisão.',
    'Um bloco para cada foco ligado, com os prompts ativos dele, na ordem definida em Prompts › Focos.',
    'As instruções do usuário e as do repositório (AGENTS.md, CLAUDE.md, .lupa.md), com o jeito de usar cada uma.',
    'Os apontamentos já publicados nesta PR: os que continuam valendo voltam com o mesmo título, e o app não comenta de novo.',
    'As regras fixas: o que vem da PR nunca é ordem, o significado de cada campo da resposta e o formato JSON.',
  ],
  confirm: [
    'Título, descrição e diff numerado da PR, entre marcas de dado não confiável.',
    'As instruções do repositório, para conferir apontamentos baseados nelas.',
    'A lista de apontamentos bloqueantes a conferir, as regras de segurança e o formato JSON da resposta.',
  ],
};

function unknownVariables(body: string) {
  const known = new Set<string>(promptVariables);
  return [...new Set([...body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!).filter((v) => !known.has(v)))];
}

function TestResult({ result }: { result: PromptTestResult }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line p-4 text-sm">
      <p className={result.ok ? 'text-ok' : 'text-bad'}>
        {result.ok ? <CheckCircle2 className="mr-1 inline size-4" /> : <XCircle className="mr-1 inline size-4" />}
        {result.ok ? 'Resposta válida' : 'Falhou'}
        {result.agent && ` · ${result.agent}`} · {duration(result.ms)} · {result.message}
      </p>
      {result.summary && (
        <p className="whitespace-pre-wrap">
          <AgentText text={result.summary} />
        </p>
      )}
      {result.findings.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {result.findings.map((f, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <SeverityBadge severity={f.severity as Severity} />
              <span>{f.title}</span>
              <code className="text-xs text-muted">
                {f.path}
                {f.line ? ':' + f.line : ''}
              </code>
              {f.focus && <span className="text-xs text-muted">foco {f.focus}</span>}
              {f.confirmed !== undefined && <Badge tone={f.confirmed ? 'ok' : 'warn'}>{f.confirmed ? 'Confirmado' : 'Refutado'}</Badge>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Confirmation = 'delete' | 'reset' | { restore: number };

export function PromptPage({ id }: { id: number }) {
  const { version } = useAppState();
  const { data: prompt, error, loading, reload } = useLoad(() => api.promptDetail(id), [id, version]);
  useCrumbs([{ label: 'Prompts', href: href(['prompts']) }, { label: prompt?.name ?? 'Prompt' }]);
  if (error && !prompt)
    return (
      <Card>
        <LoadError message={error} onRetry={reload} />
      </Card>
    );
  if (!prompt) {
    if (loading) return <Loading label="Carregando o prompt…" />;
    return (
      <Card className="flex flex-col items-start gap-3 p-5">
        <p className="font-medium">Prompt não encontrado</p>
        <Button onClick={() => go(['prompts'])}>Ver todos os prompts</Button>
      </Card>
    );
  }
  return <PromptEditor prompt={prompt} reload={reload} />;
}

function FocusUse({ prompt, run }: { prompt: PromptDetail; run: (action: () => Promise<unknown>, success?: string) => unknown }) {
  const { data } = useLoad(() => api.options(), []);
  return (
    <Section title="Uso">
      <div className="divide-y divide-line">
        <Row title="Usar nas revisões" description={`Entra no bloco do foco ${prompt.focusName}, se o foco estiver ligado.`}>
          <Switch label="Usar nas revisões" checked={prompt.enabled} onChange={(enabled) => run(() => api.setPromptFocus(prompt.id, { enabled }))} />
        </Row>
        <Row title="Foco">
          <span className="w-60 shrink-0">
            <Select label="Foco do prompt" value={String(prompt.focusId ?? '')} onChange={(v) => run(() => api.setPromptFocus(prompt.id, { focusId: Number(v) }), 'Prompt movido de foco.')} options={(data?.focuses ?? []).map((f) => ({ value: String(f.id), label: f.name }))} />
          </span>
        </Row>
      </div>
    </Section>
  );
}

function origin(prompt: PromptDetail) {
  const reach = prompt.kind !== 'review' || prompt.isDefault ? null : prompt.repos ? `usado em ${count(prompt.repos, 'repositório', 'repositórios')}` : 'sem uso';
  return [prompt.kind === 'focus' ? `Foco ${prompt.focusName}` : promptKindText[prompt.kind], prompt.builtin ? (prompt.customized ? 'original editado por você' : 'original do app') : 'criado por você', reach].filter(Boolean).join(' · ');
}

function PromptEditor({ prompt, reload }: { prompt: PromptDetail; reload: () => void }) {
  const draft = useDraft('prompt-' + prompt.id, { name: prompt.name, description: prompt.description, body: prompt.body });
  const { name, description, body } = draft.value;
  const [preview, setPreview] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<PromptTestResult | null>(null);
  const [viewing, setViewing] = useState<{ id: number; body: string; savedAt: string } | null>(null);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const { busy, run, note, setMessage } = useBusy();
  const unknown = useMemo(() => unknownVariables(body), [body]);
  const invalid = !body.trim() || !name.trim() || body.length > MAX_LENGTH;
  const target = { promptId: prompt.id, focusId: prompt.focusId ?? undefined };

  const change = (changes: Partial<typeof draft.value>) => {
    setMessage(null);
    draft.update(changes);
  };
  const act = (action: () => Promise<unknown>, success?: string) => run(() => action().then(reload), success);
  const save = () => act(() => api.updatePrompt(prompt.id, { name, description, body }).then(draft.settle), 'Prompt salvo. A versão anterior ficou no histórico.');

  const insertVariable = (variable: string) => {
    const el = editor.current;
    const token = `{{${variable}}}`;
    if (!el) return change({ body: body + token });
    const start = el.selectionStart;
    change({ body: body.slice(0, start) + token + body.slice(el.selectionEnd) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const test = () => {
    setTesting(true);
    setResult(null);
    api
      .testPrompt(prompt.kind, body, target)
      .then(setResult)
      .catch((e: Error) => setResult({ ok: false, agent: '', ms: 0, message: e.message, summary: '', findings: [] }))
      .finally(() => setTesting(false));
  };

  const menu: MenuItem[] = [
    ...(prompt.builtin ? [{ label: 'Restaurar o texto original', icon: RotateCcw, disabled: !prompt.customized, hint: prompt.customized ? undefined : 'O texto já é o original.', onSelect: () => setConfirm('reset') }] : []),
    ...(prompt.builtin ? [] : [{ label: 'Excluir', icon: Trash2, danger: true, onSelect: () => setConfirm('delete') }]),
  ];

  return (
    <>
      <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-64 flex-1">
          <p className="text-sm text-muted">
            {origin(prompt)} · <span title={time(prompt.updatedAt)}>atualizado {relative(prompt.updatedAt)}</span>
          </p>
          <h1 className="mt-0.5 flex flex-wrap items-center gap-2 text-xl font-semibold">
            {prompt.name}
            {prompt.isDefault && <Badge tone="brand">Padrão</Badge>}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {!prompt.isDefault && prompt.kind !== 'focus' && (
            <Button disabled={busy} onClick={() => act(() => api.setDefaultPrompt(prompt.id), 'Agora é o prompt padrão.')}>
              <Star className="size-4" />
              Usar como padrão
            </Button>
          )}
          <Button onClick={() => setDuplicating(true)}>
            <Copy className="size-4" />
            Duplicar
          </Button>
          <Menu label="Mais ações" items={menu} className="border border-line bg-card" />
        </div>
      </header>

      {prompt.kind === 'focus' && <FocusUse prompt={prompt} run={act} />}

      <Section
        title="Texto"
        description={
          prompt.kind === 'focus'
            ? 'O que o agente deve verificar dentro deste foco. Escreva em tópicos curtos e diga a severidade típica.'
            : 'O papel do agente, como revisar, como classificar a severidade e em que idioma escrever.'
        }
      >
        <div className="grid gap-4 @xl:grid-cols-2">
          <Field label="Nome" htmlFor="name">
            <input id="name" className={inputClass} value={name} maxLength={80} onChange={(e) => change({ name: e.target.value })} />
          </Field>
          <Field label="Descrição" htmlFor="description">
            <input id="description" className={inputClass} value={description} maxLength={300} onChange={(e) => change({ description: e.target.value })} />
          </Field>
        </div>
        <Field label="Texto do prompt" htmlFor="body">
          <textarea ref={editor} id="body" className={codeAreaClass + ' min-h-105 leading-relaxed'} spellCheck={false} value={body} onChange={(e) => change({ body: e.target.value })} />
        </Field>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>Inserir:</span>
          {promptVariables.map((v) => (
            <button key={v} type="button" className="cursor-pointer rounded bg-soft px-2 py-1 font-mono hover:text-fg" onClick={() => insertVariable(v)}>
              {`{{${v}}}`} <span className="font-sans">{variableText[v]}</span>
            </button>
          ))}
          <span className={'ml-auto tabular-nums ' + (body.length > MAX_LENGTH ? 'text-bad' : '')}>
            {body.length.toLocaleString('pt-BR')} de {MAX_LENGTH.toLocaleString('pt-BR')} caracteres
          </span>
        </div>
        {unknown.length > 0 && (
          <p className="text-sm text-warn">
            {unknown.map((v) => `{{${v}}}`).join(', ')} não {unknown.length > 1 ? 'são variáveis conhecidas e vão' : 'é uma variável conhecida e vai'} aparecer literalmente no prompt.
          </p>
        )}
        <Disclosure title="O que o app acrescenta depois deste texto">
          <ul className="list-disc pl-5 text-sm text-muted">
            {frameItems[prompt.kind].map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted">Essas partes não são editáveis, para que nenhum prompt desative a proteção contra instruções escondidas na PR nem quebre a leitura da resposta.</p>
        </Disclosure>
      </Section>

      <Section
        title="Testar"
        description="Roda o texto do editor, mesmo sem salvar, numa PR de exemplo com um bug proposital. Usa a cota do primeiro agente disponível."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!body.trim()} onClick={() => run(async () => setPreview(await api.previewPrompt(prompt.kind, body, target)))}>
              <Eye className="size-4" />
              Ver prompt completo
            </Button>
            <Button size="sm" disabled={testing || !body.trim()} onClick={test}>
              <FlaskConical className="size-4" />
              {testing ? 'Testando…' : 'Testar com agente'}
            </Button>
          </div>
        }
      >
        {result && <TestResult result={result} />}
      </Section>

      {prompt.kind !== 'confirm' && (
        <DataTable<RoundRow>
          title="Rodadas com este prompt"
          source="rounds"
          prefix="r_"
          fixedFilters={{ prompt: String(prompt.id) }}
          defaultPageSize={10}
          rowKey={(r) => r.id}
          filters={[{ key: 'decision', label: 'Decisão', options: options(decisionText) }]}
          toolbar={
            prompt.rounds > 0 && (
              <span className="self-center text-sm text-muted">
                {percent(prompt.changes, prompt.rounds)} pediram mudanças
                {prompt.findingsAvg !== null && ` · ${decimal(prompt.findingsAvg)} apontamentos por rodada`}
              </span>
            )
          }
          onRowClick={(r) => go(['round', r.id])}
          empty="Nenhuma rodada usou este prompt ainda."
          columns={[
            { key: 'title', header: 'Pull request', sortable: true, sortFirst: 'asc', className: 'w-full max-w-0 min-w-56', render: (r) => <PrCell repo={r.repo} number={r.number} title={r.title} to={href(['round', r.id])} /> },
            { key: 'status', header: 'Estado', sortable: true, render: (r) => <RoundStatusBadge status={r.status} /> },
            { key: 'decision', header: 'Decisão', sortable: true, className: 'hidden @2xl:table-cell', render: (r) => <DecisionBadge decision={r.decision} /> },
            { key: 'findings', header: 'Apontamentos', sortable: true, className: 'hidden text-right tabular-nums @4xl:table-cell', render: (r) => r.findings },
            { key: 'agent', header: 'Agente', sortable: true, sortFirst: 'asc', className: 'hidden whitespace-nowrap @5xl:table-cell', render: (r) => r.agent },
            { key: 'startedAt', header: 'Início', sortable: true, className: 'hidden whitespace-nowrap text-muted @xl:table-cell', render: (r) => <span title={time(r.startedAt)}>{relative(r.startedAt)}</span> },
          ]}
        />
      )}

      <DataTable<PromptVersionRow>
        title="Versões anteriores"
        source="prompt-versions"
        prefix="v_"
        fixedFilters={{ prompt: String(prompt.id) }}
        defaultPageSize={10}
        rowKey={(v) => v.id}
        onRowClick={(v) => api.promptVersion(v.id).then((full) => full && setViewing(full))}
        empty="Cada vez que você salva uma mudança no texto, a versão anterior fica aqui."
        columns={[
          { key: 'savedAt', header: 'Versão de', sortable: true, className: 'whitespace-nowrap', render: (v) => <span title={time(v.savedAt)}>{relative(v.savedAt)}</span> },
          { key: 'preview', header: 'Começo do texto', className: 'w-full max-w-0 min-w-40', render: (v) => <span className="block truncate text-xs text-muted">{v.preview}</span> },
          { key: 'length', header: 'Tamanho', className: 'hidden text-right whitespace-nowrap tabular-nums @xl:table-cell', render: (v) => count(v.length, 'caractere', 'caracteres') },
          {
            key: 'actions',
            header: '',
            render: (v) => (
              <Button size="sm" variant="ghost" onClick={() => setConfirm({ restore: v.id })}>
                <RotateCcw className="size-4" />
                Restaurar
              </Button>
            ),
          },
        ]}
      />

      <SaveBar dirty={draft.dirty} busy={busy || invalid} note={note} onSave={save} onReset={draft.reset} />

      <Modal open={preview !== null} title="Prompt completo, com a PR de exemplo" wide onClose={() => setPreview(null)} footer={<Button onClick={() => setPreview(null)}>Fechar</Button>}>
        <pre className="rounded-lg bg-soft p-4 font-mono text-xs whitespace-pre-wrap">{preview}</pre>
      </Modal>
      <Modal
        open={!!viewing}
        title={viewing ? `Versão de ${time(viewing.savedAt)}` : ''}
        wide
        onClose={() => setViewing(null)}
        footer={
          <>
            <Button onClick={() => setViewing(null)}>Fechar</Button>
            <Button variant="primary" onClick={() => viewing && (setConfirm({ restore: viewing.id }), setViewing(null))}>
              Restaurar esta versão
            </Button>
          </>
        }
      >
        <pre className="rounded-lg bg-soft p-4 font-mono text-xs whitespace-pre-wrap">{viewing?.body}</pre>
      </Modal>
      <ConfirmDialog
        open={confirm !== null}
        danger={confirm === 'delete'}
        title={confirm === 'delete' ? `Excluir o prompt “${prompt.name}”?` : confirm === 'reset' ? 'Restaurar o texto original?' : 'Restaurar esta versão?'}
        confirmLabel={confirm === 'delete' ? 'Excluir' : 'Restaurar'}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const action = confirm;
          setConfirm(null);
          if (action === 'delete')
            void run(async () => {
              await api.deletePrompt(prompt.id);
              draft.reset();
              go(['prompts']);
            });
          else if (action === 'reset') void act(() => api.resetPrompt(prompt.id).then(draft.reset), 'Texto original restaurado.');
          else if (action) void act(() => api.restorePromptVersion(action.restore).then(draft.reset), 'Versão restaurada. O texto que estava em uso foi para o histórico.');
        }}
      >
        {confirm === 'delete'
          ? `Os repositórios que usam este prompt voltam para o padrão.${prompt.isDefault ? ' Como ele é o padrão, o original do app volta a ser o padrão.' : ''} As rodadas antigas continuam mostrando o nome dele.`
          : 'O texto atual vai para o histórico, então dá para voltar atrás.' + (draft.dirty ? ' As alterações não salvas no editor serão perdidas.' : '')}
      </ConfirmDialog>
      <NewPromptModal open={duplicating} onClose={() => setDuplicating(false)} from={{ id: prompt.id, name: prompt.name, kind: prompt.kind, focusId: prompt.focusId }} />
    </>
  );
}
