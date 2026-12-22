import { ExternalLink, GitBranch, GitCommitHorizontal, Play } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { roundStatuses, type GithubReviewRow, type PullRow, type RoundRow } from '../../service/types.ts';
import { api } from '../api.ts';
import { Badge, Button, Card, Menu } from '../components.tsx';
import { useAppState, useCrumbs } from '../context.ts';
import { DataTable } from '../DataTable.tsx';
import { decisionText, duration, githubReviewText, options, relative, roundStatusText, scopeText, sha, sizeText, sourceText, time, triggerText } from '../format.ts';
import { usePullActions } from '../pullActions.tsx';
import { go, href } from '../router.ts';
import { DecisionBadge, EligibilityBadge, PriorityBadge, PullStateBadge, RoundStatusBadge } from '../Status.tsx';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

function EligibilityCard({ pull }: { pull: PullRow }) {
  const q = pull.queue;
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">Elegibilidade</h2>
        <EligibilityBadge eligibility={pull.eligibility} />
      </div>
      <p className="text-sm">{pull.eligibility.message || 'Ainda não avaliada. A avaliação acontece na próxima sincronização.'}</p>
      <dl className="grid grid-cols-2 gap-3">
        <Fact label="Na fila">
          {q ? (q.status === 'running' ? 'Revisando agora' : `${q.position ?? '—'}º lugar${q.manual ? ' · pedido manual' : ''}`) : 'Não'}
        </Fact>
        <Fact label="Avaliada">{time(pull.eligibility.checkedAt)}</Fact>
        {q?.notBefore && Date.parse(q.notBefore) > Date.now() && <Fact label="Próxima tentativa">{relative(q.notBefore)}</Fact>}
        {q?.note && <Fact label="Observação">{q.note}</Fact>}
        <Fact label="Revisão automática">{pull.ignored ? 'Ignorada' : pull.disabled ? 'Desligada para esta PR' : 'Ligada'}</Fact>
        <Fact label="Prioridade">
          <PriorityBadge priority={pull.priority} />
        </Fact>
      </dl>
    </Card>
  );
}

function ReviewCard({ pull }: { pull: PullRow }) {
  const state = pull.reviewedState ? (githubReviewText[pull.reviewedState] ?? pull.reviewedState) : null;
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">Última revisão</h2>
        {pull.newCommits && <Badge tone="warn">Commits novos desde então</Badge>}
      </div>
      {pull.reviewedAt ? (
        <dl className="grid grid-cols-2 gap-3">
          <Fact label="Quando">{time(pull.reviewedAt)}</Fact>
          <Fact label="Por">{pull.reviewedBy === 'github' ? 'Você, direto no GitHub' : 'O app, em seu nome'}</Fact>
          <Fact label="Resultado">{state ?? '—'}</Fact>
          <Fact label="Commit revisado">
            <code className="text-xs">{sha(pull.reviewedSha)}</code>
            {pull.reviewedSha && pull.reviewedSha !== pull.headSha && (
              <span className="text-xs text-muted">
                {' '}
                → atual <code>{sha(pull.headSha)}</code>
              </span>
            )}
          </Fact>
        </dl>
      ) : (
        <p className="text-sm text-muted">Nenhuma revisão formal sua nesta PR (pelo app ou no GitHub). Comentários soltos não contam como revisão.</p>
      )}
      <p className="text-xs text-muted">
        Só revisões formais da sua conta (aprovar, pedir mudanças ou comentar com texto) contam. Revisões descartadas no GitHub deixam de valer como base.
      </p>
    </Card>
  );
}

