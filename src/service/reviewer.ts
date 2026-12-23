import { confirmFirst, type AgentRegistry } from './agent-registry.ts';
import { AgentsUnavailable, redact, runRanked, type AgentExecutor } from './agents.ts';
import { codeSections, contextSummary, filesToRead, intentSections, type ContextSection, type RemoteBlob, type RemoteConversation, type ReviewContext } from './context.ts';
import { compareSnapshots, focusRanges, hasRelevantChange, lineMover, pathMatcher, prepareDiff, restrictDiff, rightSideLines, snapshotFromDiff, splitDiff, type Coverage, type Snapshot } from './diff.ts';
import type { Baseline } from './eligibility.ts';
import { GitHub, isFatal, type PullRef } from './github.ts';
import { CancelledError, isCancelled } from './process.ts';
import { Publication } from './publication.ts';
import type { PromptLibrary } from './prompt-library.ts';
import { buildAnswersPrompt, buildConfirmPrompt, buildPrompt, fitReviewPrompt, type IncrementalScope } from './prompt.ts';
import { answeredThreads, closesThread, keepReplyEdits, newAnswers, pendingFinding, repliesSummary, settleReplies, worthListing, type AnsweredThread } from './replies.ts';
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
  fingerprint,
  limitFindings,
  parseAgentReview,
  parseAnswers,
  parseConfirmations,
  prepareFindings,
  reviewSchemaFor,
} from './review.ts';
import { effectiveSettings } from './settings.ts';
import type { SnapshotReader } from './snapshots.ts';
import { prKey, Store, WAITING_FOR_AGENT, type PullFacts, type Removal } from './store.ts';
import { count, errorText } from './text.ts';
import type { AgentAttempt, AgentSetting, CheckRun, Decision, PreparedFinding, PullRequest, RepoOverrides, RoundDetail, RoundEdits, ServiceStatus, Settings, ThreadReply } from './types.ts';
import { neighborhood, neighborSections, worthSearching } from './usages.ts';

type RunPlan = { login: string; generation: number; manual: boolean; full: boolean; baseline: Baseline | null; incremental: boolean; draft?: RoundDetail | null; signal: AbortSignal };

type Run = { id: number; key: string; ref: PullRef; step: (label: string) => void; attempts: AgentAttempt[]; agent: string };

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
  inherited?: { from: RoundDetail; removals: Removal[]; edited: boolean };
  scopeText?: string;
};

const modeText: Record<Settings['publishMode'], string> = { auto: 'Publicar direto', review: 'Esperar minha aprovação', simulate: 'Só simular' };
const decisionText: Record<Decision, string> = { APPROVE: 'aprovar', COMMENT: 'comentar', REQUEST_CHANGES: 'pedir mudanças' };
const STRICTNESS: Record<Decision, number> = { APPROVE: 0, COMMENT: 1, REQUEST_CHANGES: 2 };
const softer = (a: Decision, b: Decision) => (STRICTNESS[a] <= STRICTNESS[b] ? a : b);

const INCREMENTAL_NOTE = 'Revisão incremental';

const draftBaseline = (draft: RoundDetail): Baseline => ({
  kind: 'app',
  sha: draft.headSha,
  at: draft.finishedAt ?? draft.startedAt,
  label: `a rodada #${draft.seq}, ainda não publicada`,
  roundId: draft.id,
  state: draft.decision,
});

function keepEdits(finding: PreparedFinding, drafted: readonly PreparedFinding[]): PreparedFinding {
  const known = drafted.find((d) => d.fingerprint === finding.fingerprint || fingerprint(d.path, d.title) === finding.fingerprint);
  if (!known) return finding;
  if (!known.edited) return { ...finding, fingerprint: known.fingerprint };
  const { severity, title, body, missing } = known;
  return { ...finding, fingerprint: known.fingerprint, severity, title, body, missing, edited: true };
}

type Scope = {
  baseline: Baseline;
  changed: number;
  recovered: string[];
  files: string[];
  unchanged: string[];
  ranges: Record<string, { start: number; end: number }[]>;
};

