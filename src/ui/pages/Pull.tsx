import { ArrowRight, ExternalLink, FolderGit2, KeyRound, Play, Power, RotateCcw, Send, SlidersHorizontal, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { REPLACED_NOTE, type HistoryRow, type Priority, type PullDetail, type PullRow, type PullSituation } from '../../service/types.ts';
import { api } from '../api.ts';
import { queueBlockers } from '../Blocker.tsx';
import { Button, Card, Facts, Loading, LoadError, Menu, Select, StatusPanel, Switch, useLoad, type Tone } from '../components.tsx';
import { useAppState, useCrumbs } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { AgentText, FindingItem, SeverityCounts } from '../Findings.tsx';
import { count, decisionText, githubReviewText, relative, scopeText, sha, sizeText, time, triggerText } from '../format.ts';
import { usePullActions } from '../pullActions.tsx';
import { go, href } from '../router.ts';
import { DecisionBadge, RoundStatusBadge, SituationBadge, sourceList } from '../Status.tsx';

const MAX_FINDINGS = 5;

type Actions = ReturnType<typeof usePullActions>;
type Step = { tone: Tone; title: string; text?: ReactNode; actions?: ReactNode };

function reviewedTitle(pull: PullRow) {
  const verb = githubReviewText[pull.reviewedState ?? '']?.toLowerCase();
  if (!verb) return 'Este commit já foi revisado';
  return pull.reviewedBy === 'github' ? `Você ${verb} no GitHub` : `O app ${verb} em seu nome`;
}

function nextStep({ pull, review, running, failure, waiting, findings }: PullDetail, actions: Actions, blocked: string, online: boolean): Step {
  const reviewNow = (label = 'Revisar agora', variant: 'primary' | 'secondary' = 'primary') =>
    online ? (
      <Button key="review" variant={variant} disabled={actions.busy} onClick={() => actions.request([pull], 'review')}>
        <Play className="size-4" />
        {label}
      </Button>
    ) : (
      <Button key="connect" variant={variant} onClick={() => go(['account'])}>
        <KeyRound className="size-4" />
        Conectar o GitHub
      </Button>
    );
  const leaveQueue = (
    <Button key="leave" disabled={actions.busy} onClick={() => actions.request([pull], 'cancel')}>
      <XCircle className="size-4" />
      Tirar da fila
    </Button>
  );
  const openRound = (id: number, label: string, variant: 'primary' | 'secondary' = 'secondary') => (
    <Button key="round" variant={variant} onClick={() => go(['round', id])}>
      {label}
      <ArrowRight className="size-4" />
    </Button>
  );
  const criteria = (
    <Button key="criteria" onClick={() => go(['automation'])}>
      <SlidersHorizontal className="size-4" />
      Ajustar critérios
    </Button>
  );
  const reason = pull.eligibility.message;

  switch (pull.situation) {
    case 'pending': {
      const suggestion = review?.decision ? `${review.agent || 'O agente'} sugere ${decisionText[review.decision].toLowerCase()}, com ${findings.length ? count(findings.length, 'apontamento', 'apontamentos') : 'nenhum problema'}.` : '';
      if (pull.reviewOutdated)
        return {
          tone: 'warn',
          title: 'A PR mudou depois da revisão',
          text: `${suggestion} Como chegaram commits novos, ela não pode mais ser publicada. ${reason}`,
          actions: [reviewNow('Atualizar agora'), review && openRound(review.id, 'Ver a revisão anterior')],
        };
      return {
        tone: 'brand',
        title: 'Revisão pronta para você conferir',
        text: `${suggestion} Nada foi publicado ainda.`,
        actions: review && (
          <Button variant="primary" onClick={() => go(['round', review.id])}>
            <Send className="size-4" />
            Conferir e publicar
          </Button>
        ),
      };
    }
    case 'failed':
      return {
        tone: 'bad',
        title: 'A revisão falhou',
        text: (
          <>
            {failure?.error ?? reason}
            {failure && <span className="block">{reason}</span>}
          </>
        ),
        actions: [
          reviewNow('Tentar de novo'),
          failure && openRound(failure.roundId, 'Ver detalhes'),
          <Button key="agents" onClick={() => go(['agents'])}>
            Ver agentes
          </Button>,
        ],
      };
    case 'running':
      return {
        tone: 'brand',
        title: 'Em revisão agora',
        text: running ? `${running.step ?? 'Preparando'} · começou ${relative(running.startedAt)}` : 'Preparando a revisão.',
        actions: [
          running && openRound(running.roundId, 'Acompanhar'),
          <Button key="cancel" disabled={actions.busy} onClick={() => actions.request([pull], 'cancel')}>
            <XCircle className="size-4" />
            Cancelar
          </Button>,
        ],
      };
    case 'queued': {
      const place = pull.queue?.position === 1 ? 'É a próxima da fila' : pull.queue?.position ? `Na fila, em ${pull.queue.position}º lugar` : 'Na fila';
      const retryAt = pull.queue?.manual || !blocked ? pull.queue?.notBefore : null;
      const later = retryAt && Date.parse(retryAt) > Date.now() ? ` Tenta de novo ${relative(retryAt)}.` : '';
      return {
        tone: 'brand',
        title: place,
        text: (pull.queue?.manual ? 'Pedido manual: não espera limite nem horário.' : blocked || reason) + later + (pull.queue?.note && !failure ? ` ${pull.queue.note}` : ''),
        actions: [!pull.queue?.manual && reviewNow(), leaveQueue],
      };
    }
    case 'waiting-checks':
      return {
        tone: 'warn',
        title: 'Esperando os checks do GitHub',
        text: waiting.length ? `Ainda rodando: ${waiting.slice(0, 5).join(', ')}${waiting.length > 5 ? ` e mais ${waiting.length - 5}` : ''}. A revisão começa quando terminarem.` : (pull.queue?.note ?? reason),
        actions: [reviewNow('Revisar sem esperar'), leaveQueue],
      };
    case 'eligible':
    case 'unknown':
      return {
        tone: 'neutral',
        title: pull.situation === 'eligible' ? 'Aguardando revisão' : 'Ainda não avaliada',
        text: blocked || (pull.situation === 'eligible' ? reason : 'A próxima sincronização decide se ela entra na fila.'),
        actions: reviewNow(),
      };
    case 'reviewed':
      return { tone: 'ok', title: reviewedTitle(pull), text: `${reason} Nada a fazer até chegarem commits novos.`, actions: review && openRound(review.id, 'Ver a revisão') };
    case 'simulated':
      return {
        tone: 'neutral',
        title: 'Revisão simulada: nada foi publicado',
        text: review?.decision ? `Em modo de publicação, a decisão seria ${decisionText[review.decision].toLowerCase()}.` : reason,
        actions: review && openRound(review.id, 'Conferir e publicar'),
      };
    case 'analyzed':
      return { tone: 'ok', title: 'Este commit já foi analisado', text: reason, actions: [reviewNow('Revisar de novo', 'secondary'), review && openRound(review.id, 'Ver a revisão')] };
    case 'no-changes':
      return { tone: 'ok', title: 'Commits novos, mas o código não mudou', text: reason, actions: review && openRound(review.id, 'Ver a última revisão') };
    case 'cancelled':
      return { tone: 'neutral', title: 'Você cancelou a revisão deste commit', text: 'Ela volta à fila com um commit novo, ou agora, se você pedir.', actions: reviewNow() };
    case 'disabled':
      return {
        tone: 'neutral',
        title: 'Revisão automática desligada nesta PR',
        text: 'O app só revisa quando você pedir.',
        actions: [
          <Button key="enable" variant="primary" disabled={actions.busy} onClick={() => actions.request([pull], 'enable')}>
            <Power className="size-4" />
            Ligar revisão automática
          </Button>,
          reviewNow('Revisar agora', 'secondary'),
        ],
      };
    case 'out-of-scope':
      return {
        tone: 'neutral',
        title: 'O repositório está desligado',
        text: `As PRs de ${pull.repo} não são revisadas sozinhas.`,
        actions: [
          <Button key="repo" variant="primary" onClick={() => api.setReposEnabled([pull.repo], true)}>
            <FolderGit2 className="size-4" />
            Ligar o repositório
          </Button>,
          reviewNow('Revisar agora', 'secondary'),
        ],
      };
    case 'ignored':
      return {
        tone: 'neutral',
        title: 'Ignorada por você',
        text: 'Fica fora da fila e da lista de PRs.',
        actions: (
          <Button variant="primary" disabled={actions.busy} onClick={() => actions.request([pull], 'restore')}>
            <RotateCcw className="size-4" />
            Restaurar
          </Button>
        ),
      };
    case 'closed':
      return { tone: 'neutral', title: pull.merged ? 'PR mesclada' : 'PR fechada sem mesclar', text: 'Não há mais o que revisar. O histórico continua guardado aqui.' };
    default:
      return { tone: 'neutral', title: { draft: 'PR em rascunho', own: 'PR aberta por você', filtered: 'Um filtro deixa esta PR de fora', 'not-matched': 'Fora dos critérios de descoberta' }[pull.situation], text: reason, actions: [reviewNow('Revisar agora', 'secondary'), criteria] };
  }
}

const explainsFailure: PullSituation[] = ['failed', 'running', 'closed', 'ignored'];

function Situation({ detail, actions }: { detail: PullDetail; actions: Actions }) {
  const { pull, failure } = detail;
  const state = useAppState();
  const online = state.github.state === 'connected' || state.github.state === 'unknown';
  const blocked = queueBlockers(state).map((b) => `${b.title}. ${b.text}`).join(' ');
  const step = nextStep(detail, actions, blocked, online);
  return (
    <div aria-live="polite">
      <StatusPanel tone={step.tone} title={step.title} badge={<SituationBadge situation={pull.situation} />} note={actions.failed && actions.note} actions={step.actions}>
        {step.text}
        {failure && !explainsFailure.includes(pull.situation) && (
          <span className="block">
            <a className="rounded font-medium text-bad hover:underline" href={href(['round', failure.roundId])}>
              A última tentativa falhou {relative(failure.at)}
            </a>
            : {failure.error}
          </span>
        )}
      </StatusPanel>
    </div>
  );
}

function ReviewResult({ detail }: { detail: PullDetail }) {
  const { review, findings, pull } = detail;
  if (!review) return null;
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="font-semibold">Resultado da revisão</h2>
        <DecisionBadge decision={review.decision} />
        <a href={href(['round', review.id])} className="ml-auto inline-flex items-center gap-1 rounded text-sm font-medium text-brand hover:underline">
          Rodada #{review.seq}
          <ArrowRight className="size-4" />
        </a>
      </div>
      <p className="mt-1 text-xs text-muted">
        {review.agent || 'Agente'} · {relative(review.finishedAt ?? review.startedAt)} · commit <code>{sha(review.headSha)}</code>
        {pull.reviewOutdated && <span className="text-warn"> (a PR já está em {sha(pull.headSha)})</span>}
        {review.status === 'pending' && ' · ainda não publicada'}
        {review.status === 'simulated' && ' · simulação'}
        {review.status === 'discarded' && (review.notes.includes(REPLACED_NOTE) ? ' · substituída por uma mais nova' : ' · descartada por você')}
      </p>
      {review.summary && (
        <p className="mt-3 max-w-[90ch] text-sm whitespace-pre-wrap">
          <AgentText text={review.summary} />
        </p>
      )}
      <div className="mt-3">
        <SeverityCounts findings={findings} />
      </div>
      {findings.length > 0 && (
        <div className="mt-2 border-t border-line">
          {findings.slice(0, MAX_FINDINGS).map((f) => (
            <FindingItem key={f.id} finding={f} />
          ))}
          {findings.length > MAX_FINDINGS && (
            <a href={href(['round', review.id])} className="block rounded border-t border-line pt-3 text-sm font-medium text-brand hover:underline">
              Ver os {findings.length} apontamentos
            </a>
          )}
        </div>
      )}
    </Card>
  );
}

