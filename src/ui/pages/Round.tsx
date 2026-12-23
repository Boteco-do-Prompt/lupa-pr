import { ArrowRight, Ban, CheckCircle2, CircleX, ExternalLink, Pencil, RefreshCw, ScanSearch, Send, Trash2, XCircle } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { REPLACED_NOTE, replyVerdicts, severities, type CheckBucket, type CheckRun, type Decision, type FindingRow, type ReplyVerdict, type RoundDetail, type Severity, type ThreadReply } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, ConfirmDialog, CopyButton, Disclosure, Facts, Field, inputClass, Loading, LoadError, Menu, Modal, Notice, Section, Select, StatusPanel, textareaClass, codeAreaClass, useBusy, useLoad, type Tone } from '../components.tsx';
import { useAppState, useCrumbs } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { useDraft } from '../drafts.ts';
import { AgentText, FindingBody, place } from '../Findings.tsx';
import { checkBucketText, count, decisionText, duration, options, percent, relative, scopeText, severityText, sha, time, tokens, triggerText, verdictText } from '../format.ts';
import { go, href } from '../router.ts';
import { DecisionBadge, RoundStatusBadge, SeverityBadge } from '../Status.tsx';

const checkOrder: Record<CheckBucket, number> = { fail: 0, cancel: 1, pending: 2, pass: 3, skip: 4 };
const verdictTone: Record<ReplyVerdict, Tone> = { accepted: 'ok', fixed: 'ok', insisted: 'warn', waiting: 'neutral' };
const checkTone: Record<CheckBucket, Tone> = { fail: 'bad', cancel: 'warn', pending: 'warn', pass: 'ok', skip: 'neutral' };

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
          <Button variant="primary" disabled={!draft?.title.trim()} onClick={() => draft && onSave(draft)}>
            Salvar
          </Button>
        </>
      }
    >
      {draft && (
        <div className="flex flex-col gap-4">
          <code className="text-xs text-muted">{place(draft)}</code>
          <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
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
          <Field label="O que falta" htmlFor="missing" hint="Regra ou validação que a PR precisa cumprir. Entra na lista “O que falta” da revisão. Deixe vazio se não for o caso.">
            <input id="missing" className={inputClass} maxLength={400} value={draft.missing ?? ''} onChange={(e) => setDraft({ ...draft, missing: e.target.value || null })} />
          </Field>
          <Field label="Sugestão de código" htmlFor="suggestion" hint="Substitui a linha comentada. Deixe vazio para não sugerir.">
            <textarea id="suggestion" className={codeAreaClass} rows={3} value={draft.suggestion ?? ''} onChange={(e) => setDraft({ ...draft, suggestion: e.target.value || null })} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

function ReplyEditor({ reply, onClose, onSave }: { reply: ThreadReply | null; onClose: () => void; onSave: (r: ThreadReply) => void }) {
  const [draft, setDraft] = useState<ThreadReply | null>(reply);
  useEffect(() => setDraft(reply), [reply]);
  return (
    <Modal
      open={!!reply}
      title="Editar resposta"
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
          <p className="text-sm">
            <strong className="font-semibold">{draft.author}:</strong> <span className="whitespace-pre-wrap text-muted">{draft.answer}</span>
          </p>
          <Field label="Avaliação" htmlFor="verdict" hint="Aceito e corrigido tiram o apontamento da revisão. A decisão acompanha a mudança, a menos que você já a tenha escolhido: confira depois de salvar.">
            <Select<ReplyVerdict> id="verdict" value={draft.verdict} onChange={(verdict) => setDraft({ ...draft, verdict })} options={replyVerdicts.map((v) => ({ value: v, label: verdictText[v] }))} />
          </Field>
          {draft.verdict !== 'waiting' && (
            <Field label="Resposta" htmlFor="message">
              <textarea id="message" className={textareaClass} rows={5} maxLength={3000} value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })} />
            </Field>
          )}
        </div>
      )}
    </Modal>
  );
}

