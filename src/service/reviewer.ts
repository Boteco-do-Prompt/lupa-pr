import { confirmFirst, type AgentRegistry } from './agent-registry.ts';
import { redact, runRanked, type AgentExecutor } from './agents.ts';
import { codeSections, contextSummary, filesToRead, intentSections, type ContextSection, type RemoteBlob, type RemoteConversation, type ReviewContext } from './context.ts';
import { compareSnapshots, focusRanges, hasRelevantChange, pathMatcher, prepareDiff, restrictDiff, rightSideLines, snapshotFromDiff, type Snapshot } from './diff.ts';
import type { Baseline } from './eligibility.ts';
import { GitHub, GitHubError, isFatal, type PullRef } from './github.ts';
import { CancelledError, isCancelled } from './process.ts';
import type { PromptLibrary } from './prompt-library.ts';
import { buildAnswersPrompt, buildConfirmPrompt, buildPrompt, promptForProvider, type IncrementalScope } from './prompt.ts';
import { answeredThreads, closesThread, newAnswers, pendingFinding, repliesSummary, replyBody, settleReplies, worthListing, type AnsweredThread } from './replies.ts';
import {
  answersJsonSchema,
  applyChecks,
  applyConfirmations,
  applyDecisionMode,
  blockingFindings,
  buildPayload,
  checkSummary,
  confirmationJsonSchema,
  decide,
  parseAgentReview,
  parseAnswers,
  parseConfirmations,
  payloadWithoutInline,
  prepareFindings,
  reviewSchemaFor,
  type ReviewPayload,
} from './review.ts';
import type { SnapshotReader } from './snapshots.ts';
import { prKey, Store } from './store.ts';
import { count, errorText } from './text.ts';
import type { AgentAttempt, AgentSetting, CheckRun, Decision, PreparedFinding, PullRequest, ReplyOutcome, RepoOverrides, RoundDetail, RoundEdits, ServiceStatus, Settings, ThreadReply } from './types.ts';
import { neighborhood, neighborSections, worthSearching } from './usages.ts';

export const REVIEW_STATE: Record<Decision, string> = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' };

type RunPlan = { manual: boolean; full: boolean; baseline: Baseline | null; incremental: boolean; signal: AbortSignal };

type Run = { id: number; key: string; ref: PullRef; step: (label: string) => void; attempts: AgentAttempt[]; agent: string };

type Delivery = { url: string | null; id: number | null; payload: ReviewPayload };

type Outcome = {
  decision: Decision;
  summary: string;
  notes: string[];
  findings: PreparedFinding[];
  replies: ThreadReply[];
  checks: CheckRun[] | null | undefined;
  focuses: { slug: string; name: string }[];
  focusNames?: Record<string, string>;
  promptIds: number[];
  previous?: RoundDetail;
  scopeText?: string;
};

const STRICTNESS: Record<Decision, number> = { APPROVE: 0, COMMENT: 1, REQUEST_CHANGES: 2 };
const softer = (a: Decision, b: Decision) => (STRICTNESS[a] <= STRICTNESS[b] ? a : b);

type Scope = { baseline: Baseline; files: string[]; unchanged: string[]; ranges: Record<string, { start: number; end: number }[]> };

type ReviewHost = {
  login: () => string | null;
  setStatus: (patch: Partial<ServiceStatus>) => void;
  changed: () => void;
  evaluate: (key: string) => Promise<unknown>;
  finished: (roundId: number) => void;
};

type ReviewerDeps = {
  store: Store;
  github: GitHub;
  agents: AgentRegistry;
  prompts: PromptLibrary;
  snapshots: SnapshotReader;
  execute: AgentExecutor;
  now: () => Date;
  host: ReviewHost;
};

export class Reviewer {
  private readonly store: Store;
  private readonly github: GitHub;
  private readonly agents: AgentRegistry;
  private readonly prompts: PromptLibrary;
  private readonly snapshots: SnapshotReader;
  private readonly execute: AgentExecutor;
  private readonly now: () => Date;
  private readonly host: ReviewHost;