function historyNote(row: HistoryRow) {
  if (row.kind === 'github') return row.counts ? 'feita por você no GitHub' : row.review.state === 'DISMISSED' ? 'descartada no GitHub, não conta como revisão' : 'comentários soltos, não contam como revisão';
  const { round } = row;
  if (row.dismissed) return 'descartada no GitHub, não conta mais como revisão';
  if (round.error) return round.error;
  const origin = `${scopeText[round.scope].toLowerCase()} · ${triggerText[round.trigger].toLowerCase()}`;
  return round.status === 'running' ? origin : `${origin} · ${count(round.findings, 'apontamento', 'apontamentos')}`;
}

function History({ prKey }: { prKey: string }) {
  return (
    <DataTable<HistoryRow>
      title="Histórico"
      source="history"
      prefix="h_"
      fixedFilters={{ pr: prKey }}
      defaultPageSize={10}
      rowKey={(r) => r.key}
      onRowClick={(r) => r.kind === 'round' && go(['round', r.round.id])}
      empty="Nenhuma revisão nesta PR ainda, nem pelo app nem por você no GitHub."
      columns={[
        {
          key: 'event',
          header: 'Revisão',
          className: 'w-full max-w-0 min-w-40',
          render: (r) => (
            <div className="min-w-0">
              {r.kind === 'round' ? (
                <a href={href(['round', r.round.id])} className="rounded font-medium hover:text-brand">
                  Rodada #{r.round.seq}
                </a>
              ) : (
                <span className="font-medium">Sua revisão</span>
              )}
              <span className="line-clamp-1 text-xs text-muted" title={historyNote(r)}>
                {historyNote(r)}
              </span>
            </div>
          ),
        },
        {
          key: 'result',
          header: 'Resultado',
          render: (r) =>
            r.kind === 'github' ? (
              (githubReviewText[r.review.state] ?? r.review.state)
            ) : (
              <span className="flex flex-wrap items-center gap-1 @3xl:flex-nowrap">
                <RoundStatusBadge status={r.round.status} />
                {r.round.decision && r.round.status !== 'failed' && r.round.status !== 'cancelled' && <DecisionBadge decision={r.round.decision} />}
              </span>
            ),
        },
        { key: 'agent', header: 'Agente', className: 'hidden whitespace-nowrap @2xl:table-cell', render: (r) => (r.kind === 'round' && r.round.agent) || <span className="text-muted">—</span> },
        { key: 'commit', header: 'Commit', className: 'hidden @xl:table-cell', render: (r) => <code className="text-xs">{sha(r.kind === 'round' ? r.round.headSha : r.review.commitId)}</code> },
        { key: 'at', header: 'Quando', className: 'whitespace-nowrap text-muted', render: (r) => <span title={time(r.at)}>{relative(r.at)}</span> },
      ]}
    />
  );
}