function retryText({ delivery, outdated, closed }: RoundDetail) {
  if (delivery?.phase !== 'replies' || outdated || closed) return '';
  return delivery.automatic ? ' O app tenta de novo sozinho.' : ' Use “Enviar o que falta” para tentar de novo.';
}

function replyOutcome(reply: ThreadReply, round: RoundDetail) {
  const published = round.status === 'published';
  const closes = reply.verdict === 'accepted' || reply.verdict === 'fixed';
  if (reply.verdict === 'waiting') return reply.stalled ? 'O app já argumentou duas vezes e não responde mais. Decida você.' : 'Não traz um motivo a avaliar. O apontamento continua pendente.';
  if (reply.outcome === 'failed') return 'Não foi possível enviar.' + retryText(round);
  if (reply.outcome === 'unresolved') return 'Respondida, mas a conversa não foi marcada como resolvida.' + retryText(round);
  if (closes && reply.resolved) return 'A conversa já estava resolvida: nada é enviado.';
  if (reply.outcome === 'sent') return closes ? 'Respondida e marcada como resolvida.' : 'Respondida. O apontamento continua pendente.';
  if (published) return 'Não foi enviada.';
  return closes ? 'Ao publicar, o app responde e marca a conversa como resolvida.' : 'Ao publicar, o app responde. O apontamento continua pendente.';
}