export function PullPage({ prKey }: { prKey: string }) {
  const { version } = useAppState();
  const [pull, setPull] = useState<PullRow | null | undefined>(undefined);
  const actions = usePullActions();
  useCrumbs([{ label: 'Revisão' }, { label: 'Pull requests', href: href(['pulls']) }, { label: prKey }]);

  useEffect(() => {
    api.pull(prKey).then(setPull);
  }, [prKey, version]);

  if (pull === undefined) return <p className="text-muted">Carregando…</p>;
  if (pull === null)
    return (
      <Card className="p-5">
        <p className="font-medium">PR não encontrada.</p>
        <p className="text-sm text-muted">Ela pode ter sido removida por uma limpeza de dados. A próxima sincronização traz de volta as PRs que ainda atendem aos critérios.</p>
      </Card>
    );

  const running = pull.queue?.status === 'running';
  const cannotRun = !pull.open ? 'A PR está fechada.' : pull.ignored ? 'Restaure a PR antes.' : running ? 'Já está em revisão.' : undefined;

  return (
    <>
      <Card className="p-5">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted">
              {pull.repo}#{pull.number} · por {pull.author}
              {pull.createdAt && <> · aberta {time(pull.createdAt)}</>}
              {pull.remoteUpdatedAt && <> · atualizada no GitHub {time(pull.remoteUpdatedAt)}</>}
            </p>
            <h1 className="mt-1 text-xl font-semibold">{pull.title}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <EligibilityBadge eligibility={pull.eligibility} />
              {pull.rounds > 0 && <PullStateBadge state={pull.state} />}
              {(pull.state === 'pending' || pull.state === 'simulated') && <DecisionBadge decision={pull.decision} />}
              {pull.priority !== 0 && <PriorityBadge priority={pull.priority} />}
              {pull.draft && <Badge>Rascunho</Badge>}
              {!pull.open && <Badge>{pull.merged ? 'Mesclada' : 'Fechada'}</Badge>}
              {pull.ignored && <Badge tone="warn">Ignorada</Badge>}
              {pull.disabled && <Badge tone="warn">Automação desligada</Badge>}
              {pull.labels.map((l) => (
                <Badge key={l}>{l}</Badge>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => api.openUrl(pull.url)}>
              <ExternalLink className="size-4" />
              Abrir no GitHub
            </Button>
            <Button variant="primary" disabled={actions.busy || !!cannotRun} title={cannotRun} onClick={() => actions.request([pull], 'review')}>
              <Play className="size-4" />
              Revisar agora
            </Button>
            <Menu label="Mais ações" items={actions.items(pull).slice(2)} />
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 md:grid-cols-4 xl:grid-cols-6">
          <Fact label="Branch">
            <span className="inline-flex items-center gap-1">
              <GitBranch className="size-3.5 text-muted" />
              <code className="truncate text-xs">{pull.branch || '—'}</code> → <code className="text-xs">{pull.baseRef}</code>
            </span>
          </Fact>
          <Fact label="Commit atual">
            <span className="inline-flex items-center gap-1">
              <GitCommitHorizontal className="size-3.5 text-muted" />
              <code className="text-xs">{sha(pull.headSha)}</code>
            </span>
          </Fact>
          <Fact label="Tamanho">{sizeText(pull.additions, pull.deletions, pull.changedFiles)}</Fact>
          <Fact label="Commits">{pull.commits ?? '—'}</Fact>
          <Fact label="Encontrada por">{pull.sources.length ? pull.sources.map((s) => sourceText[s]).join(', ') : 'Nenhum critério atual'}</Fact>
          <Fact label="Sincronizada">{time(pull.syncedAt)}</Fact>
        </dl>
        {actions.note && <div className="mt-3">{actions.note}</div>}
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        <EligibilityCard pull={pull} />
        <ReviewCard pull={pull} />
      </div>
      <DataTable<RoundRow>
        title="Rodadas do app"
        source="rounds"
        prefix="r_"
        fixedFilters={{ pr: pull.key }}
        defaultPageSize={10}
        rowKey={(r) => r.id}
        filters={[
          { key: 'status', label: 'Estado', options: roundStatuses.map((s) => ({ value: s, label: roundStatusText[s] })) },
          { key: 'decision', label: 'Decisão', options: options(decisionText) },
        ]}
        onRowClick={(r) => go(['round', r.id])}
        empty="O app ainda não revisou esta PR."
        columns={[
          { key: 'seq', header: 'Rodada', sortable: true, render: (r) => <span className="font-medium">#{r.seq}</span> },
          { key: 'status', header: 'Estado', sortable: true, render: (r) => <RoundStatusBadge status={r.status} /> },
          { key: 'decision', header: 'Decisão', sortable: true, render: (r) => <DecisionBadge decision={r.decision} /> },
          {
            key: 'scope',
            header: 'Escopo',
            render: (r) => (
              <span className="text-xs">
                {scopeText[r.scope]} · {triggerText[r.trigger].toLowerCase()}
              </span>
            ),
          },
          {
            key: 'headSha',
            header: 'Commit',
            render: (r) => (
              <span className="flex items-center gap-1">
                <code className="text-xs">{sha(r.headSha)}</code>
                {r.outdated && <Badge>antigo</Badge>}
              </span>
            ),
          },
          { key: 'agent', header: 'Agente', sortable: true, render: (r) => r.agent || '—' },
          { key: 'findings', header: 'Apontamentos', sortable: true, className: 'text-right', render: (r) => r.findings },
          { key: 'durationMs', header: 'Duração', className: 'whitespace-nowrap', sortable: true, render: (r) => duration(r.durationMs) },
          { key: 'startedAt', header: 'Início', className: 'whitespace-nowrap', sortable: true, render: (r) => time(r.startedAt) },
          { key: 'error', header: 'Observação', render: (r) => <span className="line-clamp-1 max-w-[40ch] text-xs text-muted">{r.error ?? (r.publishedAt ? 'publicada ' + time(r.publishedAt) : '')}</span> },
        ]}
      />
      <DataTable<GithubReviewRow>
        title="Suas revisões no GitHub"
        source="github-reviews"
        prefix="g_"
        fixedFilters={{ pr: pull.key }}
        defaultPageSize={10}
        rowKey={(r) => r.id}
        empty="Nenhuma revisão da sua conta nesta PR."
        columns={[
          {
            key: 'state',
            header: 'Revisão',
            sortable: true,
            render: (r) => <Badge tone={r.state === 'APPROVED' ? 'ok' : r.state === 'CHANGES_REQUESTED' ? 'bad' : 'neutral'}>{githubReviewText[r.state] ?? r.state}</Badge>,
          },
          { key: 'commitId', header: 'Commit', render: (r) => <code className="text-xs">{sha(r.commitId)}</code> },
          {
            key: 'origin',
            header: 'Origem',
            render: (r) =>
              r.roundId ? (
                <a className="text-brand hover:underline" href={href(['round', r.roundId])} onClick={(e) => e.stopPropagation()}>
                  Publicada pelo app
                </a>
              ) : (
                <span className="text-xs text-muted">Feita por você no GitHub</span>
              ),
          },
          {
            key: 'counts',
            header: 'Conta como revisão',
            render: (r) =>
              r.state === 'DISMISSED' ? (
                <span className="text-xs text-muted">Não: descartada</span>
              ) : r.state === 'COMMENTED' && !r.hasBody ? (
                <span className="text-xs text-muted">Não: só comentários soltos</span>
              ) : (
                <span className="text-xs">Sim</span>
              ),
          },
          { key: 'submittedAt', header: 'Enviada', sortable: true, className: 'whitespace-nowrap', render: (r) => time(r.submittedAt) },
        ]}
      />
      {actions.dialog}
    </>
  );
}