type ReviewHost = {
  login: () => string | null;
  generation: (key: string) => number;
  clearing: () => boolean;
  setStatus: (patch: Partial<ServiceStatus>) => void;
  changed: () => void;
  evaluate: (key: string) => Promise<unknown>;
  finished: (roundId: number) => void;
  announce: (roundId: number) => void;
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
  readonly publication: Publication;

  constructor(deps: ReviewerDeps) {
    this.store = deps.store;
    this.github = deps.github;
    this.agents = deps.agents;
    this.prompts = deps.prompts;
    this.snapshots = deps.snapshots;
    this.execute = deps.execute;
    this.now = deps.now;
    this.host = deps.host;
    this.publication = new Publication(this.store, this.github, {
      ...this.host,
      updateChecks: (id, checks) => this.store.transaction(() => {
        this.store.setRoundChecks(id, checks);
        return this.rebuild(id);
      }),
    });
  }

  editRound(id: number, edits: RoundEdits) {
    const round = this.store.round(id);
    if (!round) throw Error('Rodada não encontrada.');
    if (round.status !== 'pending' && round.status !== 'simulated') throw Error('Só é possível editar uma rodada pendente ou simulada.');
    const { delivery } = this.store.publication(id);
    if (this.publication.busy(round.prKey) || (delivery && delivery.phase !== 'checking')) throw Error('Existe um envio desta rodada aguardando confirmação. Confira o GitHub.');
    this.store.transaction(() => {
      if (delivery) {
        this.store.setDelivery(id, null);
        this.store.addStep(id, 'A edição cancelou a publicação automática. Publique quando terminar.');
      }
      this.store.applyEdits(id, edits);
      if (edits.replies?.length) {
        this.alignFindings(id, new Set(edits.replies.map((r) => r.threadId)));
        if (round.scope === 'replies' && edits.summary === undefined && round.summary === repliesSummary(round.replies))
          this.store.applyEdits(id, { summary: repliesSummary(this.store.round(id)!.replies) });
      }
      if (edits.findings?.length || edits.replies?.length || edits.decision) this.reconsider(id);
      this.rebuild(id);
    });
    this.host.changed();
    return this.store.round(id);
  }

  private reconsider(id: number) {
    const round = this.store.round(id)!;
    const { login, manualDecision } = this.store.publication(id);
    const settings = effectiveSettings(this.store.settings(), this.store.repoOverrides(round.repo));
    const coverage = this.store.coverage(id);
    const complete = !!coverage && !coverage.invalid && !coverage.partial.length && !coverage.omitted.length && (round.scope === 'replies' || !!round.scopeFiles.length);
    const checks = checkSummary(round.checks);
    const own = login?.toLowerCase() === round.author.toLowerCase();
    const allowApproval = complete && (!settings.checks.enabled || settings.checks.onFailure === 'note' || !checks.pending.length);
    let decision = decide(this.store.findings(id), settings.blockOn, allowApproval);
    if (settings.checks.enabled) decision = applyChecks(decision, checks.failing.length, settings.checks.onFailure);
    decision = applyDecisionMode(decision, settings.decisionMode, own);
    if (decision === round.decision) return;
    if (manualDecision) {
      this.store.addStep(id, `Decisão manual mantida. Com os apontamentos atuais, a sugestão é ${decisionText[decision]}.`);
      return;
    }
    if (decision === 'APPROVE') decision = 'COMMENT';
    if (decision !== round.decision) {
      this.store.suggestDecision(id, decision);
      this.store.addStep(id, `Sugestão atualizada após a edição para ${decisionText[decision]}.`);
    }
  }

  private alignFindings(id: number, changed: ReadonlySet<string>) {
    const { replies, prKey: key } = this.store.round(id)!;
    const findings = this.store.findings(id);
    for (const reply of replies) {
      if (!changed.has(reply.threadId)) continue;
      const own = findings.filter((f) => f.fingerprint === reply.fingerprint);
      if (closesThread(reply)) this.store.dropFindings(own.map((f) => f.id));
      else if (!own.length) this.store.addFindings(id, [pendingFinding(reply, this.store.publishedFinding(key, reply.fingerprint))]);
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
    if (this.publication.busy(round.prKey)) throw Error('Aguarde o envio terminar antes de descartar.');
    const delivery = this.store.publication(id).delivery;
    if (delivery?.phase === 'posting' && !delivery.checkedMissing)
      throw Error('Envio sem confirmação. Use Publicar para consultar o recibo sem repetir o envio e confira a PR no GitHub.');
    this.store.transaction(() => {
      this.store.setDelivery(id, null);
      this.store.setRoundStatus(id, delivery?.phase === 'replies' ? 'published' : 'discarded');
      if (round.scope === 'replies') this.store.setAnswered(round.prKey, null, null);
      const label = delivery?.phase === 'replies' ? 'Ações restantes descartadas. A revisão confirmada foi mantida.'
        : delivery?.phase === 'posting' ? 'Descartada localmente sem confirmação de envio. Confira a PR no GitHub.'
        : 'Descartada por você';
      this.store.addStep(id, label);
    });
    this.store.log('info', `Rodada descartada em ${round.prKey}`);
    void this.host.evaluate(round.prKey).catch(() => undefined);
    this.host.changed();
  }

  async publish(id: number) {
    const round = this.store.round(id);
    if (!round) throw Error('Rodada não encontrada.');
    await this.publication.publish(id);
    await this.host.evaluate(round.prKey).catch((error) => this.store.log('warn', `Falha ao atualizar ${round.prKey} depois do envio. ${redact(errorText(error))}`));
    this.host.changed();
  }

  async carry(id: number, facts: PullFacts, removed: readonly string[], signal?: AbortSignal): Promise<{ adjusted: boolean } | null> {
    const from = this.store.round(id)!.headSha;
    const placed = await this.relocate(facts, from, this.store.findings(id), signal);
    const carried = this.store.transaction(() => {
      const round = this.store.round(id);
      if (signal?.aborted || this.publication.busy(facts.key) || this.store.facts(facts.key)?.headSha !== facts.headSha) return null;
      if (round?.headSha !== from || (round.status !== 'pending' && round.status !== 'simulated') || (round.delivery && round.delivery.phase !== 'checking')) return null;
      const lost = placed.filter((f) => removed.includes(f.path));
      this.store.moveRound(id, facts.headSha, placed);
      this.store.addStep(id, `Commits novos sem mudança no código analisado. A rodada passou para o commit ${facts.headSha.slice(0, 7)}.`);
      if (lost.length) {
        this.store.dropFindings(lost.map((f) => f.id));
        this.store.addStep(id, `${count(lost.length, 'apontamento saiu', 'apontamentos saíram')} da rodada: o arquivo não faz mais parte da PR.`);
        this.reconsider(id);
      }
      this.rebuild(id);
      return { adjusted: lost.length > 0 };
    });
    if (carried) {
      this.store.log('info', `${facts.key}: a rodada pendente passou para o commit ${facts.headSha.slice(0, 7)}, sem mudança no código.`);
      this.host.changed();
    }
    return carried;
  }

  private async relocate<T extends PreparedFinding>(facts: PullFacts, from: string, findings: readonly T[], signal?: AbortSignal): Promise<T[]> {
    if (!findings.some((f) => f.line !== null)) return [...findings];
    const before = await this.snapshots.patchesAt(facts, from, signal);
    const raw = await this.snapshots.pullDiff(facts, facts.headSha, signal);
    const after = new Map(splitDiff(raw).map((s) => [s.path, s.text]));
    const positions = rightSideLines(raw);
    return findings.map((f) => {
      const line = f.line === null ? null : lineMover(before.get(f.path) ?? '', after.get(f.path) ?? '')(f.line);
      return { ...f, line, inline: f.inline && line !== null && positions.has(`${f.path}:${line}`) };
    });
  }

  private async incrementalScope(pull: PullRequest, raw: string, after: Snapshot, plan: RunPlan, ignored: (path: string) => boolean): Promise<Scope | null> {
    if (!plan.incremental || plan.full || !plan.baseline || plan.baseline.sha === pull.headSha) return null;
    const facts = this.store.facts(prKey(pull.repo, pull.number));
    if (!facts) return null;
    const before = this.store.snapshot(facts.key, plan.baseline.sha) ?? (await this.snapshots.snapshotAt(facts, plan.baseline.sha, plan.signal));
    if (!before) return null;
    const change = compareSnapshots(before, after, ignored);
    if (!hasRelevantChange(change)) return null;
    const previous = plan.baseline.roundId ? this.store.coverage(plan.baseline.roundId) : null;
    if (plan.baseline.roundId && (!previous || previous.invalid)) return null;
    const missing = new Set([...(previous?.omitted ?? []), ...(previous?.partial ?? [])]);
    const retry = change.unchanged.filter((name) => missing.has(name));
    const files = [...change.changed, ...change.added, ...retry];
    const unchanged = change.unchanged.filter((name) => !missing.has(name));
    return {
      baseline: plan.baseline,
      changed: change.changed.length + change.added.length,
      recovered: files.filter((name) => missing.has(name)),
      files,
      unchanged,
      ranges: focusRanges(raw, before, files),
    };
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

  private carriedFindings(scope: Scope | null, findings: PreparedFinding[], dropped: ReadonlySet<string>, incomplete: string[], drafted: boolean): PreparedFinding[] {
    if (!scope?.baseline.roundId) return [];
    const retained = new Set([...scope.unchanged, ...incomplete]);
    const have = new Set(findings.map((f) => f.fingerprint));
    return this.store
      .findings(scope.baseline.roundId)
      .filter((f) => retained.has(f.path) && !have.has(f.fingerprint) && !dropped.has(f.fingerprint))
      .map(({ id: _id, ...f }) => (drafted ? f : { ...f, inline: false, repeated: true, edited: false }));
  }

  private async run(pull: PullRequest, plan: RunPlan, checks: CheckRun[] | null | undefined, work: (run: Run) => Promise<void>) {
    const key = prKey(pull.repo, pull.number);
    const id = this.store.startRound(key, pull.headSha, plan.manual ? 'manual' : 'auto', plan.login);
    this.host.setStatus({ state: 'reviewing', message: `Revisando ${key}`, current: key, runningSince: this.now().toISOString(), step: 'Iniciando' });
    const step = (label: string) => {
      this.store.addStep(id, label);
      this.host.setStatus({ step: label });
    };
    const run: Run = { id, key, ref: { repo: pull.repo, number: pull.number }, step, attempts: [], agent: '' };
    try {
      const global = this.store.settings();
      const overrides = this.store.repoOverrides(pull.repo);
      const settings = effectiveSettings(global, overrides);
      const source = overrides.publishMode && global.publishMode !== 'simulate' ? 'repositório' : 'geral';
      step(`Conta @${plan.login} · ${modeText[settings.publishMode]} (${source})`);
      await work(run);
    } catch (error) {
      run.attempts.push(...((error as { attempts?: AgentAttempt[] }).attempts ?? []));
      if (isCancelled(error) || plan.signal.aborted) {
        const reason = typeof plan.signal.reason === 'string' ? plan.signal.reason : error instanceof CancelledError ? error.message : 'Cancelada.';
        this.store.cancelRound(id, reason, run.attempts, run.agent);
        this.store.log('info', `${key}: ${reason}`);
      } else if (error instanceof AgentsUnavailable) {
        this.store.cancelRound(id, WAITING_FOR_AGENT, run.attempts, run.agent);
        throw error;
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

  private async conclude(run: Run, settings: Settings, plan: RunPlan, outcome: Outcome) {
    const { id, key, step, attempts, agent } = run;
    const { previous, inherited, focusNames, ...data } = outcome;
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
    const status = silent ? 'published' : settings.publishMode === 'simulate' ? 'simulated' : 'pending';
    if (plan.signal.aborted) throw new CancelledError();
    this.store.finishRound(id, {
      ...data,
      status,
      body: payload.body,
      payload: JSON.stringify(payload),
      agent,
      attempts,
      githubUrl: silent ? previous?.githubUrl ?? undefined : undefined,
      checks: data.checks ?? [],
    });
    if (inherited) {
      this.store.inheritEdits(id, inherited.removals, inherited.edited);
      if (inherited.from.edited) step(`A rodada #${inherited.from.seq} tinha edições suas. Os apontamentos editados ou removidos foram respeitados. Confira a decisão e o resumo.`);
    }
    const entry = this.store.queueEntry(key);
    if (entry && !this.store.roundFacts(key).some((r) => r.id < id && r.decision)) {
      const seconds = Math.max(0, Math.round((this.now().getTime() - Date.parse(entry.enqueuedAt)) / 1000));
      step(`Primeira análise concluída em ${count(seconds, 'segundo', 'segundos')} desde a entrada na fila`);
    }
    if (settings.publishMode === 'auto' && !silent) {
      step('Publicando no GitHub');
      try {
        await this.publication.publish(id, { automatic: true, signal: plan.signal, generation: plan.generation });
      } catch (error) {
        const round = this.store.round(id);
        if (plan.signal.aborted && round?.status === 'pending' && !round.delivery) {
          this.store.setRoundStatus(id, 'cancelled');
          if (round.scope === 'replies') this.store.setAnswered(key, null, null);
        }
        if (round?.steps.at(-1)?.label === 'Publicando no GitHub') {
          const reason = redact(errorText(error));
          this.store.addStep(id, reason);
          this.store.log('warn', `${key}: ${reason}`);
        }
      }
      return;
    }
    step(silent ? 'Nada a enviar: o app espera a correção' : status === 'pending' ? 'Aguardando sua publicação' : 'Simulação concluída: nada foi publicado');
    this.store.log('info', `${key}: ${data.decision} (${status}) com ${agent || 'nenhum agente'}${data.scopeText ? `, ${data.scopeText}` : ''}`);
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
      const draft = this.store.draft(key);
      const waiting = draft?.status === 'pending' && draft.scope === 'replies' && draft.headSha === pull.headSha ? draft : null;
      const previous = this.publishedBefore(key, waiting?.baseSha ?? pull.headSha, id);
      if (!previous) throw Error('A revisão publicada deste commit não foi encontrada.');
      const priorCoverage = this.store.coverage(previous.id);
      this.store.setRoundScope(id, 'replies', previous.headSha, [], priorCoverage);
      step('Escopo: só as respostas aos apontamentos');
      const original = prepareDiff(await this.snapshots.pullDiff(ref, pull.headSha, plan.signal), pathMatcher(settings.ignoredPaths));
      let diff = original;
      const repositoryInstructions = await this.github.instructions(pull.repo, pull.baseRef, plan.signal);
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
        prompt: (candidate) => {
          const fitted = fitReviewPrompt(candidate.provider, read.context, original, (part, context) =>
            buildAnswersPrompt({ pull, diff: part.text, truncated: part.truncated, repositoryInstructions, globalInstructions: settings.instructions, context, answers }),
          );
          diff = fitted.diff;
          return fitted.prompt;
        },
        schema: answersJsonSchema,
        execute: this.execute,
        parse: parseAnswers,
        onFailure: this.agents.onAgentFailure,
        onSuccess: this.agents.onAgentSuccess,
        now: this.now(),
        signal: plan.signal,
        onAttempt: (candidate) => step(`Analisando com ${candidate.name}`),
      });
      run.attempts.push(...ranked.attempts);
      run.agent = ranked.agent.name;
      const settled = settleReplies(answers, ranked.parsed as ReturnType<typeof parseAnswers>);
      const fresh = new Set(settled.map((r) => r.threadId));
      const replies = [...(waiting ? this.store.round(waiting.id)!.replies : []).filter((r) => !fresh.has(r.threadId)), ...settled];
      const closed = new Set(replies.filter(closesThread).map((r) => r.fingerprint));
      const removals = waiting ? this.store.removals(waiting.id) : [];
      const gone = new Set(removals.map((f) => f.fingerprint));
      const current = this.store.findings(waiting?.id ?? previous.id);
      const contested = new Set(settled.map((r) => r.fingerprint));
      const back = waiting ? this.store.findings(previous.id).filter((f) => contested.has(f.fingerprint) && !gone.has(f.fingerprint) && !current.some((c) => c.fingerprint === f.fingerprint)) : [];
      const kept = [...current, ...back].filter((f) => !closed.has(f.fingerprint)).map(({ id: _id, ...f }): PreparedFinding => ({ ...f, inline: false, repeated: true, edited: false }));
      const reopened = replies
        .filter((r) => r.verdict === 'insisted' && !gone.has(r.fingerprint) && !kept.some((f) => f.fingerprint === r.fingerprint))
        .map((r) => pendingFinding(r, this.store.publishedFinding(key, r.fingerprint)));
      const findings = [...kept, ...reopened];
      let decision = previous.decision ?? 'COMMENT';
      if (closed.size) {
        const failing = settings.checks.enabled && checks ? checkSummary(checks).failing.length : 0;
        const incomplete = !priorCoverage || priorCoverage.invalid || priorCoverage.partial.length || priorCoverage.omitted.length;
        const decided = decide(findings, settings.blockOn, !incomplete && !diff.truncated && diff.files.length > 0);
        decision = softer(decision, applyDecisionMode(failing ? applyChecks(decided, failing, settings.checks.onFailure) : decided, settings.decisionMode, own));
        if (plan.baseline?.kind === 'github' && plan.baseline.roundId === null) decision = previous.decision ?? 'COMMENT';
      }
      await this.conclude(run, settings, plan, { decision, summary: repliesSummary(replies), notes, findings, replies, checks, focuses: [], promptIds: [], previous, inherited: waiting ? { from: this.store.round(waiting.id)!, removals, edited: this.store.round(waiting.id)!.edited } : undefined, scopeText: 'só as respostas' });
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
      const draft = plan.draft ?? null;
      const outdated = draft && draft.scope !== 'replies' && draft.headSha !== pull.headSha ? draft : null;
      const scope = await this.incrementalScope(pull, raw, headSnapshot, outdated ? { ...plan, baseline: draftBaseline(outdated), incremental: settings.incremental } : plan, ignored);
      const updated = scope ? outdated : null;
      const drafted = () => (draft ? this.store.findings(draft.id).filter((f) => !f.repeated) : []);
      const removals = () => (draft ? this.store.removals(draft.id) : []);
      const recordScope = (files: string[], coverage?: Coverage) =>
        this.store.setRoundScope(run.id, scope ? 'incremental' : 'full', scope?.baseline.sha ?? plan.baseline?.sha ?? null, files, coverage);
      recordScope([]);
      const original = prepareDiff(scope ? restrictDiff(raw, scope.files) : raw, ignored);
      let diff = original;
      const notes: string[] = [];
      if (scope && updated) {
        const since = updated.notes.find((n) => n.startsWith(INCREMENTAL_NOTE));
        if (since) notes.push(since.replace(/: .*? desde /, ' desde '));
        step(`Atualizando a rodada #${updated.seq}: ${count(scope.changed, 'arquivo mudou', 'arquivos mudaram')} desde ${updated.headSha.slice(0, 7)}`);
      } else if (scope) {
        notes.push(`${INCREMENTAL_NOTE}: ${count(scope.changed, 'arquivo mudou', 'arquivos mudaram')} desde ${scope.baseline.label}.`);
        if (scope.recovered.length) notes.push(`Retomando ${count(scope.recovered.length, 'arquivo com análise incompleta', 'arquivos com análise incompleta')} da rodada anterior.`);
        step(`Escopo incremental: ${count(scope.changed, 'arquivo mudou', 'arquivos mudaram')} desde ${scope.baseline.sha.slice(0, 7)}`);
      } else step(plan.full ? 'Escopo: revisão completa pedida por você' : 'Escopo: PR inteira');
      if (diff.skipped.length) notes.push(`Arquivos ignorados pela configuração: ${diff.skipped.slice(0, 10).join(', ')}${diff.skipped.length > 10 ? '…' : ''}.`);
      if (own) notes.push('PR própria: a revisão só comenta.');
      const posted = this.store.postedFindings(key);
      const focusPlan = this.prompts.composeFocuses(overrides);
      const promptIds: number[] = [];
      if (settings.checks.enabled && checks === null) notes.push('Não foi possível consultar os checks da PR.');
      let findings: PreparedFinding[] = [];
      let replies: ThreadReply[] = [];
      const removed = [...this.store.outcomes.removedIn(key), ...removals()];
      const dropped = new Set([...[...posted].filter(([, p]) => p.dismissed !== null).map(([print]) => print), ...removed.map((f) => f.fingerprint)]);
      let summary = 'A PR só altera arquivos ignorados pela configuração.';
      if (diff.files.length) {
        step('Lendo as instruções do repositório');
        const reviewPrompt = this.prompts.resolvePrompt('review', settings.reviewPrompt);
        this.store.setRoundPrompt(run.id, reviewPrompt);
        promptIds.push(reviewPrompt.id, ...focusPlan.promptIds);
        const incremental: IncrementalScope | undefined = scope
          ? {
              since: scope.baseline.label,
              files: scope.files.map((path) => ({ path, ranges: scope.ranges[path] ?? [] })),
              recovered: scope.recovered,
              unchanged: scope.unchanged,
              pendingSummary: updated?.summary,
            }
          : undefined;
        const repositoryInstructions = await this.github.instructions(pull.repo, pull.baseRef, plan.signal);
        step('Lendo o contexto da PR');
        const { context, answers } = await this.reviewContext(pull, diff.text, posted, notes, plan.signal, ignored);
        step(contextSummary(context));
        if (answers.length) step(`Avaliando ${count(answers.length, 'resposta a um apontamento', 'respostas a apontamentos')}`);
        const underTalk = new Set(answers.map((a) => a.fingerprint));
        const dismissed = [
          ...[...posted.values()].flatMap((p) => (p.dismissed === null ? [] : [{ path: p.path, title: p.title, reason: p.dismissed }])),
          ...removed.map((f) => ({ path: f.path, title: f.title, reason: 'retirado por quem revisa' })),
        ];
        const previous = [
          ...[...posted].map(([print, p]) => ({ ...p, print })),
          ...drafted().filter((f) => !posted.has(f.fingerprint)).map(({ path, title, severity, fingerprint: print }) => ({ path, title, severity, print })),
        ].filter(({ print }) => !dropped.has(print) && !underTalk.has(print));
        const prompt = (candidate: AgentSetting) => {
          const request = fitReviewPrompt(candidate.provider, context, original, (part, fitted) =>
            buildPrompt(
              {
                pull,
                diff: part.text,
                repositoryInstructions,
                globalInstructions: settings.instructions,
                previous,
                focuses: focusPlan.sections,
                allowNits: settings.allowNits,
                checks: settings.checks.enabled ? checks : undefined,
                incremental,
                truncated: part.truncated,
                omitted: part.skipped,
                context: fitted,
                answers,
                dismissed,
              },
              reviewPrompt.body,
            ),
          );
          diff = request.diff;
          return request.prompt;
        };
        const ranked = await runRanked({
          order: settings.agents,
          agents: this.agents.agentInfos(),
          role: 'review',
          prompt,
          schema: reviewSchemaFor(answers.length),
          execute: this.execute,
          parse: (value) => parseAgentReview(value, focusPlan.slugs),
          onFailure: this.agents.onAgentFailure,
          onSuccess: this.agents.onAgentSuccess,
          now: this.now(),
          signal: plan.signal,
          onAttempt: (candidate) => step(`Analisando com ${candidate.name}`),
        });
        run.attempts.push(...ranked.attempts);
        run.agent = ranked.agent.name;
        const review = ranked.parsed as ReturnType<typeof parseAgentReview>;
        summary = review.summary;
        diff.coverage.invalid = review.invalid;
        if (review.invalid) notes.push(`O agente devolveu ${count(review.invalid, 'apontamento inválido', 'apontamentos inválidos')}. A análise ficou incompleta.`);
        replies = keepReplyEdits(settleReplies(answers, review.replies), draft ? this.store.round(draft.id)!.replies : []);
        for (const reply of replies) if (closesThread(reply)) dropped.add(reply.fingerprint);
        const gone = new Set(removals().map((f) => f.fingerprint));
        for (const print of gone) dropped.add(print);
        const edits = drafted();
        findings = prepareFindings(review, {
          lines: rightSideLines(diff.text),
          files: diff.files,
          ignored,
          posted: new Set(posted.keys()),
          dropped: new Set([...dropped, ...underTalk]),
          settings: { ...settings, nits: settings.allowNits },
        }).map((f) => {
          const published = f.repeated ? this.store.publishedFinding(key, f.fingerprint) : null;
          return published ? { ...f, missing: published.missing } : keepEdits(f, edits);
        });
        const decisive = new Set(blockingFindings(findings, settings.blockOn));
        const blocking = findings.flatMap((f, i) => (decisive.has(f) && !f.repeated && !f.edited ? [i] : []));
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
              prompt: (candidate) => {
                const check = fitReviewPrompt(candidate.provider, context, diff, (part, fitted) =>
                  buildConfirmPrompt({ pull, diff: part.text, blocking: toConfirm, repositoryInstructions, context: fitted }, confirmPrompt.body),
                );
                if (check.diff.text !== diff.text) throw new Error('O diff da primeira análise não cabe na segunda opinião.');
                return check.prompt;
              },
              schema: confirmationJsonSchema,
              execute: this.execute,
              parse: parseConfirmations,
              onFailure: this.agents.onAgentFailure,
              onSuccess: this.agents.onAgentSuccess,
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
        const kept = replies.filter((r) => !closesThread(r) && !gone.has(r.fingerprint));
        findings = [...findings, ...kept.map((r) => pendingFinding(r, this.store.publishedFinding(key, r.fingerprint)))];
      } else notes.push('Nenhum arquivo analisável.');
      if (plan.signal.aborted) throw new CancelledError();
      if (diff.truncated) {
        const { partial, omitted } = diff.coverage;
        notes.push('O diff é grande demais e foi analisado só em parte.');
        if (partial.length) notes.push(`Arquivo lido parcialmente: ${partial.join(', ')}.`);
        if (omitted.length) notes.push(`Arquivos fora do limite: ${omitted.slice(0, 10).join(', ')}${omitted.length > 10 ? '…' : ''}.`);
      }
      const stillRead = updated && scope ? updated.scopeFiles.filter((path) => scope.unchanged.includes(path)) : [];
      recordScope([...stillRead, ...diff.complete], diff.coverage);
      const incomplete = diff.coverage.invalid && scope ? scope.files : [...diff.coverage.partial, ...diff.coverage.omitted];
      const carried = this.carriedFindings(scope, findings, dropped, incomplete, !!updated);
      if (updated && carried.length) {
        const placed = await this.relocate(this.store.facts(key)!, updated.headSha, carried, plan.signal);
        findings = limitFindings([...findings, ...placed], settings.maxComments);
        step(`${count(carried.length, 'apontamento da rodada', 'apontamentos da rodada')} #${updated.seq} ${carried.length === 1 ? 'continua' : 'continuam'} valendo`);
      } else if (carried.length) {
        findings = [...findings, ...carried];
        const reason = carried.some((f) => incomplete.includes(f.path)) ? 'A nova análise não cobriu todos os arquivos.' : 'Os arquivos correspondentes não mudaram.';
        notes.push(`${count(carried.length, 'apontamento da revisão anterior continua valendo', 'apontamentos da revisão anterior continuam valendo')}. ${reason}`);
      }
      let decision = decide(findings, settings.blockOn, !diff.truncated && !diff.coverage.invalid && diff.files.length > 0);
      if (settings.checks.enabled && checks) {
        const summaryOfChecks = checkSummary(checks);
        if (summaryOfChecks.failing.length) {
          decision = applyChecks(decision, summaryOfChecks.failing.length, settings.checks.onFailure);
          notes.push(`${count(summaryOfChecks.failing.length, 'check', 'checks')} falhando: ${summaryOfChecks.failing.map((c) => c.name).slice(0, 8).join(', ')}.`);
        }
        if (summaryOfChecks.pending.length) notes.push(`${count(summaryOfChecks.pending.length, 'check', 'checks')} ainda em andamento quando a revisão rodou.`);
      }
      decision = applyDecisionMode(decision, settings.decisionMode, own);
      const reviewed = updated ? (updated.scope === 'incremental' ? plan.baseline : null) : scope?.baseline;
      if (reviewed?.kind === 'github' && reviewed.roundId === null && reviewed.state === 'CHANGES_REQUESTED' && decision === 'APPROVE') {
        decision = 'COMMENT';
        notes.push('Sua última revisão manual pediu mudanças: numa revisão incremental o app não aprova por cima dela.');
      }
      await this.conclude(run, settings, plan, {
        decision,
        summary,
        notes,
        findings,
        replies,
        checks,
        focuses: focusPlan.focuses,
        focusNames: focusPlan.names,
        promptIds,
        inherited: draft ? { from: this.store.round(draft.id)!, removals: removals(), edited: removals().length > 0 || findings.some((f) => f.edited) || replies.some((r) => r.edited) } : undefined,
        scopeText: updated ? `atualização da rodada #${updated.seq}` : scope ? 'revisão incremental' : undefined,
      });
    });
  }
}
