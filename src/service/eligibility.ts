import { hasRelevantChange, type SnapshotChange } from './diff.ts';
import { authorAllowed, excludedBy } from './discovery.ts';
import type { Decision, DiscoverySettings, DiscoverySource, Eligibility, EligibilityCode, GithubReview, RoundStatus } from './types.ts';

export const MAX_FAILED_ATTEMPTS = 3;
export const RETRY_BASE_MS = 5 * 60_000;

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
};

export type Baseline = { kind: 'github' | 'app'; sha: string; at: string; label: string; roundId: number | null; state: string | null };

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
};

export type EligibilityResult = Eligibility & { baseline: Baseline | null; reference: Reference | null; incremental: boolean; retryAt: string | null };

export type Reference = { sha: string; label: string; at: string };

const REVIEWED_STATUSES: RoundStatus[] = ['pending', 'simulated', 'published', 'discarded'];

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
    return {
      kind: 'github',
      sha: review.commitId!,
      at: review.submittedAt!,
      label: fromApp ? `a rodada #${fromApp.seq}, publicada em ${when(review.submittedAt)}` : `sua revisão no GitHub de ${when(review.submittedAt)}`,
      roundId: fromApp?.id ?? null,
      state: review.state,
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
    return { sha: analyzed.headSha, at: analyzedAt, label: `a rodada #${analyzed.seq} (${statusLabel[analyzed.status] ?? analyzed.status}) de ${when(analyzedAt)}` };
  return baseline ? { sha: baseline.sha, at: baseline.at, label: baseline.label } : null;
}

function result(code: EligibilityCode, eligible: boolean, message: string, now: Date, extra: Partial<EligibilityResult> = {}): EligibilityResult {
  return { code, eligible, message, checkedAt: now.toISOString(), baseline: null, reference: null, incremental: false, retryAt: null, ...extra };
}

const roundText: Partial<Record<RoundStatus, (seq: number) => string>> = {
  published: (seq) => `O app já revisou este commit e publicou a rodada #${seq}.`,
  pending: (seq) => `A rodada #${seq} deste commit aguarda sua publicação em Pendentes de você.`,
  simulated: (seq) => `Este commit já foi analisado na rodada #${seq} (simulação).`,
  discarded: (seq) => `Você descartou a rodada #${seq} deste commit. Revisa de novo com um novo commit ou com “Revisar agora”.`,
};

function scopeOf(input: EligibilityInput, baseline: Baseline | null, reference: Reference | null) {
  const head = input.pull.headSha;
  const incremental = !!baseline && baseline.sha !== head && input.incrementalEnabled;
  return { incremental, baseline: baseline && baseline.sha !== head ? baseline : null, reference };
}

function changeText(change: SnapshotChange) {
  const files = change.changed.length + change.added.length;
  return `${files} arquivo(s) com mudanças`;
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
  if (!input.repoEnabled) return result('out-of-scope', false, `O repositório ${pull.repo} está fora do escopo de revisão (Repositórios).`, now);
  const excluded = excludedBy(pull, discovery);
  if (excluded) return result(pull.draft && !discovery.drafts ? 'draft' : 'filtered', false, excluded, now);
  const own = pull.author.toLowerCase() === input.viewer.toLowerCase();
  if (!authorAllowed(pull.author, own, discovery)) return result('filtered', false, `O autor ${pull.author} não está na lista de autores de Descoberta de PRs.`, now);
  if (!input.sources.length) return result('not-matched', false, 'Não atende (mais) aos critérios de Descoberta de PRs.', now);
  if (own && !discovery.authored) return result('own', false, 'PR criada por você, e a autorrevisão está desligada em Descoberta de PRs.', now);
  if (prefs.skipSha && prefs.skipSha === head) return result('cancelled', false, 'Execução cancelada por você neste commit. Volta à fila com um novo commit ou com “Revisar agora”.', now);
  const atHead = input.rounds.find((r) => r.headSha === head && REVIEWED_STATUSES.includes(r.status));
  if (atHead) return result(atHead.status === 'published' ? 'reviewed' : 'analyzed', false, roundText[atHead.status]!(atHead.seq), now);
  if (prefs.settledSha && prefs.settledSha === head)
    return result('analyzed', false, 'Este commit já tinha sido analisado antes da limpeza do histórico. Revisa de novo com um novo commit ou com “Revisar agora”.', now);
  const reviewAtHead = input.reviews.filter((r) => isFormalReview(r) && r.commitId === head).at(-1);
  if (reviewAtHead)
    return result('reviewed', false, `Você já revisou este commit no GitHub em ${when(reviewAtHead.submittedAt)} (${reviewStateText[reviewAtHead.state] ?? reviewAtHead.state.toLowerCase()}).`, now);
  if (reference && reference.sha !== head && input.change && !hasRelevantChange(input.change)) {
    const reverted = input.change.removed.length ? ` Saíram da PR: ${input.change.removed.slice(0, 5).join(', ')}.` : '';
    return result('no-changes', false, `Há commits novos desde ${reference.label}, mas sem alteração efetiva no código (rebase, merge da base, commit vazio ou só reversões).${reverted}`, now, {
      reference,
    });
  }
  const failures = input.rounds.filter((r) => r.headSha === head && r.status === 'failed').sort((a, b) => byTime(a.finishedAt, b.finishedAt));
  if (failures.length >= MAX_FAILED_ATTEMPTS) return result('failed', false, `Falhou ${MAX_FAILED_ATTEMPTS} vezes neste commit. Use “Revisar agora” para tentar de novo.`, now);
  const scope = scopeOf(input, baseline, reference);
  const last = failures.at(-1);
  const retryAt = last ? new Date(Date.parse(last.finishedAt ?? last.startedAt) + RETRY_BASE_MS * 2 ** (failures.length - 1)) : null;
  if (retryAt && retryAt.getTime() > now.getTime())
    return result('eligible', true, `A última tentativa falhou; nova tentativa a partir de ${when(retryAt.toISOString())}.`, now, { ...scope, retryAt: retryAt.toISOString() });
  const focus = scope.incremental ? ` A revisão foca no que mudou desde ${scope.baseline!.label}.` : '';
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
