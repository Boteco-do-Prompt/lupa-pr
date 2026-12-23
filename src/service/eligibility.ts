import { hasRelevantChange, type SnapshotChange } from './diff.ts';
import { authorAllowed, excludedBy } from './discovery.ts';
import { MAX_FAILED_ATTEMPTS, type Decision, type DiscoverySettings, type DiscoverySource, type Eligibility, type EligibilityCode, type GithubReview, type RoundScope, type RoundStatus } from './types.ts';

export const RETRY_BASE_MS = 5 * 60_000;
export const ANSWER_QUIET_MS = 10 * 60_000;

export type RoundFact = {
  id: number;
  seq: number;
  headSha: string;
  status: RoundStatus;
  decision: Decision | null;
  startedAt: string;
  finishedAt: string | null;
  publishedAt: string | null;
  githubReviewId: number | null;
  trigger: 'auto' | 'manual';
  scope: RoundScope;
};

export type Baseline = { kind: 'github' | 'app'; sha: string; at: string; label: string; roundId: number | null; state: string | null; untracked?: boolean };

export type EligibilityInput = {
  now: Date;
  viewer: string;
  manual: boolean;
  running: boolean;
  incrementalEnabled: boolean;
  pull: { repo: string; author: string; labels: string[]; draft: boolean; open: boolean; headSha: string };
  prefs: { ignored: boolean; disabled: boolean; skipSha: string | null; settledSha: string | null };
  sources: DiscoverySource[];
  discovery: DiscoverySettings;
  repoEnabled: boolean;
  rounds: RoundFact[];
  reviews: GithubReview[];
  change: SnapshotChange | null | undefined;
  answeredAt: string | null;
};

export type EligibilityResult = Eligibility & { baseline: Baseline | null; reference: Reference | null; incremental: boolean; answers: 'only' | 'update' | null; retryAt: string | null };

export type Reference = { sha: string; label: string; at: string; roundId: number | null };

export const REVIEWED_STATUSES: RoundStatus[] = ['pending', 'simulated', 'published', 'discarded'];

export const reviewStateText: Record<string, string> = {
  APPROVED: 'aprovou',
  CHANGES_REQUESTED: 'pediu mudanças',
  COMMENTED: 'comentou',
  DISMISSED: 'revisão descartada',
};

