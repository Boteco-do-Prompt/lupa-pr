import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { redact } from './agents.ts';
import type { RemoteThread } from './context.ts';
import { authorAllowed, excludedBy } from './discovery.ts';
import { GitHub, GitHubError, isFatal, type ReviewReceipt } from './github.ts';
import { answerHash, closesThread, replyBody, threadExchange } from './replies.ts';
import { applyDecisionMode, checkSummary, payloadWithoutInline, type ReviewPayload } from './review.ts';
import { effectiveSettings, nameMatcher, withinSchedule } from './settings.ts';
import { MAX_DELIVERY_RETRIES, type Delivery, type Store } from './store.ts';
import { errorText } from './text.ts';
import type { CheckRun, Decision, RoundDetail, Settings, ThreadReply } from './types.ts';

const REVIEW_STATE: Record<Decision, string> = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' };
const uncertain = 'Não foi possível confirmar o envio. Confira a PR no GitHub antes de tentar novamente.';
const MAX_CHECKS_WAIT_MS = 24 * 3_600_000;
const DELIVERY_RETRY_MS = 60_000;
const THREAD_READ_DELAY_MS = 1_000;
const THREAD_READS = 3;

class StaleThread extends Error {
  constructor() {
    super('A conversa mudou depois da análise. Revise a PR novamente antes de responder.');
  }
}

class NotYet extends Error {}

class Outdated extends NotYet {
  constructor() {
    super('A PR recebeu novos commits depois desta rodada. Rode a revisão de novo.');
  }
}