function Replies({ round, editable, onEdit }: { round: RoundDetail; editable: boolean; onEdit: (r: ThreadReply) => void }) {
  return (
    <Section title="Respostas aos apontamentos" description="O que responderam aos comentários de revisões anteriores e como o app avaliou cada motivo.">
      <ul className="flex flex-col">
        {round.replies.map((r) => (
          <li key={r.threadId} className="flex items-start gap-3 border-t border-line py-3 first:border-0 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm [&>p]:max-w-[90ch]">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={verdictTone[r.verdict]}>{verdictText[r.verdict]}</Badge>
                <span className="font-medium">
                  <AgentText text={r.title} />
                </span>
              </div>
              <code className="text-xs break-all text-muted">{place(r)}</code>
              <p className="whitespace-pre-wrap text-muted">
                <strong className="font-semibold">{r.author}:</strong> {r.answer}
              </p>
              {r.message && (
                <p className="whitespace-pre-wrap">
                  <strong className="font-semibold">Resposta do app:</strong> <AgentText text={r.message} />
                </p>
              )}
              <p className="text-xs text-muted">{replyOutcome(r, round)}</p>
            </div>
            {editable && (
              <Button size="sm" variant="ghost" onClick={() => onEdit(r)}>
                <Pencil className="size-4" />
                Editar
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

type Confirmation = 'publish' | 'discard' | 'cancel';

const isDraft = ({ status, delivery }: RoundDetail) => (status === 'pending' || status === 'simulated') && (!delivery || delivery.phase === 'checking');
const isWaitingReplies = ({ status, delivery }: RoundDetail) => status === 'pending' && delivery?.phase === 'replies';

type SituationProps = { round: RoundDetail; busy: boolean; note: ReactNode; dirty: boolean; ask: (c: Confirmation) => void; verify: () => void; rerun: (full?: boolean) => void };

function Situation({ round, busy, note, dirty, ask, verify, rerun }: SituationProps) {
  const { settings } = useAppState();
  const waitingReplies = isWaitingReplies(round);
  const publish = (variant: 'primary' | 'secondary') => (
    <Button key="publish" variant={variant} disabled={busy} onClick={() => ask('publish')}>
      <Send className="size-4" />
      {dirty ? 'Salvar e publicar' : waitingReplies ? 'Enviar o que falta' : 'Publicar'}
    </Button>
  );
  const discard = (
    <Button key="discard" disabled={busy} onClick={() => ask('discard')}>
      <XCircle className="size-4" />
      {waitingReplies ? 'Descartar o que falta' : 'Descartar'}
    </Button>
  );
  const again = (label: string, variant: 'primary' | 'secondary') => (
    <Button key="again" variant={variant} disabled={busy || round.closed} title={round.closed ? 'A PR está encerrada.' : 'Entra na fila como pedido manual.'} onClick={() => rerun()}>
      <RefreshCw className="size-4" />
      {label}
    </Button>
  );
  const latest = (label: string, variant: 'primary' | 'secondary') => (
    <Button key="latest" variant={variant} onClick={() => go(['round', round.newer!.id])}>
      <ArrowRight className="size-4" />
      {label}
    </Button>
  );
  const full = !round.closed && round.status !== 'running' && (
    <Menu key="more" label="Mais ações" className="border border-line bg-card" items={[{ label: 'Revisão completa', icon: ScanSearch, hint: 'Analisa o diff inteiro, sem limitar ao que mudou desde a última revisão.', onSelect: () => rerun(true) }]} />
  );
  const editable = round.status === 'pending' || round.status === 'simulated';
  const onlyReplies = round.scope === 'replies';
  const silent = onlyReplies && round.replies.every((r) => r.verdict === 'waiting');
  const view = (): { tone: Tone; title: string; text: ReactNode; actions: ReactNode } => {
    if (editable && round.delivery?.phase === 'posting')
      return {
        tone: 'warn',
        title: 'Envio sem confirmação',
        text: round.delivery.checkedMissing
          ? 'O app não encontrou esta revisão no GitHub. Confira a PR: se ela não estiver lá, descarte esta rodada e revise de novo.'
          : 'A revisão pode ter chegado ao GitHub, mas a confirmação se perdeu. Conferir só consulta a PR, sem enviar de novo.',
        actions: [
          <Button key="verify" variant="primary" disabled={busy} onClick={verify}>
            <RefreshCw className="size-4" />
            Conferir envio
          </Button>,
          round.delivery.checkedMissing && discard,
        ],
      };
    if (waitingReplies)
      return {
        tone: round.outdated || round.closed ? 'warn' : 'brand',
        title: 'Revisão publicada, faltam respostas',
        text:
          round.outdated || round.closed
            ? 'A revisão já está no GitHub, mas a PR mudou depois dela. As respostas que faltam não podem mais ser enviadas por esta rodada.'
            : 'A revisão já está no GitHub. Falta enviar respostas ou marcar conversas como resolvidas.',
        actions: round.outdated || round.closed ? [again('Revisar de novo', 'primary'), discard] : [publish('primary'), discard],
      };
    if (editable && round.closed)
      return { tone: 'neutral', title: 'A PR foi encerrada', text: 'Ela foi mesclada ou fechada no GitHub depois desta revisão. Normalmente basta descartar.', actions: [discard, publish('secondary')] };
    if (editable && round.outdated && round.updating === 'running')
      return {
        tone: 'brand',
        title: 'Atualizando esta revisão',
        text: 'Chegaram commits novos. O app confere se os apontamentos ainda valem, e a versão atualizada substitui esta quando ficar pronta.',
        actions: [round.newer && latest('Acompanhar', 'primary'), discard],
      };
    if (editable && round.outdated)
      return {
        tone: 'warn',
        title: 'A PR mudou depois desta rodada',
        text: round.updating
          ? `Chegaram commits novos. A atualização está na fila e substitui esta rodada quando ficar pronta.${settings.paused ? ' O serviço está pausado: use “Atualizar agora” para não esperar.' : ''}`
          : `Chegaram commits novos, então ela não pode mais ser publicada. ${round.pullReason ?? ''}`,
        actions: [again('Atualizar agora', 'primary'), discard, full],
      };
    switch (round.status) {
      case 'pending':
        if (round.delivery)
          return {
            tone: 'brand',
            title: 'O app vai tentar publicar de novo',
            text: `${round.steps.at(-1)?.label ?? 'O envio automático não saiu agora.'} Você também pode publicar já.`,
            actions: [publish('secondary'), discard, full],
          };
        return {
          tone: 'brand',
          title: 'Pronta para publicar',
          text: onlyReplies
            ? 'Confira o que responder em cada conversa. Ao publicar, as respostas vão para o GitHub em seu nome, com uma revisão nova só se a decisão mudar.'
            : 'Confira a decisão, o resumo e os apontamentos. Ao publicar, a revisão vai para o GitHub em seu nome.',
          actions: [publish('primary'), discard, full],
        };
      case 'simulated':
        return { tone: 'neutral', title: 'Simulação: nada foi publicado', text: 'Se o resultado estiver bom, você ainda pode publicar esta rodada.', actions: [publish('secondary'), discard, full] };
      case 'published':
        return {
          tone: 'ok',
          title: silent ? 'Nada foi enviado' : `Publicada no GitHub ${relative(round.publishedAt)}`,
          text: silent
            ? 'As respostas não traziam um motivo a avaliar, como em “vou corrigir”. Os apontamentos continuam valendo.'
            : round.delivery
              ? 'Faltam respostas ou resoluções. O app tenta de novo sozinho.'
              : null,
          actions: [
            round.githubUrl && (
              <Button key="github" onClick={() => api.openUrl(round.githubUrl!)}>
                <ExternalLink className="size-4" />
                Ver no GitHub
              </Button>
            ),
            again('Revisar de novo', 'secondary'),
            full,
          ],
        };
      case 'failed':
        return {
          tone: 'bad',
          title: 'A rodada falhou',
          text: (
            <>
              {round.error}
              {!round.newer && round.pullReason && <span className="block">{round.pullReason}</span>}
            </>
          ),
          actions: [
            again('Tentar de novo', round.newer ? 'secondary' : 'primary'),
            <Button key="agents" onClick={() => go(['agents'])}>
              Ver agentes
            </Button>,
          ],
        };
      case 'cancelled':
        return { tone: 'neutral', title: 'A rodada foi cancelada', text: `${round.error ?? 'Interrompida antes de terminar.'} Nada foi publicado.`, actions: [again('Revisar de novo', 'primary'), full] };
      case 'discarded':
        if (round.newer && round.notes.includes(REPLACED_NOTE))
          return { tone: 'neutral', title: 'Substituída por uma versão mais nova', text: 'O app terminou uma revisão mais nova desta PR. Nada desta rodada foi publicado.', actions: latest('Abrir a mais recente', 'primary') };
        return { tone: 'neutral', title: 'Descartada por você', text: 'Nada foi publicado. A PR volta à fila sozinha quando o código mudar.', actions: [again('Revisar de novo', 'secondary'), full] };
      default:
        return {
          tone: 'brand',
          title: 'Revisando agora',
          text: `${round.steps.at(-1)?.label ?? 'Preparando'} · começou ${relative(round.startedAt)}`,
          actions: (
            <Button disabled={busy} onClick={() => ask('cancel')}>
              <Ban className="size-4" />
              Cancelar
            </Button>
          ),
        };
    }
  };
  const { tone, title, text, actions } = view();
  return (
    <StatusPanel tone={tone} title={title} badge={<RoundStatusBadge status={round.status} />} note={note} actions={actions}>
      {text}
    </StatusPanel>
  );
}

function Checks({ checks }: { checks: CheckRun[] }) {
  const counted = checks.filter((c) => !c.ignored);
  const passing = counted.filter((c) => c.bucket === 'pass' || c.bucket === 'skip').length;
  const sorted = [...checks].sort((a, b) => Number(a.ignored) - Number(b.ignored) || checkOrder[a.bucket] - checkOrder[b.bucket] || a.name.localeCompare(b.name));
  return (
    <Disclosure title="Checks do commit" summary={counted.length ? `${passing} de ${counted.length} passando` : 'todos ignorados pela configuração'} open={passing < counted.length}>
      <ul className="max-h-96 overflow-y-auto text-sm">
        {sorted.map((c) => (
          <li key={c.name} className="flex items-center gap-3 border-t border-line py-1.5 first:border-0">
            <span className="w-28 shrink-0">
              <Badge tone={c.ignored ? 'neutral' : checkTone[c.bucket]}>{checkBucketText[c.bucket]}</Badge>
            </span>
            <span className={`min-w-0 flex-1 truncate ${c.ignored ? 'text-muted' : ''}`} title={c.name}>
              {c.name}
              {c.ignored && ' · ignorado pela configuração'}
            </span>
            {c.url?.startsWith('https://github.com/') && (
              <Button size="sm" variant="ghost" onClick={() => api.openUrl(c.url!)}>
                <ExternalLink className="size-4" />
                Detalhes
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}

function Steps({ round }: { round: RoundDetail }) {
  return (
    <ol className="relative flex flex-col gap-2 border-l border-line pl-4 text-sm">
      {round.steps.map((step, i) => {
        const next = round.steps[i + 1];
        return (
          <li key={i}>
            <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full border-2 border-card bg-brand" aria-hidden />
            <span className="font-medium">{step.label}</span>
            <span className="text-xs text-muted">
              {' '}
              · {time(step.at)}
              {next && ` · ${duration(Math.max(0, Date.parse(next.at) - Date.parse(step.at)))}`}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Execution({ round }: { round: RoundDetail }) {
  const used = round.attempts.reduce((sum, a) => sum + (a.usage?.total ?? 0), 0);
  const summary = [round.agent, duration(round.durationMs), scopeText[round.scope].toLowerCase(), used > 0 && tokens(used)].filter((v) => v && v !== '—').join(' · ');
  return (
    <Disclosure title="Execução" summary={summary} open={round.status === 'running'}>
      <div className="flex flex-col gap-4">
        <Facts
          items={[
            { label: 'Pedido', value: triggerText[round.trigger] },
            { label: 'Commit', value: <code className="text-xs">{sha(round.headSha)}</code> },
            {
              label: 'Escopo',
              value: {
                full: 'Completa: o diff inteiro da PR',
                incremental: `Incremental: só o que mudou desde ${sha(round.baseSha)}`,
                replies: 'Só as respostas aos apontamentos: o código não mudou',
              }[round.scope],
            },
            !!round.promptName && {
              label: 'Prompt',
              value: round.promptId ? (
                <a className="text-brand hover:underline" href={href(['prompt', round.promptId])}>
                  {round.promptName}
                </a>
              ) : (
                round.promptName
              ),
            },
            round.focuses.length > 0 && { label: 'Focos', value: round.focuses.map((f) => f.name).join(', ') },
            { label: 'Início', value: time(round.startedAt) },
            round.durationMs !== null && { label: 'Duração', value: duration(round.durationMs) },
          ]}
        />
        {round.attempts.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-medium">Agentes usados</h3>
            <ul className="flex flex-col gap-1 text-sm">
              {round.attempts.map((a, i) => (
                <li key={i} className="flex items-start gap-2">
                  {a.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-bad" />}
                  <span className="min-w-0">
                    {a.agent}
                    <span className="text-muted">
                      {a.model && ` (${a.model})`} · {a.role === 'review' ? 'revisão' : 'segunda opinião'}
                      {a.usage && ` · ${tokens(a.usage.total)}`}
                      {a.error && ` · ${a.error}`}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {round.steps.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-medium">Etapas</h3>
            <Steps round={round} />
          </div>
        )}
        {round.scopeFiles.length > 0 && (
          <div>
            <h3 className="mb-1 text-sm font-medium">Arquivos lidos por inteiro</h3>
            <ul className="max-h-48 overflow-y-auto font-mono text-xs text-muted">
              {round.scopeFiles.map((f) => (
                <li key={f} className="truncate" title={f}>
                  {f}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Disclosure>
  );
}

function Findings({ round, editable, onEdit, onRemove }: { round: RoundDetail; editable: boolean; onEdit: (f: FindingRow) => void; onRemove: (f: FindingRow) => void }) {
  const focusNames = Object.fromEntries(round.focuses.map((f) => [f.slug, f.name])) as Record<string, string>;
  return (
    <DataTable<FindingRow>
      title="Apontamentos"
      source="findings"
      prefix="f_"
      fixedFilters={{ round: String(round.id) }}
      defaultPageSize={25}
      rowKey={(f) => f.id}
      searchPlaceholder={round.findings > 10 ? 'Buscar no texto ou no arquivo' : undefined}
      filters={
        round.findings > 1
          ? [
              { key: 'severity', label: 'Severidade', options: severities.map((s) => ({ value: s, label: severityText[s] })) },
              ...(round.focuses.length ? [{ key: 'focus', label: 'Foco', text: (v: string) => focusNames[v] ?? v }] : []),
            ]
          : []
      }
      empty={round.scope === 'replies' ? 'Nenhum apontamento continua pendente.' : 'O agente não encontrou problemas.'}
      columns={[
        { key: 'severity', header: 'Severidade', sortable: true, className: 'align-top!', render: (f) => <SeverityBadge severity={f.severity} /> },
        {
          key: 'title',
          header: 'Apontamento',
          sortable: true,
          sortFirst: 'asc',
          className: 'w-full max-w-0 min-w-64',
          render: (f) => (
            <div className="max-w-[90ch]">
              <p className="font-medium">
                <AgentText text={f.title} />
              </p>
              <p className="mb-1 text-xs text-muted">
                <code className="break-all">{place(f)}</code>
                {f.focus && ` · ${focusNames[f.focus] ?? f.focus}`} · {f.repeated ? 'já apontado antes, não repete o comentário' : f.inline ? 'comentário na linha' : 'no corpo da revisão'}
              </p>
              <FindingBody finding={f} />
            </div>
          ),
        },
        { key: 'confidence', header: 'Confiança', sortable: true, className: 'hidden text-right align-top! tabular-nums @2xl:table-cell', render: (f) => percent(f.confidence, 1) },
        ...(editable
          ? [
              {
                key: 'actions',
                header: '',
                className: 'w-10 align-top!',
                render: (f: FindingRow) => (
                  <Menu
                    label={`Ações do apontamento ${f.title}`}
                    items={[
                      { label: 'Editar', icon: Pencil, onSelect: () => onEdit(f) },
                      { label: 'Remover', icon: Trash2, danger: true, onSelect: () => onRemove(f) },
                    ]}
                  />
                ),
              },
            ]
          : []),
      ]}
    />
  );
}

export function RoundPage({ id }: { id: number }) {
  const { version } = useAppState();
  const { data: round, error, loading, reload } = useLoad(() => api.round(id), [id, version]);
  useCrumbs(round ? [{ label: 'Pull requests', href: href(['pulls']) }, { label: round.prKey, href: href(['pull', round.prKey]) }, { label: `Rodada #${round.seq}` }] : [{ label: 'Rodada' }]);
  if (error && !round)
    return (
      <Card>
        <LoadError message={error} onRetry={reload} />
      </Card>
    );
  if (!round) {
    if (loading) return <Loading label="Carregando a rodada…" />;
    return (
      <Card className="flex flex-col items-start gap-3 p-5">
        <div>
          <p className="font-medium">Rodada não encontrada</p>
          <p className="text-sm text-muted">Ela pode ter saído numa limpeza do histórico.</p>
        </div>
        <Button onClick={() => go(['runs'])}>Ver execuções</Button>
      </Card>
    );
  }
  return <RoundView round={round} />;
}

function RoundView({ round }: { round: RoundDetail }) {
  const draft = useDraft('round-' + round.id, { summary: round.summary, decision: round.decision ?? ('COMMENT' as Decision) });
  const [editing, setEditing] = useState<FindingRow | null>(null);
  const [removing, setRemoving] = useState<FindingRow | null>(null);
  const [answering, setAnswering] = useState<ThreadReply | null>(null);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const { busy, run, note } = useBusy();
  const editable = isDraft(round);
  const waitingReplies = isWaitingReplies(round);
  const sent = round.status === 'published' || waitingReplies;
  const finished = ['pending', 'simulated', 'published', 'discarded'].includes(round.status);
  const dirty = editable && draft.dirty;
  const outgoing = round.replies.filter((r) => r.verdict !== 'waiting' && r.outcome !== 'sent' && !(r.resolved && r.verdict !== 'insisted')).length;
  const save = () => api.editRound(round.id, draft.patch).then(draft.settle);
  useEffect(() => {
    if (editable) void api.freshen(round.id).catch(() => undefined);
  }, [round.id, editable]);
  const act = (action: () => Promise<unknown>, success: string) => {
    setConfirm(null);
    void run(action, success);
  };

  return (
    <>
      <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-64 flex-1">
          <p className="text-sm text-muted">
            {round.repo}#{round.number} · rodada #{round.seq}
            {round.agent && ` · ${round.agent}`} · <span title={time(round.startedAt)}>{relative(round.startedAt)}</span>
            {round.edited && ' · editada por você'}
            {round.newer && (
              <>
                {' · '}
                <a className="rounded text-brand hover:underline" href={href(['round', round.newer.id])}>
                  ver a mais recente, #{round.newer.seq}
                </a>
              </>
            )}
          </p>
          <h1 className="mt-0.5 text-xl font-semibold wrap-break-word">{round.title}</h1>
        </div>
        <Button onClick={() => go(['pull', round.prKey])}>Ver a PR</Button>
      </header>

      <Situation
        round={round}
        busy={busy}
        note={note}
        dirty={dirty}
        ask={setConfirm}
        verify={() => void run(() => api.publish(round.id), 'Envio confirmado no GitHub.')}
        rerun={(full) => void run(() => api.rerun(round.repo, round.number, full), full ? 'Revisão completa adicionada à fila.' : 'Nova rodada adicionada à fila.')}
      />

      {round.status === 'discarded' && draft.dirty && (
        <Notice tone="warn" title="Suas alterações desta rodada não tinham sido salvas">
          <div className="flex flex-col items-start gap-2">
            {draft.patch.decision && <p>Decisão: {decisionText[draft.patch.decision]}</p>}
            {draft.patch.summary && <p className="max-w-[90ch] whitespace-pre-wrap">{draft.patch.summary}</p>}
            <div className="flex gap-2">
              {draft.patch.summary && (
                <CopyButton size="sm" text={draft.patch.summary} copied="Resumo copiado">
                  Copiar resumo
                </CopyButton>
              )}
              <Button size="sm" onClick={draft.reset}>
                Dispensar
              </Button>
            </div>
          </div>
        </Notice>
      )}

      {finished && (
        <Section
          title={editable ? 'Decisão e resumo' : 'Resumo'}
          description={editable ? 'Você pode ajustar os dois antes de publicar.' : undefined}
          actions={
            dirty ? (
              <div className="flex gap-2">
                <Button size="sm" onClick={draft.reset}>
                  Descartar alterações
                </Button>
                <Button size="sm" disabled={busy} onClick={() => run(save, 'Alterações salvas.')}>
                  Salvar
                </Button>
              </div>
            ) : (
              !editable && <DecisionBadge decision={round.decision} />
            )
          }
        >
          {editable ? (
            <>
              <div className="max-w-60">
                <Field label="Decisão" htmlFor="decision">
                  <Select<Decision> id="decision" value={draft.value.decision} onChange={(decision) => draft.update({ decision })} options={options(decisionText)} />
                </Field>
              </div>
              <Field label="Resumo" htmlFor="summary">
                <textarea id="summary" className={textareaClass} rows={4} value={draft.value.summary} onChange={(e) => draft.update({ summary: e.target.value })} />
              </Field>
            </>
          ) : (
            <p className="max-w-[90ch] text-sm whitespace-pre-wrap">
              {round.summary ? <AgentText text={round.summary} /> : 'O agente não escreveu resumo.'}
            </p>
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

      {finished && round.replies.length > 0 && <Replies round={round} editable={editable} onEdit={setAnswering} />}

      {finished && <Findings round={round} editable={editable} onEdit={setEditing} onRemove={setRemoving} />}

      <Card className="flex flex-col gap-3 p-5">
        {round.checks.length > 0 && <Checks checks={round.checks} />}
        <Execution round={round} />
        {round.body && (
          <Disclosure title={sent ? 'Texto publicado no GitHub' : 'Texto que vai para o GitHub'}>
            <pre className="overflow-x-auto rounded-lg bg-soft p-3 font-mono text-xs whitespace-pre-wrap">{round.body}</pre>
          </Disclosure>
        )}
      </Card>

      <FindingEditor
        finding={editing}
        onClose={() => setEditing(null)}
        onSave={(f) => {
          setEditing(null);
          void run(() => api.editRound(round.id, { findings: [{ id: f.id, severity: f.severity, title: f.title, body: f.body, suggestion: f.suggestion, missing: f.missing }] }), 'Apontamento atualizado.');
        }}
      />
      <ReplyEditor
        reply={answering}
        onClose={() => setAnswering(null)}
        onSave={({ threadId, verdict, message }) => {
          setAnswering(null);
          void run(() => api.editRound(round.id, { replies: [{ threadId, verdict, message }] }), 'Resposta atualizada.');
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
        title={waitingReplies ? 'Enviar o que falta?' : 'Publicar esta revisão no GitHub?'}
        confirmLabel={waitingReplies ? 'Enviar' : 'Publicar'}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          act(async () => {
            if (dirty) await save();
            await api.publish(round.id);
          }, waitingReplies ? 'Respostas enviadas ao GitHub.' : 'Publicada no GitHub.')
        }
      >
        {waitingReplies ? (
          `A revisão já está no GitHub e não é enviada de novo. Vai em seu nome só o que falta em ${count(outgoing, 'conversa', 'conversas')} de ${round.prKey}.`
        ) : (
          <>
            Ela vai em seu nome para {round.repo}#{round.number}, com a decisão “{decisionText[draft.value.decision]}” e {count(round.findings, 'apontamento', 'apontamentos')}.
            {outgoing > 0 && ` Também ${outgoing === 1 ? 'responde 1 conversa' : `responde ${outgoing} conversas`} e resolve as que foram aceitas ou corrigidas.`}
          </>
        )}
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'cancel'} danger title="Cancelar esta revisão?" confirmLabel="Cancelar a revisão" onCancel={() => setConfirm(null)} onConfirm={() => act(() => api.cancel(round.prKey), 'Cancelamento pedido.')}>
        O agente é interrompido e nada é publicado. O commit atual só volta à fila com um novo commit ou com “Revisar agora”.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'discard'}
        danger
        title={waitingReplies ? 'Descartar o que falta enviar?' : 'Descartar esta rodada?'}
        confirmLabel="Descartar"
        onCancel={() => setConfirm(null)}
        onConfirm={() => act(() => api.discard(round.id), waitingReplies ? 'As respostas que faltavam foram descartadas.' : 'Rodada descartada.')}
      >
        {waitingReplies
          ? 'A revisão publicada continua no GitHub. As respostas que faltam não serão enviadas.'
          : round.delivery?.phase === 'posting'
            ? 'O app não encontrou o envio no GitHub. Confira a PR antes: se a revisão estiver lá, ela continua publicada.'
            : 'Nada será publicado. A PR só volta a ser revisada sozinha quando o código mudar, ou se você pedir.'}
      </ConfirmDialog>
    </>
  );
}
