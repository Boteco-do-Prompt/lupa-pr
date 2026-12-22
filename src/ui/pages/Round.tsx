import { Ban, CheckCircle2, CircleX, ExternalLink, Pencil, RefreshCw, ScanSearch, Send, Trash2, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { severities, type CheckBucket, type CheckRun, type Decision, type FindingRow, type RoundDetail, type Severity } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, ConfirmDialog, Field, inputClass, Modal, Section, Select, textareaClass, useBusy } from '../components.tsx';
import { useAppState, useCrumbs } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { checkBucketText, decisionText, duration, options, severityText, sha, time, triggerText } from '../format.ts';
import { href } from '../router.ts';
import { DecisionBadge, RoundStatusBadge, SeverityBadge } from '../Status.tsx';

const checkOrder: Record<CheckBucket, number> = { fail: 0, cancel: 1, pending: 2, pass: 3, skip: 4 };
const checkTone: Record<CheckBucket, 'bad' | 'warn' | 'ok' | 'neutral'> = { fail: 'bad', cancel: 'warn', pending: 'warn', pass: 'ok', skip: 'neutral' };

function FindingEditor({ finding, onClose, onSave }: { finding: FindingRow | null; onClose: () => void; onSave: (f: FindingRow) => void }) {
  const [draft, setDraft] = useState<FindingRow | null>(finding);
  useEffect(() => setDraft(finding), [finding]);
  return (
    <Modal
      open={!!finding}
      title="Editar apontamento"
      wide
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={() => draft && onSave(draft)}>
            Salvar
          </Button>
        </>
      }
    >
      {draft && (
        <div className="flex flex-col gap-4">
          <p className="font-mono text-xs text-muted">
            {draft.path}
            {draft.line ? ':' + draft.line : ''}
          </p>
          <div className="grid grid-cols-[180px_1fr] gap-4">
            <Field label="Severidade" htmlFor="sev">
              <Select<Severity> id="sev" value={draft.severity} onChange={(severity) => setDraft({ ...draft, severity })} options={severities.map((s) => ({ value: s, label: severityText[s] }))} />
            </Field>
            <Field label="Título" htmlFor="title">
              <input id="title" className={inputClass} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </Field>
          </div>
          <Field label="Descrição" htmlFor="body">
            <textarea id="body" className={textareaClass} rows={5} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
          </Field>
          <Field label="Sugestão de código" htmlFor="suggestion" hint="Substitui a linha comentada. Deixe vazio para não sugerir.">
            <textarea id="suggestion" className={textareaClass} rows={3} value={draft.suggestion ?? ''} onChange={(e) => setDraft({ ...draft, suggestion: e.target.value || null })} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

export function RoundPage({ id }: { id: number }) {
  const { version } = useAppState();
  const [round, setRound] = useState<RoundDetail | null | undefined>(undefined);
  const [summary, setSummary] = useState('');
  const [decision, setDecision] = useState<Decision>('COMMENT');
  const [editing, setEditing] = useState<FindingRow | null>(null);
  const [removing, setRemoving] = useState<FindingRow | null>(null);
  const [confirm, setConfirm] = useState<'publish' | 'discard' | 'cancel' | null>(null);
  const { busy, run, note } = useBusy();

  useCrumbs(round ? [{ label: 'Revisão' }, { label: 'Pull requests', href: href(['pulls']) }, { label: round.prKey, href: href(['pull', round.prKey]) }, { label: `Rodada #${round.seq}` }] : [{ label: 'Rodada' }]);

  useEffect(() => {
    api.round(id).then((r) => {
      setRound(r);
      if (r) {
        setSummary(r.summary);
        setDecision(r.decision ?? 'COMMENT');
      }
    });
  }, [id, version]);

  if (round === undefined) return <p className="text-muted">Carregando…</p>;
  if (round === null) return <p>Rodada não encontrada.</p>;

  const editable = round.status === 'pending' || round.status === 'simulated';
  const focusNames = Object.fromEntries(round.focuses.map((f) => [f.slug, f.name])) as Record<string, string>;
  const dirty = editable && (summary !== round.summary || decision !== (round.decision ?? 'COMMENT'));

  return (
    <>
      <Card className="p-5">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">
              <a className="hover:underline" href={href(['pull', round.prKey])}>
                {round.repo}#{round.number}
              </a>{' '}
              · rodada #{round.seq} · commit <code>{sha(round.headSha)}</code> · {time(round.startedAt)} · {duration(round.durationMs)}
            </p>
            <h1 className="mt-1 text-xl font-semibold">{round.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <RoundStatusBadge status={round.status} />
              <DecisionBadge decision={round.decision} />
              <Badge tone={round.scope === 'incremental' ? 'brand' : 'neutral'}>
                {round.scope === 'incremental' ? `Incremental desde ${sha(round.baseSha)}` : 'Revisão completa'}
              </Badge>
              <Badge>{triggerText[round.trigger]}</Badge>
              {round.outdated && <Badge tone="warn">A PR já tem commits mais novos</Badge>}
              {round.edited && <Badge>Editada</Badge>}
              {round.agent && <span className="text-xs text-muted">por {round.agent}</span>}
              {round.promptName && (
                <span className="text-xs text-muted">
                  · prompt{' '}
                  {round.promptId ? (
                    <a className="text-brand hover:underline" href={href(['prompt', round.promptId])}>
                      {round.promptName}
                    </a>
                  ) : (
                    round.promptName
                  )}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => api.openUrl(round.githubUrl ?? round.url)}>
              <ExternalLink className="size-4" />
              {round.githubUrl ? 'Ver no GitHub' : 'Abrir PR'}
            </Button>
            {editable && (
              <Button variant="primary" disabled={busy || dirty} onClick={() => setConfirm('publish')} title={dirty ? 'Salve as alterações antes' : undefined}>
                <Send className="size-4" />
                Publicar
              </Button>
            )}
            {editable && (
              <Button variant="danger" disabled={busy} onClick={() => setConfirm('discard')}>
                <XCircle className="size-4" />
                Descartar
              </Button>
            )}
            {round.status === 'running' && (
              <Button variant="danger" disabled={busy} onClick={() => setConfirm('cancel')}>
                <Ban className="size-4" />
                Cancelar
              </Button>
            )}
            {round.status !== 'running' && round.status !== 'pending' && (
              <>
                <Button disabled={busy} onClick={() => run(() => api.rerun(round.repo, round.number), 'Nova rodada adicionada à fila.')} title="Incremental quando houver uma revisão anterior.">
                  <RefreshCw className="size-4" />
                  Revisar de novo
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => run(() => api.rerun(round.repo, round.number, true), 'Revisão completa adicionada à fila.')} title="Analisa o diff inteiro.">
                  <ScanSearch className="size-4" />
                  Completa
                </Button>
              </>
            )}
          </div>
        </div>
        {note && <div className="mt-3">{note}</div>}
      </Card>

      {round.status === 'failed' && (
        <Card className="border-bad/40 p-5">
          <p className="text-sm font-medium text-bad">A rodada falhou</p>
          <p className="mt-1 text-sm">{round.error}</p>
          <p className="mt-1 text-xs text-muted">O app tenta de novo sozinho com espera crescente (até 3 vezes por commit). “Revisar de novo” tenta agora.</p>
        </Card>
      )}

      {round.status === 'cancelled' && (
        <Card className="p-5">
          <p className="text-sm font-medium">A rodada foi cancelada</p>
          <p className="mt-1 text-sm">{round.error ?? 'Interrompida antes de terminar.'}</p>
          <p className="mt-1 text-xs text-muted">Nada foi publicado. Cancelamentos não contam como falha.</p>
        </Card>
      )}

      {(round.scope === 'incremental' || round.steps.length > 0) && (
        <Section title="Execução" description={round.scope === 'incremental' ? `Só o que mudou desde ${sha(round.baseSha)}: ${round.scopeFiles.length} arquivo(s).` : undefined}>
          {round.scope === 'incremental' && round.scopeFiles.length > 0 && (
            <p className="flex flex-wrap gap-1">
              {round.scopeFiles.slice(0, 30).map((f) => (
                <code key={f} className="rounded bg-soft px-1.5 py-0.5 text-xs">
                  {f}
                </code>
              ))}
              {round.scopeFiles.length > 30 && <span className="text-xs text-muted">+{round.scopeFiles.length - 30}</span>}
            </p>
          )}
          {round.steps.length > 0 && (
            <ol className="relative flex flex-col gap-2 border-l border-line pl-4">
              {round.steps.map((step, i) => {
                const next = round.steps[i + 1];
                const spent = next ? Date.parse(next.at) - Date.parse(step.at) : round.status === 'running' ? null : round.finishedAt ? Date.parse(round.finishedAt) - Date.parse(step.at) : null;
                return (
                  <li key={i} className="text-sm">
                    <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full border-2 border-card bg-brand" aria-hidden />
                    <span className="font-medium">{step.label}</span>
                    <span className="text-xs text-muted">
                      {' '}
                      · {time(step.at)}
                      {spent !== null && spent >= 0 && i < round.steps.length - 1 && ` · ${duration(spent)}`}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </Section>
      )}

      {round.status !== 'failed' && round.status !== 'running' && round.status !== 'cancelled' && (
        <Section
          title="Resumo e decisão"
          description={editable ? 'Você pode ajustar o texto e a decisão antes de publicar.' : undefined}
          actions={
            dirty ? (
              <div className="flex gap-2">
                <Button size="sm" onClick={() => (setSummary(round.summary), setDecision(round.decision ?? 'COMMENT'))}>
                  Descartar alterações
                </Button>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => api.editRound(round.id, { summary, decision }), 'Alterações salvas.')}>
                  Salvar
                </Button>
              </div>
            ) : undefined
          }
        >
          {editable ? (
            <>
              <Field label="Decisão" htmlFor="decision">
                <Select<Decision> id="decision" value={decision} onChange={setDecision} options={options(decisionText)} />
              </Field>
              <Field label="Resumo" htmlFor="summary">
                <textarea id="summary" className={textareaClass + ' font-sans text-sm'} rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} />
              </Field>
            </>
          ) : (
            <p className="text-sm whitespace-pre-wrap">{round.summary || '—'}</p>
          )}
          {round.notes.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-muted">
              {round.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {round.status !== 'running' && round.status !== 'failed' && round.status !== 'cancelled' && (
        <DataTable<FindingRow>
          title="Apontamentos"
          source="findings"
          prefix="f_"
          fixedFilters={{ round: String(round.id) }}
          defaultPageSize={10}
          rowKey={(f) => f.id}
          filters={[
            { key: 'severity', label: 'Severidade', options: severities.map((s) => ({ value: s, label: severityText[s] })) },
            ...(round.focuses.length ? [{ key: 'focus', label: 'Foco', options: round.focuses.map((f) => ({ value: f.slug, label: f.name })) }] : []),
          ]}
          empty="Nenhum problema encontrado."
          columns={[
            { key: 'severity', header: 'Severidade', sortable: true, render: (f) => <SeverityBadge severity={f.severity} /> },
            {
              key: 'focus',
              header: 'Foco',
              sortable: true,
              className: 'whitespace-nowrap',
              render: (f) => (f.focus ? <Badge>{focusNames[f.focus] ?? f.focus}</Badge> : <span className="text-xs text-muted">—</span>),
            },
            {
              key: 'title',
              header: 'Apontamento',
              sortable: true,
              render: (f) => (
                <div className="max-w-[70ch]">
                  <p className="font-medium">{f.title}</p>
                  {f.body && <p className="mt-0.5 text-xs whitespace-pre-wrap text-muted">{f.body}</p>}
                  {f.suggestion && <pre className="mt-1 overflow-x-auto rounded bg-soft p-2 font-mono text-xs">{f.suggestion}</pre>}
                </div>
              ),
            },
            {
              key: 'path',
              header: 'Local',
              sortable: true,
              render: (f) => (
                <div className="text-xs">
                  <code>
                    {f.path}
                    {f.line ? ':' + f.line : ''}
                  </code>
                  <p className="text-muted">{f.repeated ? 'já apontado antes' : f.inline ? 'na linha' : 'no corpo'}</p>
                </div>
              ),
            },
            { key: 'confidence', header: 'Confiança', sortable: true, className: 'text-right', render: (f) => Math.round(f.confidence * 100) + '%' },
            {
              key: 'actions',
              header: '',
              render: (f) =>
                editable ? (
                  <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    <Button size="sm" variant="ghost" aria-label="Editar apontamento" onClick={() => setEditing(f)}>
                      <Pencil className="size-4" />
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="Remover apontamento" onClick={() => setRemoving(f)}>
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                ) : null,
            },
          ]}
        />
      )}

      {round.checks.length > 0 && (
        <DataTable<CheckRun>
          title={`Checks do commit (${round.checks.filter((c) => !c.ignored && (c.bucket === 'pass' || c.bucket === 'skip')).length} de ${round.checks.filter((c) => !c.ignored).length} passando)`}
          source={{ rows: [...round.checks].sort((a, b) => checkOrder[a.bucket] - checkOrder[b.bucket] || a.name.localeCompare(b.name)) }}
          prefix="c_"
          defaultPageSize={10}
          rowKey={(c) => c.name}
          columns={[
            { key: 'bucket', header: 'Resultado', render: (c) => <Badge tone={checkTone[c.bucket]}>{checkBucketText[c.bucket]}</Badge> },
            { key: 'name', header: 'Check', render: (c) => <span className={c.ignored ? 'text-muted line-through' : ''}>{c.name}</span> },
            { key: 'ignored', header: '', render: (c) => (c.ignored ? <span className="text-xs text-muted">ignorado pela configuração</span> : null) },
            {
              key: 'url',
              header: '',
              render: (c) =>
                c.url && c.url.startsWith('https://github.com/') ? (
                  <Button size="sm" variant="ghost" onClick={() => api.openUrl(c.url!)}>
                    <ExternalLink className="size-4" />
                    Detalhes
                  </Button>
                ) : null,
            },
          ]}
        />
      )}

      {round.attempts.length > 0 && (
        <Section title="Tentativas dos agentes">
          <ul className="flex flex-col gap-1 text-sm">
            {round.attempts.map((a, i) => (
              <li key={i} className="flex items-start gap-2">
                {a.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-bad" />}
                <span>
                  <span className="font-medium">{a.agent}</span>
                  <span className="text-muted"> · {a.role === 'review' ? 'revisão' : 'segunda opinião'}</span>
                  {a.error && <span className="text-muted"> · {a.error}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {round.body && (
        <details className="rounded-xl border border-line bg-card">
          <summary className="cursor-pointer px-5 py-3 text-sm font-medium">Texto {round.status === 'published' ? 'publicado' : 'que será publicado'} no GitHub</summary>
          <pre className="overflow-x-auto border-t border-line px-5 py-4 font-mono text-xs whitespace-pre-wrap">{round.body}</pre>
        </details>
      )}

      <FindingEditor
        finding={editing}
        onClose={() => setEditing(null)}
        onSave={(f) => {
          setEditing(null);
          void run(() => api.editRound(round.id, { findings: [{ id: f.id, severity: f.severity, title: f.title, body: f.body, suggestion: f.suggestion }] }), 'Apontamento atualizado.');
        }}
      />
      <ConfirmDialog
        open={!!removing}
        title="Remover este apontamento?"
        confirmLabel="Remover"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const f = removing!;
          setRemoving(null);
          void run(() => api.editRound(round.id, { findings: [{ id: f.id, remove: true }] }), 'Apontamento removido.');
        }}
      >
        “{removing?.title}” não será enviado ao GitHub.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'publish'}
        title="Publicar esta rodada no GitHub?"
        confirmLabel="Publicar"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => api.publish(round.id), 'Rodada publicada no GitHub.');
        }}
      >
        A revisão será enviada em seu nome para {round.repo}#{round.number} com a decisão “{round.decision ? decisionText[round.decision] : '—'}”.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'cancel'}
        danger
        title="Cancelar esta revisão?"
        confirmLabel="Cancelar revisão"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => api.cancel(round.prKey), 'Cancelamento pedido.');
        }}
      >
        O agente é interrompido e nada é publicado. O commit atual só volta à fila com um novo commit ou com “Revisar agora”.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'discard'}
        title="Descartar esta rodada?"
        confirmLabel="Descartar"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          setConfirm(null);
          void run(() => api.discard(round.id), 'Rodada descartada.');
        }}
      >
        Nada será publicado. A PR só volta a ser revisada sozinha quando houver mudança nova, ou com “Revisar de novo”.
      </ConfirmDialog>
    </>
  );
}