  constructor(deps: ReviewerDeps) {
    this.store = deps.store;
    this.github = deps.github;
    this.agents = deps.agents;
    this.prompts = deps.prompts;
    this.snapshots = deps.snapshots;
    this.execute = deps.execute;
    this.now = deps.now;
    this.host = deps.host;
  }

  editRound(id: number, edits: RoundEdits) {
    const round = this.store.round(id);
    if (!round) throw Error('Rodada não encontrada.');
    if (round.status !== 'pending' && round.status !== 'simulated') throw Error('Só é possível editar uma rodada pendente ou simulada.');
    this.store.applyEdits(id, edits);
    if (edits.replies?.length) this.alignFindings(id);
    this.rebuild(id);
    this.host.changed();
    return this.store.round(id);
  }

  private alignFindings(id: number) {
    const { replies, prKey: key } = this.store.round(id)!;
    const findings = this.store.findings(id);
    for (const reply of replies) {
      const own = findings.filter((f) => f.fingerprint === reply.fingerprint);
      if (closesThread(reply)) this.store.dropFindings(own.map((f) => f.id));
      else if (reply.verdict === 'insisted' && !own.length) this.store.addFindings(id, [pendingFinding(reply, this.store.publishedFinding(key, reply.fingerprint))]);
    }
  }

  private rebuild(id: number) {
    const round = this.store.round(id)!;
    const findings: PreparedFinding[] = this.store.findings(id);
    const payload = buildPayload({
      summary: round.summary,
      findings,
      decision: round.decision ?? 'COMMENT',
      notes: round.notes,
      footer: this.store.settings().footer,
      focusNames: Object.fromEntries(round.focuses.map((f) => [f.slug, f.name])),
      checks: round.checks,
      replies: round.replies.filter(worthListing),
    });
    this.store.setRoundContent(id, payload.body, JSON.stringify(payload));
    return payload;
  }

  discard(id: number) {
    const round = this.store.round(id);
    if (!round || (round.status !== 'pending' && round.status !== 'simulated')) throw Error('Só é possível descartar uma rodada pendente ou simulada.');
    this.store.setRoundStatus(id, 'discarded');
    this.store.addStep(id, 'Descartada por você');
    this.store.log('info', `Rodada descartada em ${round.prKey}`);
    void this.host.evaluate(round.prKey).catch(() => undefined);
    this.host.changed();
  }

  async publish(id: number) {
    const round = this.store.round(id);
    if (!round) throw Error('Rodada não encontrada.');
    if (round.status !== 'pending' && round.status !== 'simulated') throw Error('Só é possível publicar uma rodada pendente ou simulada.');
    if (this.store.settings().githubDisconnected) throw Error('O GitHub está desconectado do app.');
    const ref = { repo: round.repo, number: round.number };
    const pull = await this.github.pull(ref);
    if (pull.headSha !== round.headSha) throw Error('A PR recebeu novos commits depois desta rodada. Rode a revisão de novo.');
    const payload = this.rebuild(id);
    const previous = round.scope === 'replies' ? this.publishedBefore(round.prKey, round.headSha, id) : null;
    const sent = await this.deliver(ref, round.prKey, round.headSha, payload, previous);
    this.store.markPublished(id, sent.url ?? '', sent.payload.body, JSON.stringify(sent.payload), sent.id);
    await this.sendReplies(id, ref);
    this.store.log('info', `Rodada publicada em ${round.prKey}`);
    await this.host.evaluate(round.prKey);
    this.host.changed();
  }