export function when(iso: string | null) {
  if (!iso) return 'data desconhecida';
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function isFormalReview(review: GithubReview) {
  if (!review.commitId || !review.submittedAt) return false;
  if (review.state === 'APPROVED' || review.state === 'CHANGES_REQUESTED') return true;
  return review.state === 'COMMENTED' && review.hasBody;
}

const byTime = (a: string | null, b: string | null) => Date.parse(a ?? '') - Date.parse(b ?? '');

export function latestBaseline(reviews: readonly GithubReview[], rounds: readonly RoundFact[]): Baseline | null {
  const dismissed = new Set(reviews.filter((r) => r.state === 'DISMISSED').map((r) => r.id));
  const formal = reviews.filter(isFormalReview).sort((a, b) => byTime(a.submittedAt, b.submittedAt));
  const review = formal.at(-1);
  const round = rounds
    .filter((r) => r.status === 'published' && !(r.githubReviewId && dismissed.has(r.githubReviewId)))
    .sort((a, b) => byTime(a.publishedAt ?? a.finishedAt, b.publishedAt ?? b.finishedAt))
    .at(-1);
  const roundAt = round ? (round.publishedAt ?? round.finishedAt ?? round.startedAt) : null;
  if (review && (!round || byTime(review.submittedAt, roundAt) >= 0)) {
    const fromApp = rounds.find((r) => r.githubReviewId === review.id);
    const untracked = !fromApp && !!review.byApp;
    return {
      kind: 'github',
      sha: review.commitId!,
      at: review.submittedAt!,
      label: fromApp
        ? `a rodada #${fromApp.seq}, publicada em ${when(review.submittedAt)}`
        : untracked
          ? `a revisão do app publicada em ${when(review.submittedAt)}`
          : `sua revisão no GitHub de ${when(review.submittedAt)}`,
      roundId: fromApp?.id ?? null,
      state: review.state,
      untracked,
    };
  }
  if (round && roundAt) return { kind: 'app', sha: round.headSha, at: roundAt, label: `a rodada #${round.seq}, publicada em ${when(roundAt)}`, roundId: round.id, state: round.decision };
  return null;
}

const statusLabel: Partial<Record<RoundStatus, string>> = { published: 'publicada', pending: 'pendente', simulated: 'simulada', discarded: 'descartada' };

const FOLLOW_UP_STATES = new Set(['CHANGES_REQUESTED', 'COMMENTED', 'REQUEST_CHANGES', 'COMMENT']);

export function needsFollowUp(baseline: Baseline | null, since: Date) {
  return !!baseline && FOLLOW_UP_STATES.has(baseline.state ?? '') && Date.parse(baseline.at) >= since.getTime();
}

export function latestReference(reviews: readonly GithubReview[], rounds: readonly RoundFact[]): Reference | null {
  const baseline = latestBaseline(reviews, rounds);
  const analyzed = rounds
    .filter((r) => REVIEWED_STATUSES.includes(r.status))
    .sort((a, b) => byTime(a.finishedAt ?? a.startedAt, b.finishedAt ?? b.startedAt))
    .at(-1);
  const analyzedAt = analyzed ? (analyzed.finishedAt ?? analyzed.startedAt) : null;
  if (analyzed && analyzedAt && (!baseline || byTime(analyzedAt, baseline.at) > 0))
    return { sha: analyzed.headSha, at: analyzedAt, roundId: analyzed.id, label: `a rodada #${analyzed.seq} (${statusLabel[analyzed.status] ?? analyzed.status}) de ${when(analyzedAt)}` };
  return baseline ? { sha: baseline.sha, at: baseline.at, label: baseline.label, roundId: baseline.roundId } : null;
}

function result(code: EligibilityCode, eligible: boolean, message: string, now: Date, extra: Partial<EligibilityResult> = {}): EligibilityResult {
  return { code, eligible, message, checkedAt: now.toISOString(), baseline: null, reference: null, incremental: false, answers: null, retryAt: null, ...extra };
}

const roundText: Partial<Record<RoundStatus, (seq: number) => string>> = {
  published: (seq) => `O app já revisou este commit e publicou a rodada #${seq}.`,
  pending: (seq) => `A rodada #${seq} deste commit aguarda sua publicação em Pendentes de você.`,
  simulated: (seq) => `Este commit já foi analisado na rodada #${seq} (simulação).`,
  discarded: (seq) => `Você descartou a rodada #${seq} deste commit. Revisa de novo com um novo commit ou com “Revisar agora”.`,
};

function scopeOf(input: EligibilityInput, baseline: Baseline | null, reference: Reference | null) {
  const head = input.pull.headSha;
  const incremental = !!baseline && !baseline.untracked && baseline.sha !== head && input.incrementalEnabled;
  return { incremental, baseline: baseline && baseline.sha !== head ? baseline : null, reference };
}

function changeText(change: SnapshotChange) {
  const files = change.changed.length + change.added.length;
  return files === 1 ? '1 arquivo mudou' : `${files} arquivos mudaram`;
}

export function lastReviewedAt(headSha: string, rounds: readonly RoundFact[]) {
  return rounds.findLast((r) => r.headSha === headSha && REVIEWED_STATUSES.includes(r.status));
}

export function awaitingApproval(rounds: readonly RoundFact[]) {
  const last = rounds.findLast((r) => REVIEWED_STATUSES.includes(r.status));
  return last?.status === 'pending' ? last : null;
}

export function awaitsAnswers(headSha: string, rounds: readonly RoundFact[]) {
  const last = lastReviewedAt(headSha, rounds);
  return last?.status === 'published' || last?.status === 'pending' || (last?.status === 'discarded' && rounds.some((r) => r.headSha === headSha && r.status === 'published'));
}

function doneAtHead({ rounds, reviews, pull }: EligibilityInput): Pick<Eligibility, 'code' | 'message'> | null {
  const round = lastReviewedAt(pull.headSha, rounds);
  if (round) return { code: round.status === 'published' ? 'reviewed' : 'analyzed', message: roundText[round.status]!(round.seq) };
  const review = reviews.filter((r) => isFormalReview(r) && r.commitId === pull.headSha).at(-1);
  if (!review) return null;
  return { code: 'reviewed', message: `Você já revisou este commit no GitHub em ${when(review.submittedAt)} (${reviewStateText[review.state] ?? review.state.toLowerCase()}).` };
}

function unmatchedText(baseline: Baseline | null) {
  if (baseline?.state === 'APPROVED' || baseline?.state === 'APPROVE')
    return `Aprovada em ${when(baseline.at)}. Os commits novos só voltam para revisão se pedirem a sua revisão de novo.`;
  return 'Nenhum critério ligado em Descoberta de PRs encontra esta PR hoje.';
}

export function evaluateEligibility(input: EligibilityInput): EligibilityResult {
  const { now, pull, prefs, discovery } = input;
  const head = pull.headSha;
  if (!pull.open) return result('closed', false, 'A PR foi fechada ou mesclada no GitHub.', now);
  if (input.running) return result('running', false, 'Em revisão agora.', now);
  const baseline = latestBaseline(input.reviews, input.rounds);
  const reference = latestReference(input.reviews, input.rounds);
  if (input.manual) {
    const scope = scopeOf(input, baseline, reference);
    const detail = scope.incremental ? ` A revisão foca no que mudou desde ${scope.baseline!.label}.` : '';
    return result('eligible', true, `Pedido manual: revisa mesmo fora dos critérios automáticos.${detail}`, now, scope);
  }
  if (prefs.ignored) return result('ignored', false, 'Ignorada por você. Restaure a PR para voltar a revisá-la.', now);
  if (prefs.disabled) return result('disabled', false, 'Revisão automática desabilitada por você nesta PR. “Revisar agora” continua disponível.', now);
  const done = doneAtHead(input);
  const reviewed = lastReviewedAt(head, input.rounds);
  const answeredAt = awaitsAnswers(head, input.rounds) ? input.answeredAt : null;
  if (done && !answeredAt) return result(done.code, false, done.message, now);
  if (!input.repoEnabled) return result('out-of-scope', false, `O repositório ${pull.repo} está desligado em Repositórios.`, now);
  const pending = awaitingApproval(input.rounds);
  const requested = pending?.trigger === 'manual';
  const excluded = requested ? null : excludedBy(pull, discovery);
  if (excluded) return result(pull.draft && !discovery.drafts ? 'draft' : 'filtered', false, excluded, now);
  const own = pull.author.toLowerCase() === input.viewer.toLowerCase();
  if (!requested && !authorAllowed(pull.author, own, discovery)) return result('filtered', false, `O autor ${pull.author} não está entre os autores escolhidos em Descoberta de PRs.`, now);
  if (!input.sources.length) return result('not-matched', false, unmatchedText(baseline), now);
  if (!requested && own && !discovery.authored) return result('own', false, 'O critério “Abertas por você” está desligado em Descoberta de PRs.', now);
  if (prefs.skipSha && prefs.skipSha === head) return result('cancelled', false, 'Execução cancelada por você neste commit. Volta à fila com um novo commit ou com “Revisar agora”.', now);
  if (prefs.settledSha && prefs.settledSha === head && !answeredAt)
    return result('analyzed', false, 'Este commit já tinha sido analisado antes da limpeza do histórico. Revisa de novo com um novo commit ou com “Revisar agora”.', now);
  if (reference && reference.sha !== head && input.change && !hasRelevantChange(input.change)) {
    const reverted = input.change.removed.length ? ` Saíram da PR: ${input.change.removed.slice(0, 5).join(', ')}.` : '';
    return result('no-changes', false, `Há commits novos desde ${reference.label}, mas sem alteração efetiva no código (rebase, merge da base, commit vazio ou só reversões).${reverted}`, now, {
      reference,
    });
  }
  const failures = input.rounds.filter((r) => r.headSha === head && r.status === 'failed' && r.id > (reviewed?.id ?? 0)).sort((a, b) => byTime(a.finishedAt, b.finishedAt));
  if (failures.length >= MAX_FAILED_ATTEMPTS) return result('failed', false, `Falhou ${MAX_FAILED_ATTEMPTS} vezes neste commit. O app só tenta de novo com um commit novo ou quando você pedir.`, now);
  const scope = scopeOf(input, baseline, reference);
  const last = failures.at(-1);
  const retryAt = last ? new Date(Date.parse(last.finishedAt ?? last.startedAt) + RETRY_BASE_MS * 2 ** (failures.length - 1)) : null;
  if (retryAt && retryAt.getTime() > now.getTime())
    return result('eligible', true, `A última tentativa falhou; nova tentativa a partir de ${when(retryAt.toISOString())}.`, now, { ...scope, retryAt: retryAt.toISOString() });
  if (answeredAt) {
    const quietAt = new Date(Date.parse(answeredAt) + ANSWER_QUIET_MS);
    const waiting = quietAt.getTime() > now.getTime();
    const update = reviewed?.status === 'pending' && reviewed.scope !== 'replies';
    const action = update ? 'O app atualiza a rodada pendente' : 'O app avalia só a resposta, sem refazer a revisão';
    return result('eligible', true, `Há resposta a um apontamento. ${action}${waiting ? `, a partir de ${when(quietAt.toISOString())}` : ''}.`, now, {
      ...(update ? scope : { baseline }),
      reference,
      answers: update ? 'update' : 'only',
      retryAt: waiting ? quietAt.toISOString() : null,
    });
  }
  const focus = pending && pending.headSha !== head
    ? ' O app confere se a rodada pendente ainda vale e a atualiza.'
    : scope.incremental ? ` A revisão foca no que mudou desde ${scope.baseline!.label}.` : '';
  if (reference && reference.sha !== head)
    return result(
      'eligible',
      true,
      input.change ? `Commits novos desde ${reference.label}: ${changeText(input.change)}.${focus}` : `Commits novos desde ${reference.label}. A comparação acontece antes de revisar.${focus}`,
      now,
      scope,
    );
  return result('eligible', true, reference ? `Elegível para revisão.${focus}` : 'Ainda não revisada: entra na fila para a primeira revisão.', now, scope);
}