function isTransient(error: unknown): boolean {
  if (error instanceof GitHubError) return isFatal(error) || error.code === 'REMOTE';
  return error instanceof Error && error.cause !== undefined && isTransient(error.cause);
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const marker = (delivery: Delivery) => `<!-- lupa-pr:${delivery.token} -->`;
const rejected = (error: unknown) => error instanceof GitHubError && error.code !== 'REMOTE';
const actionable = (r: ThreadReply) => r.verdict !== 'waiting' && r.outcome !== 'sent';

type Attempt = {
  round: RoundDetail;
  login: string;
  delivery: Delivery;
  signal?: AbortSignal;
  generation: number;
  background: boolean;
};

type PublicationHost = {
  login: () => string | null;
  generation: (key: string) => number;
  clearing: () => boolean;
  changed: () => void;
  announce: (roundId: number) => void;
  updateChecks: (id: number, checks: CheckRun[]) => ReviewPayload;
};

export class Publication {
  private readonly active = new Map<string, Promise<void>>();
  private readonly writing = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly github: GitHub,
    private readonly host: PublicationHost,
  ) {}

  busy(key: string) {
    return this.active.has(key);
  }

  activeKeys() {
    return [...this.active.keys()];
  }

  inFlight(key: string) {
    return this.writing.has(key);
  }

  async idle() {
    while (this.active.size) await Promise.allSettled(this.active.values());
  }

  async recover(signal: AbortSignal) {
    for (const id of this.store.deliveriesDue()) {
      if (signal.aborted || this.host.clearing() || this.store.settings().githubDisconnected) return;
      const round = this.store.round(id);
      if (!round || this.busy(round.prKey)) continue;
      await this.publish(id, { signal, background: true }).catch(() => undefined);
      if (round.delivery?.phase === 'checking' && this.store.publication(id).delivery?.phase !== 'checking') this.host.announce(id);
    }
  }

  async publish(id: number, options: { signal?: AbortSignal; automatic?: boolean; generation?: number; background?: boolean } = {}) {
    const round = this.store.round(id);
    if (!round) throw new Error('Rodada não encontrada.');
    if (this.host.clearing()) throw new Error('Aguarde a limpeza de dados terminar.');
    if (this.busy(round.prKey)) throw new Error('Já existe uma publicação em andamento para esta PR.');
    const previous = this.store.publication(id);
    if (round.status !== 'pending' && round.status !== 'simulated' && !(previous.delivery && round.status === 'published'))
      throw new Error('Só é possível publicar uma rodada pendente ou simulada.');
    if (!previous.login) throw new Error('Esta rodada não tem a conta de origem registrada. Rode a revisão de novo.');
    if (this.store.settings().githubDisconnected) throw new Error('O GitHub está desconectado do app.');
    const scheduled = previous.delivery?.phase === 'checking' && !options.background;
    if (scheduled) this.store.setDelivery(id, null);
    const resumed = scheduled ? null : previous.delivery;
    const delivery: Delivery = resumed ?? {
      token: randomUUID(),
      phase: 'checking',
      automatic: !!options.automatic,
      fallback: false,
      retries: 0,
      retryAt: null,
    };
    if (!resumed && !this.store.reserve(id, delivery)) throw new Error('Existe outro envio deste commit aguardando confirmação.');
    const attempt: Attempt = {
      round,
      delivery,
      login: previous.login,
      generation: options.generation ?? this.host.generation(round.prKey),
      background: !!options.background,
      signal: options.signal,
    };
    const task = Promise.resolve()
      .then(() => this.deliver(attempt))
      .finally(() => {
        this.active.delete(round.prKey);
        this.host.changed();
      });
    this.active.set(round.prKey, task);
    return task;
  }

  private validate(attempt: Attempt) {
    const { round, login, delivery, signal } = attempt;
    if (signal?.aborted || this.host.clearing()) throw new Error('Publicação interrompida.');
    const settings = effectiveSettings(this.store.settings(), this.store.repoOverrides(round.repo));
    if (settings.githubDisconnected) throw new Error('O GitHub está desconectado do app.');
    const current = this.host.login();
    if (current && !same(current, login)) throw new Error('A conta do GitHub mudou desde a análise. Confira a conta e revise novamente.');
    if (attempt.generation !== this.host.generation(round.prKey))
      throw new Error('As permissões mudaram durante a revisão. Confira a rodada antes de publicar.');
    const facts = this.store.facts(round.prKey);
    if (!facts?.open || facts.ignored || (delivery.automatic && facts.skipSha === round.headSha))
      throw new Error('Publicação interrompida. A PR foi fechada, ignorada ou cancelada.');
    if (facts.headSha !== round.headSha) throw new Outdated();
    if (this.store.superseded(round.id)) throw new Error('Há uma rodada mais recente desta PR. Confira a última rodada antes de publicar.');
    if (delivery.automatic) {
      if (settings.publishMode !== 'auto') throw new Error('A publicação direta foi desativada. A rodada aguarda sua confirmação.');
      if (facts.disabled || !this.store.repoEnabled(round.repo, settings.repoScope))
        throw new Error('A automação desta PR ou do repositório foi desativada.');
      if (round.trigger === 'auto') {
        if (settings.paused || !facts.sources.length) throw new Error('A revisão automática não está autorizada agora.');
        if (!withinSchedule(settings.schedule, this.store.now()) || facts.provisional)
          throw new NotYet('A publicação aguarda o horário de revisão ou a confirmação da busca no GitHub.');
      }
    }
    if (this.store.publication(round.id).delivery?.token !== delivery.token) throw new Error('A rodada não está mais reservada para publicação.');
    return settings;
  }

  private async preflight(attempt: Attempt, review: boolean) {
    const { round, login, signal, delivery } = attempt;
    const settings = this.validate(attempt);
    const pull = await this.github.pull(round, signal);
    this.validate(attempt);
    if (!same(pull.repo, round.repo) || pull.number !== round.number || !same(pull.author, round.author))
      throw new Error('A identidade da PR mudou. Revise novamente.');
    if (!pull.open || pull.merged || pull.headSha !== round.headSha) {
      this.store.upsertPull(pull);
      if (!pull.open || pull.merged) throw new Error('A PR já foi fechada ou mesclada.');
      throw new Outdated();
    }
    const own = same(pull.author, login);
    if (
      delivery.automatic &&
      round.trigger === 'auto' &&
      (excludedBy(pull, settings.discovery) || !authorAllowed(pull.author, own, settings.discovery) || (own && !settings.discovery.authored))
    )
      throw new Error('A PR não atende mais aos critérios automáticos.');
    if (review && round.decision) {
      if (applyDecisionMode(round.decision, settings.decisionMode, own) !== round.decision)
        throw new Error('A decisão não é permitida pelas regras atuais. Confira a rodada.');
      if (round.decision === 'APPROVE') await this.checkApproval(attempt, settings);
    }
    this.validate(attempt);
  }

  private async confirmAccount(attempt: Attempt) {
    this.validate(attempt);
    const viewer = await this.github.viewer(attempt.signal);
    if (!same(viewer, attempt.login)) throw new Error('A conta do GitHub mudou desde a análise. Confira a conta e revise novamente.');
    this.validate(attempt);
  }

  private async checkApproval(attempt: Attempt, settings: Settings) {
    const { round, signal, delivery } = attempt;
    const coverage = this.store.coverage(round.id);
    if (delivery.automatic && (!coverage || coverage.invalid || coverage.partial.length || coverage.omitted.length))
      throw new Error('A análise ficou incompleta. Confira a rodada.');
    if (!settings.checks.enabled || settings.checks.onFailure === 'note') return;
    const ignored = nameMatcher(settings.checks.ignored);
    const fresh = await this.github.checks(round.repo, round.headSha, signal).catch((error) => {
      throw new Error('Não foi possível consultar os checks agora. A aprovação aguarda confirmação.', { cause: error });
    });
    this.validate(attempt);
    const latest = fresh.map((c) => ({ ...c, ignored: ignored(c.name) }));
    if (round.checks.some((c) => !ignored(c.name) && !latest.some((value) => value.name === c.name)))
      throw new NotYet('Não foi possível confirmar todos os checks desta rodada. Confira a PR antes de aprovar.');
    const summary = checkSummary(latest);
    if (JSON.stringify(latest) !== JSON.stringify(round.checks)) {
      const updated = this.host.updateChecks(round.id, latest);
      const changed = updated.body !== round.body;
      round.body = updated.body;
      round.checks = latest;
      this.store.addStep(round.id, 'Os checks mudaram desde a análise e foram atualizados nesta rodada.');
      if (!delivery.automatic && changed && !summary.pending.length && !summary.failing.length)
        throw new Error('Os checks mudaram e o texto foi atualizado. Confira a rodada e confirme a publicação novamente.');
    }
    if (summary.failing.length) throw new Error('Há checks que falharam. Confira a PR antes de aprovar.');
    if (summary.pending.length) throw new NotYet('Os checks ainda estão em andamento. A aprovação aguarda o resultado.');
  }

  private async write<T>(attempt: Attempt, send: () => Promise<T>) {
    this.validate(attempt);
    const key = attempt.round.prKey;
    this.writing.add(key);
    try {
      return await send();
    } finally {
      this.writing.delete(key);
    }
  }

  private async submit(attempt: Attempt): Promise<ReviewReceipt> {
    const { round, delivery } = attempt;
    await this.preflight(attempt, true);
    if (round.replies.some(actionable)) await this.checkThreads(attempt);
    await this.confirmAccount(attempt);
    const original = JSON.parse(this.store.payload(round.id)!) as ReviewPayload;
    if (original.event !== round.decision || original.body !== round.body) throw new Error('O texto salvo mudou. Confira a rodada novamente.');
    const payload = delivery.fallback ? payloadWithoutInline(original) : original;
    this.validate(attempt);
    delivery.phase = 'posting';
    this.store.setDelivery(round.id, delivery);
    const body = payload.body + '\n\n' + marker(delivery);
    try {
      return await this.write(attempt, () => this.github.submit(round, { ...payload, body, commit_id: round.headSha }));
    } catch (error) {
      if (rejected(error)) {
        delivery.phase = 'checking';
        this.store.setDelivery(round.id, delivery);
      }
      if (!(error instanceof GitHubError) || error.code !== 'UNPROCESSABLE' || !payload.comments.length) throw error;
      delivery.fallback = true;
      return this.submit(attempt);
    }
  }

  private acknowledge(attempt: Attempt, receipt: ReviewReceipt | null, previousUrl?: string | null) {
    const { round, delivery, login } = attempt;
    const original = JSON.parse(this.store.payload(round.id)!) as ReviewPayload;
    const payload = delivery.fallback ? payloadWithoutInline(original) : original;
    if (receipt && (receipt.commit_id !== round.headSha || !same(receipt.user.login, login) || receipt.state !== REVIEW_STATE[payload.event]))
      throw new Error('O recibo da revisão não corresponde à conta, à decisão ou ao commit analisado. Confira a PR no GitHub.');
    const automatic = delivery.automatic && !!this.store.publication(round.id).delivery?.automatic;
    const next: Delivery = { ...delivery, automatic, phase: 'replies', retries: 0, retryAt: null };
    const submittedAt = receipt?.submitted_at ?? this.store.iso();
    const hasReplies = round.replies.some(actionable);
    this.store.transaction(() => {
      if (receipt) {
        this.store.addGithubReview(round.prKey, {
          id: receipt.id,
          state: receipt.state,
          commitId: receipt.commit_id,
          submittedAt,
          hasBody: true,
          byApp: true,
        });
      }
      this.store.markPublished(round.id, receipt?.html_url ?? previousUrl ?? '', payload.body, JSON.stringify(payload), receipt?.id, submittedAt);
      this.store.setDelivery(round.id, hasReplies ? next : null);
      if (hasReplies && !automatic) this.store.setRoundStatus(round.id, 'pending');
    });
    attempt.delivery = next;
  }

  private async review(attempt: Attempt) {
    const { round, delivery, login } = attempt;
    if (delivery.phase === 'posting') {
      if (!same(login, await this.github.viewer(attempt.signal))) throw new Error('Conecte a conta da revisão para confirmar o envio.');
      const receipt = await this.github.findSubmission(round, login, round.headSha, marker(delivery), attempt.signal);
      if (!receipt) {
        delivery.checkedMissing = true;
        throw new Error(uncertain);
      }
      this.acknowledge(attempt, receipt);
      return;
    }
    const previous =
      round.scope === 'replies'
        ? this.store.roundFacts(round.prKey).findLast((r) => r.headSha === (round.baseSha ?? round.headSha) && r.id < round.id && r.status === 'published')
        : null;
    if (previous && previous.decision === round.decision) {
      await this.preflight(attempt, false);
      await this.checkThreads(attempt);
      await this.confirmAccount(attempt);
      this.acknowledge(attempt, null, this.store.round(previous.id)?.githubUrl);
      return;
    }
    this.acknowledge(attempt, await this.submit(attempt));
  }

  private async deliver(attempt: Attempt) {
    const { round } = attempt;
    try {
      if (attempt.delivery.phase !== 'replies') await this.review(attempt);
      if (round.replies.some(actionable) && this.store.superseded(round.id)) {
        this.store.addStep(round.id, 'A revisão foi confirmada. As respostas ficaram sem envio porque há uma rodada mais recente.');
      } else if (round.replies.some(actionable)) {
        if (attempt.background && !attempt.delivery.automatic) {
          this.store.addStep(round.id, 'Revisão confirmada. Use “Enviar o que falta” para mandar só as respostas pendentes.');
          return;
        }
        await this.sendReplies(attempt);
      }
      this.store.transaction(() => {
        this.store.setDelivery(round.id, null);
        this.store.setRoundStatus(round.id, 'published');
      });
      this.store.log('info', `Rodada publicada em ${round.prKey}`);
    } catch (error) {
      const { delivery } = attempt;
      let message = redact(errorText(error));
      if (delivery.phase === 'checking') {
        if (attempt.background && attempt.signal?.aborted) throw error;
        if (this.reschedule(attempt, error)) message += ' O app tenta de novo sozinho.';
      } else {
        const stored = this.store.publication(round.id).delivery;
        if (!stored?.automatic || attempt.generation !== this.host.generation(round.prKey)) delivery.automatic = false;
        delivery.retryAt = this.retryAt(delivery);
        if (attempt.background) delivery.retries++;
        if (delivery.phase === 'posting') {
          if (message !== uncertain) message = uncertain + ' ' + message;
        } else {
          message = 'Revisão confirmada. Há respostas ou resoluções pendentes. ' + message;
          if (delivery.retries >= MAX_DELIVERY_RETRIES || this.store.superseded(round.id)) delivery.automatic = false;
        }
        this.store.transaction(() => {
          if (delivery.phase === 'replies' && !delivery.automatic) this.store.setRoundStatus(round.id, 'pending');
          this.store.setDelivery(round.id, delivery);
        });
      }
      if (round.steps.at(-1)?.label !== message.slice(0, 300)) {
        this.store.addStep(round.id, message);
        this.store.log('warn', `${round.prKey}: ${message}`);
      }
      throw new Error(message, { cause: error });
    }
  }

  private retryAt(delivery: Delivery) {
    return new Date(this.store.now().getTime() + DELIVERY_RETRY_MS * 2 ** Math.min(delivery.retries, 6)).toISOString();
  }

  private reschedule(attempt: Attempt, error: unknown) {
    const { round, delivery } = attempt;
    const waiting = error instanceof NotYet;
    const authorized =
      delivery.automatic && !attempt.signal?.aborted && attempt.generation === this.host.generation(round.prKey) && !!this.store.publication(round.id).delivery?.automatic;
    const next: Delivery = { ...delivery, retryAt: this.retryAt(delivery), retries: delivery.retries + Number(attempt.background && !waiting) };
    const expired = waiting
      ? this.store.now().getTime() - Date.parse(round.finishedAt ?? round.startedAt) > MAX_CHECKS_WAIT_MS
      : next.retries >= MAX_DELIVERY_RETRIES;
    const again = authorized && !expired && (waiting || isTransient(error));
    this.store.setDelivery(round.id, again ? next : null);
    return again;
  }

  private lastMessage({ round, login }: Attempt, thread: RemoteThread) {
    return threadExchange(thread, round.author, login).exchange.at(-1);
  }

  private checkAnswer(attempt: Attempt, thread: RemoteThread | undefined, reply: ThreadReply) {
    const last = thread && this.lastMessage(attempt, thread);
    if (
      !thread ||
      thread.commentId !== reply.commentId ||
      !same(thread.comments[0]?.author ?? '', attempt.login) ||
      !last ||
      last.id !== reply.answerId ||
      !same(last.author, reply.author) ||
      answerHash(last.body) !== reply.answerHash
    )
      throw new StaleThread();
    if (thread.resolved !== reply.resolved) throw new StaleThread();
  }

  private async checkThreads(attempt: Attempt) {
    const { round } = attempt;
    const { threads } = await this.github.conversation(round, attempt.signal);
    for (const reply of round.replies.filter(actionable)) {
      this.checkAnswer(
        attempt,
        threads.find((t) => t.id === reply.threadId),
        reply,
      );
    }
  }

  private async freshThread(attempt: Attempt, reply: ThreadReply) {
    await this.preflight(attempt, false);
    const { threads } = await this.github.conversation(attempt.round, attempt.signal);
    await this.confirmAccount(attempt);
    const thread = threads.find((t) => t.id === reply.threadId);
    if (!thread || thread.commentId !== reply.commentId || !same(thread.comments[0]?.author ?? '', attempt.login)) throw new StaleThread();
    return thread;
  }

  private async threadAfterReply(attempt: Attempt, reply: ThreadReply) {
    for (let reads = 1; ; reads++) {
      const thread = await this.freshThread(attempt, reply);
      if (this.lastMessage(attempt, thread)?.id !== reply.answerId) return thread;
      if (reads === THREAD_READS) throw new Error('O GitHub ainda não mostra a resposta enviada. Falta marcar a conversa como resolvida.');
      await delay(THREAD_READ_DELAY_MS, undefined, { signal: attempt.signal });
    }
  }

  private async sendReply(attempt: Attempt, reply: ThreadReply) {
    const { round, login } = attempt;
    let thread = reply.remoteId ? await this.threadAfterReply(attempt, reply) : await this.freshThread(attempt, reply);
    const text = replyBody(reply);
    if (reply.sending) {
      const matches = thread.comments.filter((c) => c.id > reply.answerId && same(c.author, login) && c.body === text);
      if (matches.length !== 1) throw new Error(uncertain);
      reply.remoteId = matches[0]!.id;
      reply.sending = false;
    }
    if (!reply.remoteId) {
      this.checkAnswer(attempt, thread, reply);
      if (thread.resolved && closesThread(reply)) {
        reply.outcome = 'sent';
        return;
      }
      this.validate(attempt);
      reply.sending = true;
      this.store.recordReplies(round.id, round.replies);
      try {
        reply.remoteId = await this.write(attempt, () => this.github.reply(round, reply.commentId, text));
        reply.sending = false;
      } catch (error) {
        if (rejected(error)) reply.sending = false;
        throw error;
      }
      reply.outcome = closesThread(reply) ? 'unresolved' : 'sent';
      this.store.recordReplies(round.id, round.replies);
      if (closesThread(reply)) thread = await this.threadAfterReply(attempt, reply);
    }
    if (closesThread(reply) && !thread.resolved) {
      const last = this.lastMessage(attempt, thread);
      if (last?.id !== reply.remoteId || !same(last.author, login) || last.body !== text) throw new StaleThread();
      await this.write(attempt, () => this.github.resolveThread(thread.id));
    }
    reply.outcome = 'sent';
  }

  private async sendReplies(attempt: Attempt) {
    const { round } = attempt;
    const errors: string[] = [];
    for (const reply of round.replies.filter(actionable)) {
      try {
        await this.sendReply(attempt, reply);
      } catch (error) {
        if (error instanceof StaleThread) attempt.delivery.automatic = false;
        reply.outcome = reply.remoteId ? 'unresolved' : 'failed';
        errors.push(`${reply.path}: ${errorText(error)}`);
      }
      this.store.recordReplies(round.id, round.replies);
    }
    if (errors.length) throw new Error(errors.join(' ').slice(0, 1000));
  }
}