  private async incrementalScope(pull: PullRequest, raw: string, after: Snapshot, plan: RunPlan, ignored: (path: string) => boolean): Promise<Scope | null> {
    if (!plan.incremental || plan.full || !plan.baseline || plan.baseline.sha === pull.headSha) return null;
    const facts = this.store.facts(prKey(pull.repo, pull.number));
    if (!facts) return null;
    const before = this.store.snapshot(facts.key, plan.baseline.sha) ?? (await this.snapshots.snapshotAt(facts, plan.baseline.sha));
    if (!before) return null;
    const change = compareSnapshots(before, after, ignored);
    if (!hasRelevantChange(change)) return null;
    const files = [...change.changed, ...change.added];
    return { baseline: plan.baseline, files, unchanged: change.unchanged, ranges: focusRanges(raw, before, files) };
  }

  private async sendReplies(roundId: number, ref: PullRef) {
    const replies = this.store.round(roundId)?.replies ?? [];
    if (!replies.some((r) => r.verdict !== 'waiting')) return;
    const sent: ThreadReply[] = [];
    for (const reply of replies) sent.push(reply.verdict === 'waiting' ? reply : { ...reply, outcome: await this.sendReply(ref, reply) });
    this.store.recordReplies(roundId, sent);
  }

  private async sendReply(ref: PullRef, reply: ThreadReply): Promise<ReplyOutcome> {
    const place = `${prKey(ref.repo, ref.number)}: ${reply.path}${reply.line ? ':' + reply.line : ''}`;
    const closes = closesThread(reply);
    if (closes && reply.resolved) return 'sent';
    try {
      await this.github.reply(ref, reply.commentId, replyBody(reply));
    } catch (error) {
      this.store.log('warn', `${place}: não foi possível responder à conversa (${errorText(error)}). A próxima rodada tenta de novo.`);
      return 'failed';
    }
    if (!closes) return 'sent';
    try {
      await this.github.resolveThread(reply.threadId);
      return 'sent';
    } catch (error) {
      this.store.log('warn', `${place}: a resposta foi enviada, mas a conversa não pôde ser marcada como resolvida (${errorText(error)}).`);
      return 'unresolved';
    }
  }

  private async reviewContext(
    pull: PullRequest,
    diff: string,
    posted: ReturnType<Store['postedFindings']>,
    notes: string[],
    signal: AbortSignal,
    ignored?: (path: string) => boolean,
  ): Promise<{ context: ReviewContext; answers: AnsweredThread[] }> {
    const key = prKey(pull.repo, pull.number);
    const optional = async <T>(what: string, read: Promise<T>, fallback: T) => {
      try {
        return await read;
      } catch (error) {
        if (isCancelled(error) || signal.aborted) throw error;
        this.store.log('warn', `${key}: não foi possível ler ${what} (${errorText(error)}). A revisão segue sem isso.`);
        notes.push(`Não foi possível ler ${what}: a revisão rodou sem esse contexto.`);
        return fallback;
      }
    };
    const nothing: RemoteConversation = { commits: [], issues: [], comments: [], threads: [] };
    const viewer = this.host.login() ?? (await optional('a conta conectada', this.github.viewer(), ''));
    const conversation = await optional('os commits, as issues e a conversa da PR', this.github.conversation({ repo: pull.repo, number: pull.number }, signal), nothing);
    const answers = answeredThreads(conversation, pull.author, viewer, posted);
    const { files, manifests } = filesToRead(diff, answers);
    const blobs = await optional('os arquivos alterados por inteiro', this.github.blobs(pull.repo, pull.headSha, [...files, ...manifests], signal), []);
    const neighbors = ignored ? await optional('os arquivos que usam o código alterado', this.neighbors(pull, diff, blobs, ignored, signal), []) : [];
    const context = { intent: intentSections(conversation, pull, new Set(answers.map((a) => a.threadId))), code: [...codeSections(blobs, diff, answers), ...neighbors] };
    return { context, answers };
  }

