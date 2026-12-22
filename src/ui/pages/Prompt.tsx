import { CheckCircle2, Copy, Eye, FlaskConical, RotateCcw, Star, Trash2, XCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { promptVariables, type PromptDetail, type PromptKind, type PromptTestResult, type PromptVersionRow, type RoundRow, type Severity } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, ConfirmDialog, Field, inputClass, Modal, Section, Select, Switch, textareaClass, useBusy } from '../components.tsx';
import { useAppState, useCrumbs } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { decisionText, duration, options, percent, promptKindText, time } from '../format.ts';
import { go, href } from '../router.ts';
import { DecisionBadge, RoundStatusBadge, SeverityBadge } from '../Status.tsx';
import { PrCell } from './Overview.tsx';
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
      {result.summary && <p className="whitespace-pre-wrap">{result.summary}</p>}
      {result.findings.length > 0 && (
        <ul className="flex flex-col gap-1">
          {result.findings.map((f, i) => (
            <li key={i} className="flex items-center gap-2">
              <SeverityBadge severity={f.severity as Severity} />
              <span>{f.title}</span>
              <code className="text-xs text-muted">
                {f.path}
                {f.line ? ':' + f.line : ''}
              </code>
              {f.focus && <Badge>{f.focus}</Badge>}
              {f.confirmed !== undefined && <Badge tone={f.confirmed ? 'ok' : 'warn'}>{f.confirmed ? 'Confirmado' : 'Refutado'}</Badge>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PromptPage({ id }: { id: number }) {
  const { version } = useAppState();
  const [prompt, setPrompt] = useState<PromptDetail | null | undefined>(undefined);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<PromptTestResult | null>(null);
  const [viewing, setViewing] = useState<{ id: number; body: string; savedAt: string } | null>(null);
  const [confirm, setConfirm] = useState<'delete' | 'reset' | { restore: number } | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const { busy, run, note } = useBusy();
  const [focuses, setFocuses] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    api.options().then((o) => setFocuses(o.focuses));
  }, []);

  useCrumbs([{ label: 'Configuração' }, { label: 'Prompts', href: href(['prompts']) }, { label: prompt?.name ?? 'Prompt' }]);

  const dirty = !!prompt && (name !== prompt.name || description !== prompt.description || body !== prompt.body);

  useEffect(() => {
    api.promptDetail(id).then((p) => {
      setPrompt(p);
      if (p && !dirty) {
        setName(p.name);
        setDescription(p.description);
        setBody(p.body);
      }
    });
  }, [id, version]);

  const unknown = useMemo(() => unknownVariables(body), [body]);

  if (prompt === undefined) return <p className="text-muted">Carregando…</p>;
  if (prompt === null) return <p>Prompt não encontrado.</p>;

  const load = (p: PromptDetail) => {
    setPrompt(p);
    setName(p.name);
    setDescription(p.description);
    setBody(p.body);
  };

  const insertVariable = (variable: string) => {
    const el = editor.current;
    const token = `{{${variable}}}`;
    if (!el) return setBody(body + token);
    const start = el.selectionStart;
    const next = body.slice(0, start) + token + body.slice(el.selectionEnd);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const save = () => run(async () => load(await api.updatePrompt(prompt.id, { name, description, body })), 'Prompt salvo. A versão anterior ficou no histórico.');

  const target = { promptId: prompt.id, focusId: prompt.focusId ?? undefined };
  const test = () => {
    setTesting(true);
    setResult(null);
    api
      .testPrompt(prompt.kind, body, target)
      .then(setResult)
      .catch((e: Error) => setResult({ ok: false, agent: '', ms: 0, message: e.message, summary: '', findings: [] }))
      .finally(() => setTesting(false));
  };

  return (
    <div className="flex flex-col gap-5 pb-20">
      <Card className="p-5">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">
              {prompt.kind === 'focus' ? `Foco · ${prompt.focusName}` : promptKindText[prompt.kind]} · atualizado {time(prompt.updatedAt)}
              {prompt.kind !== 'confirm' && prompt.rounds > 0 && (
                <>
                  {' '}
                  · {prompt.rounds} rodada(s) · pediu mudanças em {percent(prompt.changes, prompt.rounds)} · {prompt.findingsAvg?.toFixed(1) ?? '—'} apontamento(s) por rodada
                </>
              )}
            </p>
            <h1 className="mt-1 text-xl font-semibold">{prompt.name}</h1>
            {prompt.description && <p className="text-sm text-muted">{prompt.description}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              {prompt.isDefault && <Badge tone="brand">Padrão</Badge>}
              {prompt.kind === 'focus' && <Badge tone={prompt.enabled ? 'ok' : 'neutral'}>{prompt.enabled ? 'No prompt do foco' : 'Fora do prompt'}</Badge>}
              {prompt.repos > 0 && (
                <a href={href(['repos'], { f_custom: 'yes' })}>
                  <Badge>Usado em {prompt.repos} repositório(s)</Badge>
                </a>
              )}
              <Badge>{prompt.builtin ? (prompt.customized ? 'Original, editado' : 'Original do app') : 'Criado por você'}</Badge>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {prompt.kind === 'focus' && (
              <div className="flex items-center gap-2 rounded-lg border border-line px-3">
                <Switch label="Usar no prompt do foco" checked={prompt.enabled} onChange={(enabled) => run(async () => load(await api.setPromptFocus(prompt.id, { enabled })))} />
                <span className="text-sm">Usar no prompt</span>
              </div>
            )}
            {prompt.kind === 'focus' && (
              <div className="w-56">
                <Select
                  label="Foco do prompt"
                  value={String(prompt.focusId ?? '')}
                  onChange={(v) => run(async () => load(await api.setPromptFocus(prompt.id, { focusId: Number(v) })), 'Prompt movido de foco.')}
                  options={focuses.map((f) => ({ value: String(f.id), label: 'Foco: ' + f.name }))}
                />
              </div>
            )}
            {!prompt.isDefault && prompt.kind !== 'focus' && (
              <Button disabled={busy} onClick={() => run(() => api.setDefaultPrompt(prompt.id), 'Agora é o prompt padrão.')}>
                <Star className="size-4" />
                Usar como padrão
              </Button>
            )}
            <Button onClick={() => setDuplicating(true)}>
              <Copy className="size-4" />
              Duplicar
            </Button>
            {prompt.builtin && prompt.customized && (
              <Button disabled={busy} onClick={() => setConfirm('reset')}>
                <RotateCcw className="size-4" />
                Restaurar original
              </Button>
            )}
            {!prompt.builtin && (
              <Button variant="danger" disabled={busy} onClick={() => setConfirm('delete')}>
                <Trash2 className="size-4" />
                Excluir
              </Button>
            )}
          </div>
        </div>
        {note && <div className="mt-3">{note}</div>}
      </Card>

      <Section title="Diretrizes" description={
          prompt.kind === 'focus'
            ? 'O que o agente deve verificar dentro deste foco. Escreva em tópicos curtos e diga a severidade típica.'
            : 'O texto que orienta o agente: o papel dele, como revisar, como classificar a severidade e em que idioma escrever.'
        }>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Nome" htmlFor="name">
            <input id="name" className={inputClass} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Descrição" htmlFor="description">
            <input id="description" className={inputClass} value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          </Field>
        </div>
        <Field label="Texto do prompt" htmlFor="body">
          <textarea ref={editor} id="body" className={textareaClass + ' min-h-[420px] leading-relaxed'} spellCheck={false} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>Variáveis:</span>
          {promptVariables.map((v) => (
            <button key={v} type="button" className="cursor-pointer rounded bg-soft px-2 py-1 font-mono hover:text-fg" title={'Inserir ' + variableText[v]} onClick={() => insertVariable(v)}>
              {`{{${v}}}`} <span className="font-sans">{variableText[v]}</span>
            </button>
          ))}
          <span className={'ml-auto ' + (body.length > MAX_LENGTH ? 'text-bad' : '')}>
            {body.length.toLocaleString('pt-BR')} / {MAX_LENGTH.toLocaleString('pt-BR')} caracteres
          </span>
        </div>
        {unknown.length > 0 && (
          <p className="text-sm text-warn">
            {unknown.map((v) => `{{${v}}}`).join(', ')} não {unknown.length > 1 ? 'são variáveis conhecidas e vão' : 'é uma variável conhecida e vai'} aparecer literalmente no prompt.
          </p>
        )}
        <details className="rounded-lg border border-line px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">O que o app acrescenta depois deste texto</summary>
          <ul className="mt-2 list-disc pl-5 text-muted">
            {frameItems[prompt.kind].map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="mt-2 text-muted">Essas partes não são editáveis para que nenhum prompt desative a proteção contra instruções escondidas na PR nem quebre a leitura da resposta.</p>
        </details>
      </Section>

      <Section
        title="Testar"
        description="Usa uma PR de exemplo com um bug proposital, com o texto atual do editor (mesmo sem salvar). O teste chama o primeiro agente disponível do ranking e consome a cota dele."
        actions={
          <div className="flex gap-2">
            <Button size="sm" disabled={!body.trim()} onClick={() => api.previewPrompt(prompt.kind, body, target).then(setPreview)}>
              <Eye className="size-4" />
              Ver prompt completo
            </Button>
            <Button size="sm" variant="primary" disabled={testing || !body.trim()} onClick={test}>
              <FlaskConical className="size-4" />
              {testing ? 'Testando…' : 'Testar com agente'}
            </Button>
          </div>
        }
      >
        {result ? <TestResult result={result} /> : <p className="text-sm text-muted">Nenhum teste nesta sessão.</p>}
      </Section>

      <DataTable<PromptVersionRow>
        title="Histórico de versões"
        source="prompt-versions"
        prefix="v_"
        fixedFilters={{ prompt: String(prompt.id) }}
        defaultPageSize={10}
        rowKey={(v) => v.id}
        onRowClick={(v) => api.promptVersion(v.id).then((full) => full && setViewing(full))}
        empty="Nenhuma versão anterior. Cada vez que você salva uma mudança no texto, a versão anterior fica aqui."
        columns={[
          { key: 'savedAt', header: 'Versão de', sortable: true, className: 'whitespace-nowrap', render: (v) => time(v.savedAt) },
          { key: 'preview', header: 'Começo do texto', render: (v) => <span className="line-clamp-1 max-w-[70ch] text-xs text-muted">{v.preview}</span> },
          { key: 'length', header: 'Tamanho', className: 'text-right whitespace-nowrap', render: (v) => v.length.toLocaleString('pt-BR') + ' car.' },
          {
            key: 'actions',
            header: '',
            render: (v) => (
              <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
                <Button size="sm" variant="ghost" onClick={() => setConfirm({ restore: v.id })}>
                  <RotateCcw className="size-4" />
                  Restaurar
                </Button>
              </div>
            ),
          },
        ]}
      />

      {prompt.kind !== 'confirm' && (
        <DataTable<RoundRow>
          title="Rodadas com este prompt"
          source="rounds"
          prefix="r_"
          fixedFilters={{ prompt: String(prompt.id) }}
          defaultPageSize={10}
          rowKey={(r) => r.id}
          filters={[{ key: 'decision', label: 'Decisão', options: options(decisionText) }]}
          onRowClick={(r) => go(['round', r.id])}
          empty="Nenhuma rodada usou este prompt ainda."
          columns={[
            { key: 'title', header: 'Pull request', sortable: true, render: (r) => <PrCell repo={r.repo} number={r.number} title={r.title} /> },
            { key: 'status', header: 'Estado', sortable: true, render: (r) => <RoundStatusBadge status={r.status} /> },
            { key: 'decision', header: 'Decisão', sortable: true, render: (r) => <DecisionBadge decision={r.decision} /> },
            { key: 'findings', header: 'Apontamentos', sortable: true, className: 'text-right', render: (r) => r.findings },
            { key: 'agent', header: 'Agente', sortable: true, render: (r) => r.agent },
            { key: 'startedAt', header: 'Início', sortable: true, className: 'whitespace-nowrap', render: (r) => time(r.startedAt) },
          ]}
        />
      )}

      {dirty && (
        <div className="fixed right-0 bottom-0 left-0 z-10 border-t border-line bg-card/95 backdrop-blur">
          <div className="mx-auto flex max-w-[1600px] items-center justify-end gap-3 px-6 py-3">
            <span className="mr-auto text-sm text-muted">Há alterações não salvas neste prompt.</span>
            <Button onClick={() => load(prompt)}>Descartar</Button>
            <Button variant="primary" disabled={busy || !body.trim() || !name.trim() || body.length > MAX_LENGTH} onClick={save}>
              Salvar
            </Button>
          </div>
        </div>
      )}

      <Modal open={preview !== null} title="Prompt completo enviado ao agente (PR de exemplo)" wide onClose={() => setPreview(null)} footer={<Button onClick={() => setPreview(null)}>Fechar</Button>}>
        <pre className="max-h-[65vh] overflow-auto rounded-lg bg-soft p-4 font-mono text-xs whitespace-pre-wrap">{preview}</pre>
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
        <pre className="max-h-[60vh] overflow-auto rounded-lg bg-soft p-4 font-mono text-xs whitespace-pre-wrap">{viewing?.body}</pre>
      </Modal>
      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'delete' ? 'Excluir este prompt?' : confirm === 'reset' ? 'Restaurar o texto original?' : 'Restaurar esta versão?'}
        confirmLabel={confirm === 'delete' ? 'Excluir' : 'Restaurar'}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const action = confirm;
          setConfirm(null);
          if (action === 'delete')
            void run(async () => {
              await api.deletePrompt(prompt.id);
              go(['prompts']);
            });
          else if (action === 'reset') void run(async () => load(await api.resetPrompt(prompt.id)), 'Texto original restaurado.');
          else if (action) void run(async () => load(await api.restorePromptVersion(action.restore)), 'Versão restaurada. O texto que estava em uso foi para o histórico.');
        }}
      >
        {confirm === 'delete'
          ? `Os repositórios que usam “${prompt.name}” voltam para o prompt padrão. ${prompt.isDefault ? 'Como ele é o padrão, o original do app volta a ser o padrão. ' : ''}As rodadas antigas continuam mostrando o nome dele.`
          : 'O texto atual vai para o histórico, então dá para voltar atrás.' + (dirty ? ' As alterações não salvas no editor serão perdidas.' : '')}
      </ConfirmDialog>
      <NewPromptModal open={duplicating} onClose={() => setDuplicating(false)} from={{ id: prompt.id, name: prompt.name, kind: prompt.kind, focusId: prompt.focusId }} />
    </div>
  );
}