function Side({ pull, actions }: { pull: PullRow; actions: Actions }) {
  return (
    <aside className="grid content-start items-start gap-5 @xl:grid-cols-2 @3xl:grid-cols-1">
      <Card className="p-5">
        <h2 className="mb-3 font-semibold">Neste app</h2>
        <div className="flex flex-col gap-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted">Revisão automática</span>
            <Switch label="Revisão automática nesta PR" checked={!pull.disabled && !pull.ignored} disabled={actions.busy || pull.ignored || !pull.open} onChange={(on) => actions.request([pull], on ? 'enable' : 'disable')} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="priority" className="text-muted">
              Prioridade
            </label>
            <span className="w-28">
              <Select
                id="priority"
                value={String(pull.priority) as '1' | '0' | '-1'}
                onChange={(v) => actions.request([pull], 'priority', Number(v) as Priority)}
                options={[
                  { value: '1', label: 'Alta' },
                  { value: '0', label: 'Normal' },
                  { value: '-1', label: 'Baixa' },
                ]}
              />
            </span>
          </div>
          <Facts items={[{ label: 'Encontrada por', value: sourceList(pull.sources) }, { label: 'Sincronizada', value: relative(pull.syncedAt), title: time(pull.syncedAt) }]} />
        </div>
      </Card>
      <Card className="p-5">
        <h2 className="mb-3 font-semibold">No GitHub</h2>
        <Facts
          items={[
            { label: 'Autor', value: pull.author },
            { label: 'Branch', value: <code className="text-xs wrap-anywhere">{pull.branch || '—'}</code> },
            { label: 'Destino', value: <code className="text-xs wrap-anywhere">{pull.baseRef || '—'}</code> },
            { label: 'Commit atual', value: <code className="text-xs">{sha(pull.headSha)}</code> },
            { label: 'Tamanho', value: sizeText(pull.additions, pull.deletions, pull.changedFiles) },
            pull.commits !== null && { label: 'Commits', value: pull.commits },
            pull.labels.length > 0 && { label: 'Labels', value: pull.labels.join(', ') },
            { label: 'Aberta', value: relative(pull.createdAt), title: time(pull.createdAt) },
            { label: 'Atualizada', value: relative(pull.remoteUpdatedAt), title: time(pull.remoteUpdatedAt) },
          ]}
        />
      </Card>
    </aside>
  );
}