  private async neighbors(pull: PullRequest, diff: string, blobs: readonly RemoteBlob[], ignored: (path: string) => boolean, signal: AbortSignal): Promise<ContextSection[]> {
    const heads = new Map(blobs.map((b) => [b.path, b.text]));
    if (!worthSearching(diff, heads)) return [];
    const around = neighborhood(diff, heads, await this.github.tree(pull.repo, pull.headSha, signal), ignored);
    return neighborSections(around, await this.github.manyBlobs(pull.repo, pull.headSha, around.candidates, signal));
  }

  private carriedFindings(scope: Scope | null, findings: PreparedFinding[], dropped: ReadonlySet<string>): PreparedFinding[] {
    if (!scope?.baseline.roundId) return [];
    const unchanged = new Set(scope.unchanged);
    const have = new Set(findings.map((f) => f.fingerprint));
    return this.store
      .findings(scope.baseline.roundId)
      .filter((f) => unchanged.has(f.path) && !have.has(f.fingerprint) && !dropped.has(f.fingerprint))
      .map(({ id: _id, ...f }) => ({ ...f, inline: false, repeated: true }));
  }

  private async run(pull: PullRequest, plan: RunPlan, checks: CheckRun[] | null | undefined, work: (run: Run) => Promise<void>) {
    const key = prKey(pull.repo, pull.number);
    const id = this.store.startRound(key, pull.headSha, plan.manual ? 'manual' : 'auto');
    this.host.setStatus({ state: 'reviewing', message: `Revisando ${key}`, current: key, runningSince: this.now().toISOString(), step: 'Iniciando' });
    const step = (label: string) => {
      this.store.addStep(id, label);
      this.host.setStatus({ step: label });
    };
    const run: Run = { id, key, ref: { repo: pull.repo, number: pull.number }, step, attempts: [], agent: '' };
    try {
      await work(run);
    } catch (error) {
      run.attempts.push(...((error as { attempts?: AgentAttempt[] }).attempts ?? []));
      if (isCancelled(error) || plan.signal.aborted) {
        const reason = typeof plan.signal.reason === 'string' ? plan.signal.reason : 'Cancelada.';
        this.store.cancelRound(id, reason, run.attempts, run.agent);
        this.store.log('info', `${key}: ${reason}`);
      } else {
        const text = redact(errorText(error));
        this.store.addStep(id, 'Falhou');
        this.store.failRound(id, text, run.attempts, run.agent, checks ?? []);
        this.store.log('error', `${key}: ${text}`);
        if (isFatal(error)) throw error;
      }
    } finally {
      this.host.finished(id);
    }
  }

  private async conclude(run: Run, pull: PullRequest, settings: Settings, plan: RunPlan, outcome: Outcome) {
    const { id, key, ref, step, attempts, agent } = run;
    const { previous, focusNames, ...data } = outcome;
    step('Montando a revisão');
    const payload = buildPayload({
      summary: data.summary,
      findings: data.findings,
      decision: data.decision,
      notes: data.notes,
      footer: settings.footer,
      focusNames,
      checks: settings.checks.enabled ? data.checks : undefined,
      replies: data.replies.filter(worthListing),
    });
    const silent = !!previous && previous.decision === data.decision && data.replies.every((r) => r.verdict === 'waiting');
    let status: 'simulated' | 'pending' | 'published' = silent ? 'published' : settings.publishMode === 'review' ? 'pending' : 'simulated';
    let sent: Delivery = { url: previous?.githubUrl ?? null, id: null, payload };
    if (plan.signal.aborted) throw new CancelledError();
    if (settings.publishMode === 'auto' && !silent) {
      step('Publicando no GitHub');
      sent = await this.deliver(ref, key, pull.headSha, payload, previous);
      status = 'published';
    }
    this.store.finishRound(id, {
      ...data,
      status,
      body: sent.payload.body,
      payload: JSON.stringify(sent.payload),
      agent,
      attempts,
      githubUrl: sent.url ?? undefined,
      githubReviewId: sent.id ?? undefined,
      checks: data.checks ?? [],
    });
    if (status === 'published') await this.sendReplies(id, ref);
    step(silent ? 'Nada a enviar: o app espera a correção' : status === 'published' ? 'Publicada no GitHub' : status === 'pending' ? 'Aguardando sua publicação' : 'Simulação concluída: nada foi publicado');
    this.store.log('info', `${key}: ${data.decision} (${status}) com ${agent || 'nenhum agente'}${data.scopeText ? `, ${data.scopeText}` : ''}`);
  }

  private async deliver(ref: PullRef, key: string, headSha: string, payload: ReviewPayload, previous: RoundDetail | null | undefined): Promise<Delivery> {
    if (previous && previous.decision === payload.event) return { url: previous.githubUrl, id: null, payload };
    const sent = await this.submit(ref, payload);
    this.store.addGithubReview(key, { id: sent.id, state: REVIEW_STATE[sent.payload.event], commitId: headSha, submittedAt: this.now().toISOString(), hasBody: true });
    return sent;
  }

  private publishedBefore(key: string, headSha: string, roundId: number) {
    const fact = this.store.roundFacts(key).findLast((r) => r.headSha === headSha && r.status === 'published' && r.id < roundId);
    return fact ? this.store.round(fact.id) : null;
  }

  async newestAnswer(facts: { repo: string; number: number; author: string; key: string }) {
    const conversation = await this.github.conversation({ repo: facts.repo, number: facts.number });
    const viewer = this.host.login() ?? (await this.github.viewer());
    const answers = newAnswers(answeredThreads(conversation, facts.author, viewer, this.store.postedFindings(facts.key)), this.store.evaluatedAnswers(facts.key));
    return answers.map((a) => a.answeredAt).sort().at(-1) ?? null;
  }

  async evaluateAnswers(pull: PullRequest, settings: Settings, own: boolean, checks: CheckRun[] | null | undefined, plan: RunPlan) {
    await this.run(pull, plan, checks, async (run) => {
      const { id, key, ref, step } = run;
      const previous = this.publishedBefore(key, pull.headSha, id);
      if (!previous) throw Error('A revisão publicada deste commit não foi encontrada.');
      this.store.setRoundScope(id, 'replies', pull.headSha, []);
      step('Escopo: só as respostas aos apontamentos');
      const diff = prepareDiff(await this.snapshots.pullDiff(ref, pull.headSha, plan.signal), pathMatcher(settings.ignoredPaths));
      const repositoryInstructions = await this.github.instructions(pull.repo, pull.baseRef);
      const notes = [`O código não mudou desde a rodada #${previous.seq}: só as respostas foram avaliadas.`];
      const read = await this.reviewContext(pull, diff.text, this.store.postedFindings(key), notes, plan.signal);
      step(contextSummary(read.context));
      const answers = newAnswers(read.answers, this.store.evaluatedAnswers(key));
      if (!answers.length) throw Error('As respostas não puderam ser lidas ou já tinham sido avaliadas.');
      step(`Avaliando ${count(answers.length, 'resposta a um apontamento', 'respostas a apontamentos')}`);
      const ranked = await runRanked({
        order: settings.agents,
        agents: this.agents.agentInfos(),
        role: 'review',
        prompt: (candidate) =>
          promptForProvider(candidate.provider, read.context, (context) =>
            buildAnswersPrompt({ pull, diff: diff.text, truncated: diff.truncated, repositoryInstructions, globalInstructions: settings.instructions, context, answers }),
          ),
        schema: answersJsonSchema,
        execute: this.execute,
        parse: parseAnswers,
        onFailure: this.agents.onAgentFailure,
        now: this.now(),
        signal: plan.signal,
        onAttempt: (candidate) => step(`Analisando com ${candidate.name}`),
      });
      run.attempts.push(...ranked.attempts);
      run.agent = ranked.agent.name;
      const replies = settleReplies(answers, ranked.parsed as ReturnType<typeof parseAnswers>);
      const closed = new Set(replies.filter(closesThread).map((r) => r.fingerprint));
      const kept = this.store.findings(previous.id).filter((f) => !closed.has(f.fingerprint)).map(({ id: _id, ...f }): PreparedFinding => ({ ...f, inline: false, repeated: true }));
      const reopened = replies
        .filter((r) => r.verdict === 'insisted' && !kept.some((f) => f.fingerprint === r.fingerprint))
        .map((r) => pendingFinding(r, this.store.publishedFinding(key, r.fingerprint)));
      const findings = [...kept, ...reopened];
      let decision = previous.decision ?? 'COMMENT';
      if (closed.size) {
        const failing = settings.checks.enabled && checks ? checkSummary(checks).failing.length : 0;
        const decided = decide(findings, settings.blockOn, !diff.truncated && diff.files.length > 0);
        decision = softer(decision, applyDecisionMode(failing ? applyChecks(decided, failing, settings.checks.onFailure) : decided, settings.decisionMode, own));
        if (plan.baseline?.kind === 'github' && plan.baseline.roundId === null) decision = previous.decision ?? 'COMMENT';
      }
      await this.conclude(run, pull, settings, plan, { decision, summary: repliesSummary(replies), notes, findings, replies, checks, focuses: [], promptIds: [], previous, scopeText: 'só as respostas' });
    });
  }