export function PullPage({ prKey }: { prKey: string }) {
  const { version } = useAppState();
  const { data, error, loading, reload } = useLoad(() => api.pull(prKey), [prKey, version]);
  const actions = usePullActions();
  useCrumbs([{ label: 'Pull requests', href: href(['pulls']) }, { label: prKey }]);

  if (error && !data)
    return (
      <Card>
        <LoadError message={error} onRetry={reload} />
      </Card>
    );
  if (!data) {
    if (loading) return <Loading label="Carregando a PR…" />;
    return (
      <Card className="flex flex-col items-start gap-3 p-5">
        <div>
          <p className="font-medium">PR não encontrada</p>
          <p className="text-sm text-muted">Ela pode ter saído numa limpeza de dados. A próxima sincronização traz de volta as que ainda atendem aos critérios.</p>
        </div>
        <Button onClick={() => go(['pulls'])}>Ver todas as PRs</Button>
      </Card>
    );
  }

  const { pull } = data;
  const menu = actions.items(pull, { automation: false }).slice(2);
  return (
    <>
      <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-64 flex-1">
          <p className="text-sm text-muted">
            {pull.repo}#{pull.number} · {pull.author}
            {pull.draft && ' · rascunho'}
          </p>
          <h1 className="mt-0.5 text-xl font-semibold wrap-break-word">{pull.title}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => api.openUrl(pull.url)}>
            <ExternalLink className="size-4" />
            Abrir no GitHub
          </Button>
          <Menu label="Mais ações" items={menu} className="border border-line bg-card" />
        </div>
      </header>
      <Situation detail={data} actions={actions} />
      <div className="@container">
        <div className="grid gap-5 @3xl:grid-cols-[minmax(0,1fr)_18rem] @5xl:grid-cols-[minmax(0,1fr)_23rem]">
          <div className="flex min-w-0 flex-col gap-5">
            <ReviewResult detail={data} />
            <History prKey={pull.key} />
          </div>
          <Side pull={pull} actions={actions} />
        </div>
      </div>
      {actions.dialog}
    </>
  );
}