  async review(pull: PullRequest, settings: Settings, own: boolean, overrides: RepoOverrides, checks: CheckRun[] | null | undefined, plan: RunPlan) {
    await this.run(pull, plan, checks, async (run) => {
      const { key, ref, step } = run;
      step('Lendo o diff da PR');
      const ignored = pathMatcher(settings.ignoredPaths);
      const raw = await this.snapshots.pullDiff(ref, pull.headSha, plan.signal);
      const headSnapshot = snapshotFromDiff(raw);
      this.store.saveSnapshot(key, pull.headSha, headSnapshot);
      const scope = await this.incrementalScope(pull, raw, headSnapshot, plan, ignored);
      const diff = prepareDiff(scope ? restrictDiff(raw, scope.files) : raw, ignored);
      this.store.setRoundScope(run.id, scope ? 'incremental' : 'full', scope?.baseline.sha ?? plan.baseline?.sha ?? null, diff.files);
      const notes: string[] = [];
      if (scope) {
        notes.push(`Revisão incremental: ${count(scope.files.length, 'arquivo mudou', 'arquivos mudaram')} desde ${scope.baseline.label}.`);
        step(`Escopo incremental: ${count(scope.files.length, 'arquivo mudou', 'arquivos mudaram')} desde ${scope.baseline.sha.slice(0, 7)}`);
      } else step(plan.full ? 'Escopo: revisão completa pedida por você' : 'Escopo: PR inteira');
      if (diff.truncated) notes.push('O diff é grande demais e foi analisado só em parte.');
      if (diff.skipped.length) notes.push(`Arquivos ignorados pela configuração: ${diff.skipped.slice(0, 10).join(', ')}${diff.skipped.length > 10 ? '…' : ''}.`);
      if (own) notes.push('PR própria: a revisão só comenta.');
      const posted = this.store.postedFindings(key);
      const focusPlan = this.prompts.composeFocuses(overrides);
      const promptIds: number[] = [];
      if (settings.checks.enabled && checks === null) notes.push('Não foi possível consultar os checks da PR.');
      let findings: PreparedFinding[] = [];
      let replies: ThreadReply[] = [];
      const removed = this.store.outcomes.removedIn(key);
      const dropped = new Set([...[...posted].filter(([, p]) => p.dismissed !== null).map(([print]) => print), ...removed.map((f) => f.fingerprint)]);
      let summary = 'A PR só altera arquivos ignorados pela configuração.';
      if (diff.files.length) {
        step('Lendo as instruções do repositório');
        const reviewPrompt = this.prompts.resolvePrompt('review', settings.reviewPrompt);
        this.store.setRoundPrompt(run.id, reviewPrompt);
        promptIds.push(reviewPrompt.id, ...focusPlan.promptIds);
        const incremental: IncrementalScope | undefined = scope
          ? { since: scope.baseline.label, files: scope.files.map((path) => ({ path, ranges: scope.ranges[path] ?? [] })), unchanged: scope.unchanged }
          : undefined;
        const repositoryInstructions = await this.github.instructions(pull.repo, pull.baseRef);
        step('Lendo o contexto da PR');
        const { context, answers } = await this.reviewContext(pull, diff.text, posted, notes, plan.signal, ignored);
        step(contextSummary(context));
        if (answers.length) step(`Avaliando ${count(answers.length, 'resposta a um apontamento', 'respostas a apontamentos')}`);
        const underTalk = new Set(answers.map((a) => a.fingerprint));
        const dismissed = [
          ...[...posted.values()].flatMap((p) => (p.dismissed === null ? [] : [{ path: p.path, title: p.title, reason: p.dismissed }])),
          ...removed.map((f) => ({ path: f.path, title: f.title, reason: 'retirado por quem revisa' })),
        ];
        const prompt = (candidate: AgentSetting) =>
          promptForProvider(candidate.provider, context, (fitted) =>
            buildPrompt(
              {
                pull,
                diff: diff.text,
                repositoryInstructions,
                globalInstructions: settings.instructions,
                previous: [...posted].filter(([print]) => !dropped.has(print) && !underTalk.has(print)).map(([, p]) => p),
                focuses: focusPlan.sections,
                allowNits: settings.allowNits,
                checks: settings.checks.enabled ? checks : undefined,
                incremental,
                truncated: diff.truncated,
                omitted: diff.skipped,
                context: fitted,
                answers,
                dismissed,
              },
              reviewPrompt.body,
            ),
          );
        const ranked = await runRanked({
          order: settings.agents,
          agents: this.agents.agentInfos(),
          role: 'review',
          prompt,
          schema: reviewSchemaFor(answers.length),
          execute: this.execute,
          parse: (value) => parseAgentReview(value, focusPlan.slugs),
          onFailure: this.agents.onAgentFailure,
          now: this.now(),
          signal: plan.signal,
          onAttempt: (candidate) => step(`Analisando com ${candidate.name}`),
        });
        run.attempts.push(...ranked.attempts);
        run.agent = ranked.agent.name;
        const review = ranked.parsed as ReturnType<typeof parseAgentReview>;
        summary = review.summary;
        replies = settleReplies(answers, review.replies);
        for (const reply of replies) if (closesThread(reply)) dropped.add(reply.fingerprint);
        findings = prepareFindings(review, {
          lines: rightSideLines(diff.text),
          files: diff.files,
          ignored,
          posted: new Set(posted.keys()),
          dropped: new Set([...dropped, ...underTalk]),
          settings: { ...settings, nits: settings.allowNits },
        }).map((f) => {
          const published = f.repeated ? this.store.publishedFinding(key, f.fingerprint) : null;
          return published ? { ...f, missing: published.missing } : f;
        });
        const decisive = new Set(blockingFindings(findings, settings.blockOn));
        const blocking = findings.flatMap((f, i) => (decisive.has(f) && !f.repeated ? [i] : []));
        if (settings.secondOpinion && blocking.length) {
          step('Pedindo segunda opinião');
          const confirmPrompt = this.prompts.resolvePrompt('confirm', settings.confirmPrompt);
          const toConfirm = blocking.map((i) => findings[i]!);
          try {
            const second = await runRanked({
              order: confirmFirst(settings.agents, settings.confirmAgent),
              agents: this.agents.agentInfos(),
              exclude: [ranked.agent.id],
              role: 'second-opinion',
              prompt: (candidate) =>
                promptForProvider(candidate.provider, context, (fitted) =>
                  buildConfirmPrompt({ pull, diff: diff.text, blocking: toConfirm, repositoryInstructions, context: fitted }, confirmPrompt.body),
                ),
              schema: confirmationJsonSchema,
              execute: this.execute,
              parse: parseConfirmations,
              onFailure: this.agents.onAgentFailure,
              now: this.now(),
              signal: plan.signal,
            });
            run.attempts.push(...second.attempts);
            promptIds.push(confirmPrompt.id);
            const applied = applyConfirmations(findings, blocking, second.parsed as ReturnType<typeof parseConfirmations>);
            findings = applied.findings;
            notes.push(
              applied.downgraded
                ? `Segunda opinião (${second.agent.name}) não confirmou ${count(applied.downgraded, 'apontamento bloqueante, que virou importante', 'apontamentos bloqueantes, que viraram importantes')}.`
                : `Segunda opinião (${second.agent.name}) confirmou os apontamentos bloqueantes.`,
            );
          } catch (error) {
            if (isCancelled(error) || plan.signal.aborted) throw error;
            run.attempts.push(...((error as { attempts?: AgentAttempt[] }).attempts ?? []));
            notes.push('Segunda opinião indisponível: os bloqueantes não foram confirmados por outro agente.');
          }
        }
        const kept = replies.filter((r) => !closesThread(r));
        findings = [...findings, ...kept.map((r) => pendingFinding(r, this.store.publishedFinding(key, r.fingerprint)))];
      } else notes.push('Nenhum arquivo analisável.');
      if (plan.signal.aborted) throw new CancelledError();
      const carried = this.carriedFindings(scope, findings, dropped);
      if (carried.length) {
        findings = [...findings, ...carried];
        notes.push(`${count(carried.length, 'apontamento da revisão anterior continua valendo: o arquivo dele não mudou', 'apontamentos da revisão anterior continuam valendo: os arquivos deles não mudaram')}.`);
      }
      let decision = decide(findings, settings.blockOn, !diff.truncated && diff.files.length > 0);
      if (settings.checks.enabled && checks) {
        const summaryOfChecks = checkSummary(checks);
        if (summaryOfChecks.failing.length) {
          decision = applyChecks(decision, summaryOfChecks.failing.length, settings.checks.onFailure);
          notes.push(`${count(summaryOfChecks.failing.length, 'check', 'checks')} falhando: ${summaryOfChecks.failing.map((c) => c.name).slice(0, 8).join(', ')}.`);
        }
        if (summaryOfChecks.pending.length) notes.push(`${count(summaryOfChecks.pending.length, 'check', 'checks')} ainda em andamento quando a revisão rodou.`);
      }
      decision = applyDecisionMode(decision, settings.decisionMode, own);
      if (scope && scope.baseline.kind === 'github' && scope.baseline.roundId === null && scope.baseline.state === 'CHANGES_REQUESTED' && decision === 'APPROVE') {
        decision = 'COMMENT';
        notes.push('Sua última revisão manual pediu mudanças: numa revisão incremental o app não aprova por cima dela.');
      }
      await this.conclude(run, pull, settings, plan, {
        decision,
        summary,
        notes,
        findings,
        replies,
        checks,
        focuses: focusPlan.focuses,
        focusNames: focusPlan.names,
        promptIds,
        scopeText: scope ? 'revisão incremental' : undefined,
      });
    });
  }

  private async submit(ref: PullRef, payload: ReviewPayload) {
    try {
      return { ...(await this.github.submit(ref, payload)), payload };
    } catch (error) {
      if (!(error instanceof GitHubError) || error.code !== 'UNPROCESSABLE' || !payload.comments.length) throw error;
      const fallback = payloadWithoutInline(payload);
      return { ...(await this.github.submit(ref, fallback)), payload: fallback };
    }
  }
}
