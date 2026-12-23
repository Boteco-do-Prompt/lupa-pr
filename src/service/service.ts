import { EventEmitter } from 'node:events';
import { AgentRegistry } from './agent-registry.ts';
import { AgentsUnavailable, createExecutor, detectProviders, redact, type AgentExecutor, type Fetch } from './agents.ts';
import { hasRelevantChange } from './diff.ts';
import { authorAllowed, discoveryQueries, discoverySummary, excludedBy, FOLLOW_UP_DAYS, mergeHits, type SearchHit } from './discovery.ts';
import { awaitingApproval, awaitsAnswers, evaluateEligibility, latestBaseline, latestReference, needsFollowUp, type Baseline, type EligibilityInput, type EligibilityResult, type Reference } from './eligibility.ts';
import { checkRepo, GitHub, GitHubError, isFatal, parsePullUrl, type PullRef } from './github.ts';
import { startGithubLogin, type LoginFlow } from './login.ts';
import { isCancelled, loadShellPath, type Runner } from './process.ts';
import { PromptLibrary } from './prompt-library.ts';
import { checkSummary } from './review.ts';
import { Reviewer } from './reviewer.ts';
import { effectiveSettings, nameMatcher, normalizeSettings, withinSchedule } from './settings.ts';
import { SnapshotReader } from './snapshots.ts';
import { PRESERVED_ON_RESET } from './storage.ts';
import { prKey, Store, type BaselineRecord, type PullFacts, type QueueEntry } from './store.ts';
import { count, errorText } from './text.ts';
import { Trials } from './trials.ts';
import {
  providerIds,
  type ActionResult,
  type AppState,
  type CheckRun,
  type ClearOptions,
  type ClearResult,
  type DataScope,
  type DiscoveryPlan,
  type DiscoveryPreview,
  type DiscoverySettings,
  type DiscoverySource,
  type GithubStatus,
  type ListName,
  type ListQuery,
  type Priority,
  type ProviderId,
  type ProviderProbe,
  type ProviderSetting,
  type PullAction,
  type PullDetail,
  type PullRequest,
  type RepoOverrides,
  type RoundDetail,
  type ServiceStatus,
  type Settings,
  type SuggestionKind,
} from './types.ts';

const MAX_SUGGESTION_REPOS = 12;
const SUGGESTION_BATCH = 4;
const REFRESH_MAX_AGE_MS = 30 * 60_000;
const DRAFT_FRESH_MS = 60_000;
const UNMATCHED_MAX_AGE_MS = 3 * 3_600_000;
const UNMATCHED_PER_CYCLE = 10;
const FOLLOW_UP_PER_CYCLE = 10;
const CHECKS_RETRY_MS = 60_000;
const INTERRUPTED_BY_QUIT = 'Interrompida ao fechar o aplicativo.';
const QUEUE_RETRY_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;
const MAX_ACTION_KEYS = 500;
const UI_ERROR_REPEAT_MS = 60_000;
const CYCLE_RETRY_BASE_MS = 30_000;

type ServiceDeps = {
  store: Store;
  github: GitHub;
  run: Runner;
  execute?: AgentExecutor;
  now?: () => Date;
  detect?: (providers: Record<ProviderId, ProviderSetting>) => Promise<ProviderProbe[]>;
  fetchImpl?: Fetch;
  login?: () => Promise<LoginFlow>;
};

export class ReviewService extends EventEmitter<{ changed: []; round: [RoundDetail] }> {
  private readonly store: Store;
  private readonly github: GitHub;
  private readonly now: () => Date;
  readonly agents: AgentRegistry;
  readonly prompts: PromptLibrary;
  readonly trials: Trials;
  readonly rounds: Reviewer;
  private readonly snapshots: SnapshotReader;
  private readonly login: () => Promise<LoginFlow>;
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<void> | undefined;
  private stopped = true;
  private shutdown = new AbortController();
  private readonly permissions = new Map<string, number>();
  private readonly unmatchedFailures = new Map<string, number>();
  private preparing: { key: string; controller: AbortController } | undefined;
  private current: { key: string; controller: AbortController } | undefined;
  private clearing = false;
  private wiping = false;
  private syncRequested = false;
  private readonly waiting = new Map<string, string[]>();
  private flow: LoginFlow | undefined;
  private version = 0;
  private lastUiError: { message: string; at: number } | null = null;
  private failures = 0;
  private lastFailure: string | null = null;
  private lastCycleCalls: number | null = null;
  account: GithubStatus = { state: 'unknown', login: null, loginFlow: null };
  status: ServiceStatus = {
    state: 'idle',
    message: 'Iniciando…',
    lastCheck: null,
    nextCheck: null,
    current: null,
    step: null,
    runningSince: null,
    unselectedPending: [],
    waitingChecks: [],
    limitUntil: null,
  };

  constructor(deps: ServiceDeps) {
    super();
    const { store, github, run, fetchImpl = fetch } = deps;
    const now = deps.now ?? (() => new Date());
    const changed = () => this.changed();
    this.store = store;
    this.github = github;
    this.now = now;
    this.login = deps.login ?? (() => startGithubLogin());
    this.agents = new AgentRegistry({
      store,
      run,
      fetchImpl,
      now,
      changed: () => {
        if (!store.db.isOpen) return;
        if (store.hasWaitingAgents() && this.agents.agentInfos().some((a) => a.available) && store.wakeAgents()) this.kick();
        changed();
      },
      detect:
        deps.detect ??
        (async (providers) => {
          await loadShellPath(run);
          return detectProviders({ run, fetchImpl, providers, now });
        }),
    });
    const execute = deps.execute ?? createExecutor(run, fetchImpl, (provider) => this.agents.pathOf(provider));
    this.prompts = new PromptLibrary(store, changed);
    this.trials = new Trials({ store, agents: this.agents, prompts: this.prompts, execute, now, changed });
    this.snapshots = new SnapshotReader(store, github);
    this.rounds = new Reviewer({
      store,
      github,
      agents: this.agents,
      prompts: this.prompts,
      snapshots: this.snapshots,
      execute,
      now,
      host: {
        login: () => this.account.login,
        generation: (key) => this.generation(key),
        clearing: () => this.wiping,
        setStatus: (patch) => this.setStatus(patch),
        changed,
        evaluate: (key) => this.evaluate(key, { network: false }),
        finished: (roundId) => {
          this.status = { ...this.status, step: null, runningSince: null, current: null };
          const done = this.store.round(roundId);
          if (done) this.emit('round', done);
          this.changed();
        },
        announce: (roundId) => {
          const done = this.store.round(roundId);
          if (done) this.emit('round', done);
        },
      },
    });
  }

  private changed() {
    this.version++;
    this.emit('changed');
  }

  private generation(key: string) {
    return this.permissions.get(key) ?? 0;
  }

  private interrupt(applies: (key: string) => boolean = () => true) {
    const running = new Set([this.preparing?.key, this.current?.key, ...this.rounds.publication.activeKeys()]);
    for (const key of running) if (key && applies(key)) this.permissions.set(key, this.generation(key) + 1);
  }

  private revoke(applies: (key: string) => boolean) {
    this.interrupt(applies);
    this.store.requireApproval(applies);
  }

  private authorization(settings: Settings, key: string) {
    const repo = key.slice(0, key.lastIndexOf('#'));
    const { publishMode, decisionMode } = effectiveSettings(settings, this.store.repoOverrides(repo));
    const { githubDisconnected, blockOn, checks, paused, discovery } = settings;
    const automation = this.store.queueEntry(key)?.manual ? null : { paused, discovery };
    return { publishMode, rules: JSON.stringify([githubDisconnected, publishMode, decisionMode, blockOn, checks, this.store.repoEnabled(repo, settings.repoScope), automation]) };
  }

  start() {
    this.stopped = false;
    if (this.shutdown.signal.aborted) this.shutdown = new AbortController();
    void this.agents.refreshAgents().catch(() => undefined);
    void this.refreshAccount().catch(() => undefined);
    this.schedule(0);
  }

  stop() {
    this.stopped = true;
    this.shutdown.abort();
    this.interrupt();
    clearTimeout(this.timer);
    this.flow?.cancel();
    this.preparing?.controller.abort(INTERRUPTED_BY_QUIT);
    this.current?.controller.abort(INTERRUPTED_BY_QUIT);
    return Promise.all([this.busy, this.rounds.publication.idle()]).then(() => undefined);
  }

  private waitingList() {
    return this.store
      .queueEntries()
      .filter((e) => e.checksSince && !e.startedAt && !e.waitingAgent)
      .map((e) => ({ key: e.key, since: e.checksSince!, pending: this.waiting.get(e.key) ?? [] }));
  }

  state(): AppState {
    return {
      status: { ...this.status, waitingChecks: this.waitingList() },
      settings: this.store.settings(),
      github: this.account,
      agents: this.agents.agentInfos(),
      providers: this.agents.providerInfos(),
      overview: this.store.overview(),
      version: this.version,
    };
  }

  list(name: ListName, query: ListQuery) {
    switch (name) {
      case 'pulls':
        return this.store.listPulls(query);
      case 'rounds':
        return this.store.listRounds(query);
      case 'pending':
        return this.store.listRounds({ ...query, filters: { ...query.filters, status: 'pending' } });
      case 'queue':
        return this.store.listQueue(query);
      case 'history':
        return this.store.listHistory(query);
      case 'repos':
        return this.store.listRepos(query, this.store.settings().repoScope);
      case 'logs':
        return this.store.listLogs(query);
      case 'findings':
        return this.store.listFindings(Number(query.filters?.round), query);
      case 'prompts':
        return this.store.prompts.listPrompts(query, this.prompts.promptDefaults());
      case 'prompt-versions':
        return this.store.prompts.listPromptVersions(Number(query.filters?.prompt), query);
      case 'focuses':
        return this.store.prompts.listFocuses(query);
    }
  }

  options() {
    return {
      owners: this.store.owners(),
      repos: this.store.pullRepos(),
      prompts: this.store.prompts.promptsOf().map((p) => ({ id: p.id, name: p.name, kind: p.kind, focusId: p.focusId })),
      focuses: this.store.prompts.focuses().map((f) => ({ id: f.id, slug: f.slug, name: f.name, enabled: f.enabled })),
    };
  }

  pullDetail(key: string): PullDetail | null {
    const pull = this.store.pull(key);
    if (!pull) return null;
    const review = pull.reviewRoundId ? this.store.round(pull.reviewRoundId) : null;
    const runningId = this.store.runningRound(key);
    const current = runningId ? this.store.round(runningId) : null;
    const failed = pull.result === 'failed' ? this.store.listRounds({ page: 1, pageSize: 1, filters: { pr: key, status: 'failed' } }).rows[0] : undefined;
    return {
      pull,
      review,
      findings: review ? this.store.findings(review.id) : [],
      running: current ? { roundId: current.id, startedAt: current.startedAt, step: current.steps.at(-1)?.label ?? null } : null,
      failure: failed?.headSha === pull.headSha ? { roundId: failed.id, error: failed.error ?? 'Falha sem detalhes.', at: failed.startedAt } : null,
      waiting: this.waiting.get(key) ?? [],
    };
  }

  suggestions() {
    return this.store.suggestions(this.store.settings().repoScope);
  }

  async loadSuggestions(kind: SuggestionKind, repos: string[] = []): Promise<string[]> {
    if (this.store.settings().githubDisconnected) throw new Error('O GitHub está desconectado do app.');
    if (kind === 'orgs') {
      const [login, orgs] = await Promise.all([this.viewerLogin(), this.github.organizations()]);
      return [login, ...orgs];
    }
    if (kind === 'repos') return this.github.repositories();
    const known = this.suggestions().repos.filter((r) => r.enabled).map((r) => r.value);
    const sources = (repos.length ? repos : known).slice(0, MAX_SUGGESTION_REPOS);
    if (!sources.length) throw new Error('Nenhum repositório ligado ainda. Escolha um em Repositórios.');
    const results: PromiseSettledResult<string[]>[] = [];
    for (let i = 0; i < sources.length; i += SUGGESTION_BATCH)
      results.push(...(await Promise.allSettled(sources.slice(i, i + SUGGESTION_BATCH).map((repo) => (kind === 'labels' ? this.github.labels(repo) : this.github.people(repo))))));
    const found = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failure = results.find((r) => r.status === 'rejected');
    if (!found.length && failure) throw failure.reason;
    return [...new Set(found.flat())].sort((a, b) => a.localeCompare(b));
  }

  round(id: number) {
    return this.store.round(id);
  }

  async publish(id: number) {
    try {
      await this.rounds.publish(id);
    } catch (error) {
      const round = this.store.round(id);
      if (!round?.outdated || round.closed || round.delivery) throw error;
      await this.publishUpdated(round);
    }
  }

  private async publishUpdated(round: RoundDetail) {
    const carried = await this.keepDraftCurrent(round.prKey);
    if (carried?.adjusted) throw new Error('A PR mudou, e a rodada foi ajustada ao commit atual. Confira os apontamentos e publique de novo.');
    if (carried) return this.rounds.publish(round.id);
    if (this.current?.key !== round.prKey) await this.requestManual({ repo: round.repo, number: round.number }, false);
    throw new Error('A PR recebeu commits novos, e nada foi publicado. O app está atualizando esta revisão: confira a versão nova antes de publicar.');
  }

  async freshen(id: number) {
    const round = this.store.round(id);
    const facts = round && this.store.facts(round.prKey);
    if (!facts?.open || this.store.draft(facts.key)?.id !== id) return;
    const { key } = facts;
    if (this.stopped || this.clearing || this.store.settings().githubDisconnected) return;
    if (this.current?.key === key || this.preparing?.key === key || this.rounds.publication.busy(key)) return;
    if (facts.syncedAt && this.now().getTime() - Date.parse(facts.syncedAt) < DRAFT_FRESH_MS) return;
    try {
      await this.refreshPull(facts, await this.viewerLogin());
      await this.evaluate(key, { network: true });
    } catch (error) {
      this.store.log('warn', `${key}: não foi possível conferir se a rodada pendente está atual (${errorText(error)}).`);
      return;
    }
    this.changed();
    if (this.store.queueEntry(key)) this.kick();
  }

  private async keepDraftCurrent(key: string, signal?: AbortSignal) {
    const facts = this.store.facts(key);
    const draft = facts?.open ? this.store.draft(key) : null;
    if (!facts || !draft || draft.headSha === facts.headSha || this.current?.key === key || this.rounds.publication.busy(key)) return null;
    const settings = effectiveSettings(this.store.settings(), this.store.repoOverrides(facts.repo));
    try {
      const change = await this.snapshots.changeSince(facts, draft.headSha, settings, true, signal);
      return change && !hasRelevantChange(change) ? await this.rounds.carry(draft.id, facts, change.removed, signal) : null;
    } catch (error) {
      if (isCancelled(error)) return null;
      throw error;
    }
  }

  private draftToUpdate(key: string, headSha: string, manual: boolean, reference: Reference | null) {
    const draft = this.store.draft(key);
    if (draft?.status !== 'pending' || reference?.roundId !== draft.id) return null;
    return draft.headSha !== headSha || !manual ? draft : null;
  }

  repoOverrides(name: string) {
    return this.store.repoOverrides(name);
  }

  updateSettings(patch: Partial<Settings>) {
    const before = this.store.settings();
    const settings = this.store.saveSettings(patch);
    const withdrawn = (settings.githubDisconnected && !before.githubDisconnected) || (before.answerReplies && !settings.answerReplies);
    this.interrupt((key) => withdrawn || this.authorization(before, key).rules !== this.authorization(settings, key).rules);
    this.store.requireApproval((key) => withdrawn || this.authorization(before, key).publishMode !== this.authorization(settings, key).publishMode);
    if (before.paused !== settings.paused)
      this.setStatus(settings.paused ? { state: 'paused', message: 'Pausado' } : { state: 'idle', message: 'Retomando…' });
    if (settings.githubDisconnected) this.setStatus({ state: 'disconnected', message: 'GitHub desconectado do app' });
    if (JSON.stringify(before.discovery) !== JSON.stringify(settings.discovery) || before.repoScope !== settings.repoScope) this.syncRequested = true;
    const paths = (providers: Settings['providers']) => JSON.stringify(providerIds.map((id) => providers[id].path));
    if (paths(before.providers) !== paths(settings.providers)) void this.agents.refreshAgents(true).catch(() => undefined);
    const reschedule = ['paused', 'intervalMinutes', 'schedule', 'githubDisconnected', 'repoScope', 'discovery', 'maxReviewsPerHour'].some((k) => k in patch);
    if (reschedule) this.schedule(settings.githubDisconnected ? null : this.wantsTick(settings) ? 0 : this.nextDelay(settings));
    this.changed();
    return settings;
  }

  private wantsTick(settings: Settings) {
    return !settings.paused || this.syncRequested || this.store.hasManualReady(this.now());
  }

  async refreshAccount() {
    const settings = this.store.settings();
    const state = await this.github.authStatus();
    const login = state === 'connected' ? await this.github.viewer().catch(() => null) : null;
    this.account = {
      state: state === 'connected' && settings.githubDisconnected ? 'app-disconnected' : state,
      login,
      loginFlow: this.flow ? { code: this.flow.code, url: this.flow.url } : null,
    };
    this.changed();
    return this.account;
  }

  githubDetails() {
    if (this.store.settings().githubDisconnected) throw new Error('O GitHub está desconectado do app.');
    return this.github.details();
  }

  async connectGithub() {
    if ((await this.github.authStatus()) === 'connected') {
      this.updateSettings({ githubDisconnected: false });
      return this.refreshAccount();
    }
    this.flow?.cancel();
    const flow = await this.login();
    this.flow = flow;
    this.account = { ...this.account, loginFlow: { code: flow.code, url: flow.url } };
    this.changed();
    void flow.done.then(async (ok) => {
      if (this.flow === flow) this.flow = undefined;
      if (ok) this.updateSettings({ githubDisconnected: false });
      this.store.log(ok ? 'info' : 'warn', ok ? 'Conta do GitHub conectada.' : 'Login do GitHub cancelado ou expirado.');
      await this.refreshAccount().catch(() => undefined);
    });
    return this.account;
  }

  cancelLogin() {
    this.flow?.cancel();
  }

  async disconnectGithub(logout: boolean) {
    this.updateSettings({ githubDisconnected: true });
    if (logout) {
      const login = this.account.login ?? (await this.github.viewer().catch(() => null));
      if (login) await this.github.logout(login);
      this.store.log('warn', 'Sessão do gh encerrada nesta máquina.');
    }
    return this.refreshAccount();
  }

  checkNow() {
    this.syncRequested = true;
    this.schedule(0);
  }

  reportUiError(message: string) {
    const clean = redact(message.trim());
    if (!clean) return;
    const at = this.now().getTime();
    if (this.lastUiError?.message === clean && at - this.lastUiError.at < UI_ERROR_REPEAT_MS) return;
    this.lastUiError = { message: clean, at };
    this.store.log('error', `Interface: ${clean}`);
  }

  private requestSync() {
    this.syncRequested = true;
    const settings = this.store.settings();
    if (!settings.githubDisconnected && !this.busy) this.schedule(0);
  }

  private kick() {
    const settings = this.store.settings();
    if (!settings.githubDisconnected && this.wantsTick(settings) && !this.busy) this.schedule(0);
  }

  async reviewUrl(url: string) {
    const ref = parsePullUrl(url);
    if (!ref) throw Error('Link de PR inválido. Use https://github.com/dono/repo/pull/123');
    return this.requestManual(ref, false);
  }

  rerun(ref: PullRef, full = false) {
    return this.requestManual({ repo: checkRepo(ref.repo), number: ref.number }, full);
  }

  async ignore(key: string, ignored: boolean) {
    const [result] = await this.pullAction([key], ignored ? 'ignore' : 'restore');
    if (result && !result.ok) throw new Error(result.message);
  }

  async pullAction(keys: string[], action: PullAction, value?: number): Promise<ActionResult[]> {
    const results: ActionResult[] = [];
    for (const key of [...new Set(keys)].slice(0, MAX_ACTION_KEYS)) {
      try {
        results.push({ key, ok: true, message: await this.applyAction(String(key), action, value) });
      } catch (error) {
        results.push({ key, ok: false, message: errorText(error) });
      }
    }
    if (action === 'restore' || action === 'enable') this.kick();
    this.changed();
    return results;
  }

  private async applyAction(key: string, action: PullAction, value?: number) {
    const facts = this.store.facts(key);
    if (!facts) throw new Error('PR não encontrada.');
    let message: string;
    switch (action) {
      case 'review':
      case 'full-review':
        return this.requestManual({ repo: facts.repo, number: facts.number }, action === 'full-review');
      case 'cancel':
        return this.cancel(key);
      case 'ignore':
        this.cancelPreparation(key);
        if (this.current?.key === key) this.current.controller.abort('Cancelada porque você ignorou a PR.');
        this.store.setIgnored(key, true);
        this.store.requireApproval((pr) => pr === key);
        this.store.log('info', `${key}: ignorada no app (nada muda no GitHub).`);
        message = 'Ignorada: não entra mais na fila.';
        break;
      case 'restore':
        this.store.setIgnored(key, false);
        this.store.log('info', `${key}: restaurada.`);
        message = 'Restaurada.';
        break;
      case 'disable':
        if (!this.store.queueEntry(key)?.manual) this.cancelPreparation(key);
        this.store.setDisabled(key, true);
        this.revoke((pr) => pr === key);
        this.store.log('info', `${key}: revisão automática desabilitada.`);
        message = 'Revisão automática desabilitada.';
        break;
      case 'enable':
        this.store.setDisabled(key, false);
        this.store.log('info', `${key}: revisão automática habilitada.`);
        message = 'Revisão automática habilitada.';
        break;
      case 'priority': {
        const priority = Math.max(-1, Math.min(1, Math.round(Number(value) || 0))) as Priority;
        this.store.setPriority(key, priority);
        message = priority > 0 ? 'Prioridade alta.' : priority < 0 ? 'Prioridade baixa.' : 'Prioridade normal.';
        break;
      }
      default:
        throw new Error('Ação desconhecida.');
    }
    await this.evaluate(key, { network: false });
    return message;
  }

  private async requestManual(ref: PullRef, full: boolean) {
    const key = prKey(ref.repo, ref.number);
    if (this.store.settings().githubDisconnected) throw new Error('O GitHub está desconectado do app.');
    if (this.clearing) throw new Error('Aguarde a limpeza de dados terminar.');
    let facts = this.store.facts(key);
    if (!facts) {
      const login = await this.viewerLogin();
      const pull = await this.refreshPull(ref, login);
      facts = pull ? this.store.facts(prKey(pull.repo, pull.number)) : null;
    }
    if (!facts) throw new Error('PR não encontrada no GitHub.');
    if (!facts.open) throw new Error('A PR está fechada ou mesclada: não há o que revisar.');
    if (facts.ignored) throw new Error('PR ignorada. Restaure-a antes de pedir uma revisão.');
    if (this.rounds.publication.busy(facts.key)) throw new Error('Aguarde a publicação desta PR terminar.');
    if (this.current?.key === facts.key) throw new Error('Esta PR já está em revisão.');
    this.cancelPreparation(facts.key);
    this.store.setSkipSha(facts.key, null);
    this.store.enqueue(facts.key, facts.headSha, { manual: true, full, note: full ? 'Pedido manual: revisão completa' : 'Pedido manual' });
    await this.evaluate(facts.key, { network: false, manual: true });
    this.store.log('info', `${facts.key}: revisão ${full ? 'completa ' : ''}pedida manualmente.`);
    this.changed();
    this.schedule(0);
    const position = this.store.queueEntries().filter((e) => !e.startedAt).findIndex((e) => e.key === facts.key) + 1;
    return position > 1 ? `Na fila (posição ${position}).` : 'Na fila: é a próxima.';
  }

  private cancelPreparation(key: string) {
    if (this.preparing?.key === key) this.preparing.controller.abort();
  }

  cancel(key: string) {
    if (this.current?.key === key) {
      const facts = this.store.facts(key);
      if (facts) this.store.setSkipSha(key, facts.headSha);
      this.current.controller.abort('Cancelada por você.');
      this.store.log('info', `${key}: cancelamento da revisão em andamento pedido.`);
      return this.rounds.publication.inFlight(key) ? 'Há um envio em andamento. Confira o resultado no GitHub. As próximas ações foram interrompidas.' : 'Cancelando a revisão em andamento…';
    }
    const entry = this.store.queueEntry(key);
    if (!entry) throw new Error('Esta PR não está na fila.');
    this.cancelPreparation(key);
    this.store.dequeue(key);
    this.store.setSkipSha(key, entry.headSha);
    this.waiting.delete(key);
    this.store.setEligibility(
      key,
      { code: 'cancelled', eligible: false, message: 'Execução cancelada por você neste commit. Volta à fila com um novo commit ou com “Revisar agora”.', checkedAt: this.now().toISOString() },
      null,
    );
    void this.evaluate(key, { network: false }).catch(() => undefined);
    this.store.log('info', `${key}: execução pendente cancelada.`);
    return 'Removida da fila.';
  }

  private async viewerLogin() {
    if (this.account.login) return this.account.login;
    const login = await this.github.viewer();
    this.account = { ...this.account, state: 'connected', login };
    return login;
  }

  discoveryPlan(draft?: Partial<DiscoverySettings>): DiscoveryPlan {
    const settings = this.store.settings();
    const discovery = draft ? normalizeSettings({ ...settings, discovery: { ...settings.discovery, ...draft } }).discovery : settings.discovery;
    return { queries: discoveryQueries(discovery, this.now()), summary: discoverySummary(discovery, settings.repoScope), discovery };
  }

  async previewDiscovery(draft?: Partial<DiscoverySettings>): Promise<DiscoveryPreview> {
    const settings = this.store.settings();
    if (settings.githubDisconnected) throw new Error('O GitHub está desconectado do app.');
    const d = draft ? normalizeSettings({ ...settings, discovery: { ...settings.discovery, ...draft } }).discovery : settings.discovery;
    const login = await this.viewerLogin();
    const queries: DiscoveryPreview['queries'] = [];
    const results: { source: DiscoverySource; hits: SearchHit[] }[] = [];
    for (const q of discoveryQueries(d, this.now())) {
      try {
        const { hits, truncated } = await this.github.searchPulls(q.query);
        queries.push({ ...q, count: hits.length, partial: truncated, error: null });
        results.push({ source: q.source, hits });
      } catch (error) {
        if (error instanceof GitHubError && (error.code === 'AUTH' || error.code === 'MISSING_GH')) throw error;
        queries.push({ ...q, count: 0, partial: false, error: errorText(error) });
      }
    }
    const pulls = [...mergeHits(d, results)].map(([key, { hit, sources }]) => {
      const own = hit.author.toLowerCase() === login.toLowerCase();
      const excluded = !this.store.repoEnabled(hit.repo, settings.repoScope)
        ? `O repositório ${hit.repo} está desligado em Repositórios.`
        : (excludedBy(hit, d) ?? (authorAllowed(hit.author, own, d) ? null : `O autor ${hit.author} não está entre os autores escolhidos.`));
      return { key, title: hit.title, author: hit.author, sources: [...sources], draft: hit.draft, excluded };
    });
    pulls.sort((a, b) => Number(!!a.excluded) - Number(!!b.excluded) || a.key.localeCompare(b.key));
    return {
      queries,
      pulls: pulls.slice(0, 300),
      followUp: this.followUpKeys(d).length,
      summary: discoverySummary(d, settings.repoScope),
    };
  }

  async loadRepositories() {
    const names = await this.github.repositories();
    this.store.seeRepos(names);
    this.store.log('info', `${count(names.length, 'repositório carregado', 'repositórios carregados')} do GitHub.`);
    this.changed();
    return names.length;
  }

  setReposEnabled(names: string[], enabled: boolean) {
    this.store.setReposEnabled(names.map(checkRepo), enabled);
    if (!enabled) {
      const repos = new Set(names.map((name) => name.toLowerCase()));
      this.revoke((key) => repos.has(key.slice(0, key.indexOf('#')).toLowerCase()));
    }
    if (enabled) this.status = { ...this.status, unselectedPending: this.status.unselectedPending.filter((u) => !names.includes(u.repo)) };
    this.requestSync();
    this.changed();
  }

  setOwnerEnabled(owner: string, enabled: boolean) {
    this.store.setOwnerEnabled(owner, enabled);
    if (!enabled) this.revoke((key) => key.toLowerCase().startsWith(owner.toLowerCase() + '/'));
    this.requestSync();
    this.changed();
  }

  setRepoOverrides(name: string, overrides: RepoOverrides) {
    const before = this.store.repoOverrides(name);
    this.store.setRepoOverrides(checkRepo(name), overrides);
    const after = this.store.repoOverrides(name);
    if (before.publishMode !== after.publishMode || before.decisionMode !== after.decisionMode) this.revoke((key) => key.toLowerCase().startsWith(name.toLowerCase() + '#'));
    this.changed();
  }

  results(days: number) {
    return this.store.outcomes.results(Math.max(0, Math.round(days)));
  }

  stats() {
    return this.store.storage.stats();
  }

  oldRounds(days: number) {
    return this.store.storage.countRoundsOlderThan(Math.max(1, Math.round(days)));
  }

  async clearData(scope: DataScope, options: ClearOptions = {}): Promise<ClearResult> {
    if (this.clearing) throw new Error('Já existe uma limpeza em andamento.');
    this.clearing = true;
    clearTimeout(this.timer);
    const cancelsRunning = scope === 'history' || scope === 'factory';
    this.wiping = cancelsRunning || scope === 'settings';
    try {
      if (cancelsRunning || scope === 'queue') this.preparing?.controller.abort();
      if (cancelsRunning) this.current?.controller.abort('Cancelada pela limpeza de dados.');
      await this.busy?.catch(() => undefined);
      await this.rounds.publication.idle();
      this.wiping = true;
      let removed = 0;
      let message: string;
      const settings = this.store.settings();
      switch (scope) {
        case 'cache':
          removed = this.store.storage.clearCache();
          this.agents.forget();
          this.snapshots.forget();
          message = 'Cache apagado. Agentes e PATH voltam a ser verificados agora.';
          break;
        case 'old-rounds':
          removed = this.store.storage.clearRoundsOlderThan(Math.max(1, Math.round(options.days ?? 30)));
          message = `${count(removed, 'rodada antiga apagada', 'rodadas antigas apagadas')}.`;
          break;
        case 'history':
          removed = this.store.storage.clearHistory(options.forgetPosted === true);
          message = `${count(removed, 'rodada apagada', 'rodadas apagadas')}.`;
          break;
        case 'logs':
          removed = this.store.storage.clearLogs();
          message = `${count(removed, 'linha apagada', 'linhas apagadas')} do registro.`;
          break;
        case 'queue':
          removed = this.store.storage.clearQueue();
          this.waiting.clear();
          message = `${count(removed, 'PR saiu', 'PRs saíram')} da fila.`;
          break;
        case 'synced':
          removed = this.store.storage.clearSynced();
          this.snapshots.forget();
          message = 'Dados sincronizados apagados. A lista volta a ser montada a partir do GitHub na próxima verificação.';
          break;
        case 'settings': {
          const preserved = Object.fromEntries(PRESERVED_ON_RESET.map((k) => [k, settings[k]])) as Partial<Settings>;
          this.store.resetSettings(preserved, options.includeRepoSettings === true);
          message = 'Configurações restauradas para o padrão.';
          break;
        }
        case 'factory':
          removed = this.store.storage.factoryReset({ paused: true, githubDisconnected: settings.githubDisconnected, autostart: settings.autostart });
          this.agents.forget();
          this.snapshots.forget();
          this.waiting.clear();
          this.failures = 0;
          this.lastFailure = null;
          message = 'Todos os dados locais foram apagados. O serviço ficou pausado.';
          break;
        default:
          throw new Error('Escopo de limpeza desconhecido.');
      }
      if (scope !== 'logs' && scope !== 'factory') this.store.log('info', `Limpeza de dados: ${message}`);
      if (['queue', 'history', 'synced', 'factory', 'settings'].includes(scope)) this.waiting.clear();
      this.status = {
        ...this.status,
        unselectedPending: scope === 'synced' || scope === 'factory' || scope === 'settings' ? [] : this.status.unselectedPending,
        limitUntil: scope === 'cache' ? this.status.limitUntil : null,
        lastCheck: scope === 'factory' || scope === 'synced' ? null : this.status.lastCheck,
        ...(scope === 'factory' ? { state: 'paused' as const, message: 'Pausado' } : {}),
      };
      return { scope, removed, message };
    } finally {
      this.clearing = false;
      this.wiping = false;
      if (scope === 'cache' || scope === 'factory' || scope === 'settings') void this.agents.refreshAgents(true).catch(() => undefined);
      this.changed();
      const latest = this.store.settings();
      this.schedule(this.nextDelay(latest));
    }
  }

  private schedule(delayMs: number | null) {
    clearTimeout(this.timer);
    if (this.stopped || delayMs === null) {
      this.status = { ...this.status, nextCheck: null };
      return;
    }
    const delay = Math.max(0, Math.round(delayMs));
    this.status = { ...this.status, nextCheck: new Date(this.now().getTime() + delay).toISOString() };
    this.timer = setTimeout(() => void this.tick(), delay);
  }

  private setStatus(patch: Partial<ServiceStatus>) {
    this.status = { ...this.status, ...patch };
    this.changed();
  }

  private retryDelay(settings: Settings) {
    if (!this.failures) return 0;
    const backoff = Math.min(settings.intervalMinutes * 60_000, CYCLE_RETRY_BASE_MS * 2 ** (this.failures - 1));
    const limit = this.status.limitUntil ? Date.parse(this.status.limitUntil) - this.now().getTime() : 0;
    return Math.max(backoff, limit);
  }

  private nextDelay(settings: Settings) {
    if (settings.githubDisconnected) return null;
    const retry = this.retryDelay(settings);
    if (this.syncRequested || this.store.hasManualReady(this.now())) return retry;
    const now = this.now().getTime();
    const pending = this.store.queueEntries().filter((e) => !e.startedAt && e.notBefore && (e.manual || !settings.paused));
    const waits = pending.map((e) => Date.parse(e.notBefore!) - now).filter((w) => w > 0);
    if (settings.paused) return waits.length ? Math.max(retry, Math.min(...waits)) : null;
    const interval = settings.intervalMinutes * 60_000;
    const limit = this.status.limitUntil ? Date.parse(this.status.limitUntil) - now : Infinity;
    return Math.max(1_000, retry, Math.min(interval, limit, ...waits));
  }

  private async tick() {
    if (this.busy || this.clearing) {
      await this.busy?.catch(() => undefined);
      if (this.clearing) return;
      return this.schedule(this.nextDelay(this.store.settings()));
    }
    const settings = this.store.settings();
    const manual = this.store.hasManualReady(this.now());
    const syncRequested = this.syncRequested;
    if (settings.githubDisconnected) {
      this.syncRequested = false;
      this.setStatus({ state: 'disconnected', message: 'GitHub desconectado do app', current: null });
      return this.schedule(null);
    }
    const inSchedule = withinSchedule(settings.schedule, this.now());
    const auto = !settings.paused && inSchedule;
    if (!auto && !manual && !syncRequested) {
      if (settings.paused) this.setStatus({ state: 'paused', message: 'Pausado', current: null });
      else this.setStatus({ state: 'off-hours', message: 'Fora do horário de revisão', current: null });
      return this.schedule(this.nextDelay(settings));
    }
    this.syncRequested = false;
    this.busy = this.cycle({ sync: auto || syncRequested, auto }).finally(() => {
      this.busy = undefined;
    });
    await this.busy;
    if (this.clearing) return;
    this.schedule(this.nextDelay(this.store.settings()));
  }

  private async loadChecks(pull: PullRequest, settings: Settings, signal?: AbortSignal): Promise<CheckRun[] | null> {
    try {
      const ignored = nameMatcher(settings.checks.ignored);
      return (await this.github.checks(pull.repo, pull.headSha, signal)).map((c) => ({ ...c, ignored: ignored(c.name) }));
    } catch (error) {
      if (signal?.aborted) return null;
      if (isFatal(error)) throw error;
      this.store.log('warn', `${prKey(pull.repo, pull.number)}: não foi possível ler os checks (${errorText(error)}).`);
      return null;
    }
  }

  private async cycle(mode: { sync: boolean; auto: boolean }) {
    const before = this.github.calls;
    this.setStatus({ state: 'checking', message: mode.sync ? 'Procurando PRs para revisar…' : 'Processando pedidos manuais…', current: null });
    try {
      const login = await this.github.viewer();
      this.account = { ...this.account, state: 'connected', login };
      const agents = await this.agents.refreshAgents();
      if (agents.some((a) => a.available) && this.store.hasWaitingAgents()) this.store.wakeAgents();
      let reviewed = this.store.hasManualReady(this.now()) ? await this.drain(false) : 0;
      if (mode.sync) await this.sync(login);
      if (mode.auto) await this.rounds.publication.recover(this.shutdown.signal);
      await this.evaluateAll();
      reviewed += await this.drain(mode.auto);
      const settings = this.store.settings();
      const paused = settings.paused;
      const calls = this.github.calls - before;
      if (calls !== this.lastCycleCalls || reviewed) {
        this.store.log('info', `Ciclo concluído com ${count(calls, 'chamada ao GitHub', 'chamadas ao GitHub')}.`);
        this.lastCycleCalls = calls;
      }
      const limited = this.status.limitUntil && Date.parse(this.status.limitUntil) > this.now().getTime();
      this.setStatus({
        state: paused ? 'paused' : 'idle',
        message: paused
          ? mode.sync
            ? 'Pausado · lista sincronizada'
            : 'Pausado'
          : limited
            ? `Limite de ${settings.maxReviewsPerHour} revisões por hora atingido`
            : reviewed
              ? `${count(reviewed, 'PR revisada', 'PRs revisadas')} nesta verificação`
              : 'Nenhuma PR nova para revisar',
        lastCheck: mode.sync ? this.now().toISOString() : this.status.lastCheck,
        current: null,
      });
      this.failures = 0;
      this.lastFailure = null;
    } catch (error) {
      if (this.stopped) return;
      const message = errorText(error);
      const disconnected = error instanceof GitHubError && (error.code === 'AUTH' || error.code === 'MISSING_GH');
      if (disconnected) this.account = { ...this.account, state: error.code === 'AUTH' ? 'logged-out' : 'missing-gh', login: null };
      let text = message;
      if (error instanceof GitHubError && error.code === 'RATE_LIMIT') {
        const reset = (await this.github.rateReset('search')) ?? (await this.github.rateReset('core'));
        const until = reset ?? new Date(this.now().getTime() + 60_000);
        this.status = { ...this.status, limitUntil: until.toISOString() };
        text = `Limite da API do GitHub atingido. Nova tentativa às ${until.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`;
      }
      this.failures++;
      if (text !== this.lastFailure) this.store.log('error', text);
      this.lastFailure = text;
      this.setStatus({ state: disconnected ? 'disconnected' : 'error', message: text, lastCheck: this.now().toISOString(), current: null });
    }
  }

  private async sync(login: string) {
    const settings = this.store.settings();
    const d = settings.discovery;
    const results: { source: DiscoverySource; hits: SearchHit[] }[] = [];
    const failed: DiscoverySource[] = [];
    for (const query of discoveryQueries(d, this.now())) {
      if (this.stopped || this.clearing) return;
      try {
        const { hits, truncated } = await this.github.searchPulls(query.query);
        results.push({ source: query.source, hits });
        if (truncated) {
          failed.push(query.source);
          this.store.log('warn', `A busca “${query.label}” veio incompleta. As origens anteriores aguardam confirmação.`);
        }
      } catch (error) {
        if (this.stopped || isFatal(error)) throw error;
        failed.push(query.source);
        this.store.log('warn', `A busca “${query.label}” falhou: ${errorText(error)}`);
      }
    }
    const found = new Map<string, Set<DiscoverySource>>();
    const hits = new Map<string, SearchHit>();
    const unselected = new Map<string, number>();
    for (const [key, { hit, sources }] of mergeHits(d, results)) {
      this.store.seeRepo(hit.repo);
      if (!this.store.repoEnabled(hit.repo, settings.repoScope)) {
        if (sources.has('direct') || sources.has('team')) unselected.set(hit.repo, (unselected.get(hit.repo) ?? 0) + 1);
        continue;
      }
      const own = hit.author.toLowerCase() === login.toLowerCase();
      if (excludedBy(hit, d) || !authorAllowed(hit.author, own, d)) continue;
      found.set(key, new Set(sources));
      hits.set(key, hit);
    }
    const provisional = new Set<string>();
    if (failed.includes('direct') && !d.direct) {
      for (const [key, sources] of found) if (sources.size === 1 && sources.has('team')) provisional.add(key);
    }
    for (const source of failed)
      for (const key of this.store.evaluationKeys()) {
        const facts = this.store.facts(key);
        if (!facts?.sources.includes(source) || (source === 'direct' && !d.direct)) continue;
        if (!found.has(key)) provisional.add(key);
        found.set(key, new Set([...(found.get(key) ?? []), source]));
      }
    const followed = new Set<string>();
    for (const key of this.followUpKeys(d)) {
      provisional.delete(key);
      if (!hits.has(key)) followed.add(key);
      found.set(key, new Set([...(found.get(key) ?? []), 'follow-up']));
    }
    const due = this.store.followUpsDue(followed, FOLLOW_UP_PER_CYCLE);
    for (const [key, sources] of found) {
      if (this.stopped || this.clearing) return;
      const hit = hits.get(key);
      const [repo, number] = [key.slice(0, key.lastIndexOf('#')), Number(key.slice(key.lastIndexOf('#') + 1))];
      const followOnly = !hit && sources.has('follow-up');
      if (followOnly && (!due.has(key) || this.store.hasManualReady(this.now()))) {
        if (this.store.facts(key)?.provisional) provisional.add(key);
        continue;
      }
      try {
        if (followOnly || provisional.has(key) || this.store.needsRefresh(key, hit?.updatedAt ?? null, REFRESH_MAX_AGE_MS) || this.store.facts(key)?.provisional) {
          const before = this.store.facts(key);
          const pull = await this.refreshPull({ repo, number }, login, hit?.updatedAt);
          if (followOnly) this.store.recordFollowUp(key, !!pull && before?.headSha === pull.headSha && before.updatedAt === pull.updatedAt);
        } else if (hit) this.store.touchFromHit(hit);
        if (settings.answerReplies) await this.noticeAnswers(key);
      } catch (error) {
        if (isFatal(error)) throw error;
        if (followOnly) this.store.recordFollowUp(key, true);
        provisional.add(key);
        this.store.log('warn', `${key}: não foi possível atualizar (${errorText(error)}).`);
      }
    }
    const known = new Map([...found].filter(([key]) => this.store.facts(key)).map(([key, sources]) => [key, [...sources]] as [string, DiscoverySource[]]));
    const lost = this.store.setSources(known, provisional);
    for (const key of lost) {
      const facts = this.store.facts(key);
      if (!facts?.open || this.stopped || this.clearing) continue;
      try {
        await this.refreshPull({ repo: facts.repo, number: facts.number }, login);
      } catch (error) {
        if (isFatal(error)) throw error;
      }
      if (this.followUpDue(key, d)) this.store.addSource(key, 'follow-up');
    }
    await this.recheckUnmatched(login);
    this.status = { ...this.status, unselectedPending: [...unselected].map(([repo, count]) => ({ repo, count })) };
  }

  private async noticeAnswers(key: string) {
    const facts = this.store.facts(key);
    if (!facts?.open || facts.ignored || facts.disabled || facts.updatedAt === facts.answersCheckedAt) return;
    if (!awaitsAnswers(facts.headSha, this.store.roundFacts(key)) || !this.store.postedFindings(key).size) return;
    try {
      this.store.setAnswered(key, await this.rounds.newestAnswer(facts), facts.updatedAt);
    } catch (error) {
      if (isFatal(error)) throw error;
      this.store.log('warn', `${key}: não foi possível ler as respostas aos apontamentos (${errorText(error)}). A próxima verificação tenta de novo.`);
    }
  }

  private async recheckUnmatched(login: string) {
    const now = this.now().getTime();
    const due = this.store.unmatchedSince(new Date(now - UNMATCHED_MAX_AGE_MS)).filter((key) => now - (this.unmatchedFailures.get(key) ?? 0) >= UNMATCHED_MAX_AGE_MS);
    for (const key of due.slice(0, UNMATCHED_PER_CYCLE)) {
      const facts = this.store.facts(key);
      if (!facts || this.stopped || this.clearing) return;
      try {
        await this.refreshPull({ repo: facts.repo, number: facts.number }, login);
        this.unmatchedFailures.delete(key);
      } catch (error) {
        if (isFatal(error)) throw error;
        this.unmatchedFailures.set(key, now);
      }
    }
  }

  private followUpDue(key: string, discovery: DiscoverySettings) {
    const facts = this.store.facts(key);
    if (!facts?.open || facts.ignored) return false;
    if (awaitingApproval(this.store.roundFacts(key))) return true;
    if (!discovery.followUp) return false;
    const since = new Date(this.now().getTime() - FOLLOW_UP_DAYS * 86_400_000);
    return needsFollowUp(latestBaseline(this.store.githubReviews(key), this.store.roundFacts(key)), since);
  }

  private followUpKeys(discovery: DiscoverySettings) {
    return this.store.evaluationKeys().filter((key) => this.followUpDue(key, discovery));
  }

  private async refreshPull(ref: PullRef, login: string, seen?: string | null, signal?: AbortSignal) {
    const key = prKey(ref.repo, ref.number);
    let pull: PullRequest;
    try {
      pull = await this.github.pull(ref, signal);
    } catch (error) {
      if (signal?.aborted) return null;
      if (error instanceof GitHubError && error.code === 'NOT_FOUND' && this.store.facts(key)) {
        this.store.setPullOpen(key, false);
        this.store.dequeue(key);
        return null;
      }
      throw error;
    }
    if (signal?.aborted) return null;
    const realKey = prKey(pull.repo, pull.number);
    this.store.upsertPull(pull, seen ?? null);
    if (pull.open) this.store.replaceGithubReviews(realKey, await this.github.reviews({ repo: pull.repo, number: pull.number }, login, signal));
    else this.store.dequeue(realKey);
    return pull;
  }

  private async evaluateAll() {
    for (const key of this.store.evaluationKeys()) {
      if (this.stopped || this.clearing) return;
      try {
        await this.evaluate(key, { network: true });
      } catch (error) {
        if (isFatal(error)) throw error;
        this.store.log('warn', `${key}: não foi possível avaliar a elegibilidade (${errorText(error)}).`);
      }
    }
  }

  private baselineRecord(baseline: Baseline | null): BaselineRecord | null {
    return baseline ? { kind: baseline.kind, sha: baseline.sha, at: baseline.at, state: baseline.state, roundId: baseline.roundId } : null;
  }

  private async evaluate(key: string, options: { network: boolean; manual?: boolean; signal?: AbortSignal }): Promise<EligibilityResult | null> {
    const facts = this.store.facts(key);
    if (!facts) return null;
    if (options.network) await this.keepDraftCurrent(key, options.signal);
    const global = this.store.settings();
    const settings = effectiveSettings(global, this.store.repoOverrides(facts.repo));
    const entry = this.store.queueEntry(key);
    const manual = options.manual ?? entry?.manual ?? false;
    const rounds = this.store.roundFacts(key);
    const reviews = this.store.githubReviews(key);
    const input: EligibilityInput = {
      now: this.now(),
      viewer: this.account.login ?? '',
      manual,
      running: this.current?.key === key || !!entry?.startedAt,
      incrementalEnabled: settings.incremental && !entry?.full,
      pull: { repo: facts.repo, author: facts.author, labels: facts.labels, draft: facts.draft, open: facts.open, headSha: facts.headSha },
      prefs: { ignored: facts.ignored, disabled: facts.disabled, skipSha: facts.skipSha, settledSha: facts.settledSha },
      sources: facts.sources.filter((s) => s !== 'manual'),
      discovery: global.discovery,
      repoEnabled: this.store.repoEnabled(facts.repo, global.repoScope),
      rounds,
      reviews,
      change: undefined,
      answeredAt: global.answerReplies ? facts.answeredAt : null,
    };
    const baseline = latestBaseline(reviews, rounds);
    const reference = latestReference(reviews, rounds);
    let result = evaluateEligibility(input);
    if (result.eligible && reference && reference.sha !== facts.headSha) {
      input.change = await this.snapshots.changeSince(facts, reference.sha, settings, options.network, options.signal);
      if (input.change !== undefined) result = evaluateEligibility(input);
    }
    const current = this.store.facts(key);
    if (options.signal?.aborted || !current || current.headSha !== facts.headSha || current.skipSha !== facts.skipSha || current.ignored !== facts.ignored || current.disabled !== facts.disabled) return null;
    if (current.provisional && !manual && result.eligible) result = { ...result, message: 'Aguardando confirmação de uma busca incompleta do GitHub.' };
    this.store.setEligibility(key, result, this.baselineRecord(baseline));
    this.syncQueue(current, result, this.store.queueEntry(key));
    return result;
  }

  private syncQueue(facts: PullFacts, result: EligibilityResult, entry: QueueEntry | null) {
    if (entry?.startedAt) return;
    if (!facts.open || facts.ignored) {
      if (entry) this.store.dequeue(facts.key);
      return;
    }
    if (result.eligible) {
      this.store.enqueue(facts.key, facts.headSha, {
        manual: entry?.manual,
        full: entry?.full,
        waitingAgent: entry?.waitingAgent,
        notBefore: entry?.manual || entry?.waitingAgent ? entry.notBefore : result.retryAt,
        note: result.retryAt && !entry?.manual ? (result.answers ? 'Resposta nova: esperando a conversa parar' : 'Nova tentativa depois de uma falha') : undefined,
      });
    } else if (entry && !entry.manual) {
      this.store.dequeue(facts.key);
      this.waiting.delete(facts.key);
    }
  }

  private async drain(auto: boolean) {
    let reviewed = 0;
    let autoAllowed = auto;
    const tried = new Set<string>();
    this.status = { ...this.status, limitUntil: null };
    while (!this.stopped && !this.clearing) {
      const settings = this.store.settings();
      const now = this.now().getTime();
      const entry = this.store
        .queueEntries()
        .find((e) => !e.startedAt && !tried.has(e.key) && (e.manual || autoAllowed) && (!e.notBefore || Date.parse(e.notBefore) <= now));
      if (!entry) break;
      if (settings.githubDisconnected) break;
      if (this.rounds.publication.busy(entry.key) || (!entry.manual && this.store.facts(entry.key)?.provisional)) {
        tried.add(entry.key);
        continue;
      }
      if (!entry.manual) {
        if (settings.paused || settings.githubDisconnected || !withinSchedule(settings.schedule, this.now())) {
          autoAllowed = false;
          continue;
        }
        const since = new Date(now - HOUR_MS);
        if (this.store.roundsSince(since) >= settings.maxReviewsPerHour) {
          const oldest = this.store.oldestRoundSince(since);
          const until = new Date((oldest ? Date.parse(oldest) : now) + HOUR_MS);
          this.status = { ...this.status, limitUntil: until.toISOString() };
          this.store.log('warn', `Limite de ${settings.maxReviewsPerHour} revisões por hora atingido. A fila continua às ${until.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`);
          autoAllowed = false;
          continue;
        }
      }
      tried.add(entry.key);
      if (await this.runEntry(entry)) reviewed++;
    }
    return reviewed;
  }

  private async runEntry(entry: QueueEntry) {
    const controller = new AbortController();
    this.preparing = { key: entry.key, controller };
    try {
      return await this.prepareEntry(entry, controller);
    } finally {
      this.preparing = undefined;
    }
  }

  private waitForAgent(key: string) {
    const retry = this.now().getTime() + QUEUE_RETRY_MS;
    const agents = this.agents.agentInfos().filter((a) => a.enabled);
    const cooldowns = agents.flatMap((a) => (a.cooldownUntil ? [Date.parse(a.cooldownUntil)] : []));
    const allPaused = agents.length > 0 && cooldowns.length === agents.length;
    const until = Math.min(...cooldowns, ...(allPaused ? [] : [retry]));
    const reason = !agents.length ? 'Nenhum agente ativo.'
      : cooldowns.length ? 'Agentes em pausa temporária.'
      : agents.some((a) => a.status === 'unauthenticated') ? 'É preciso entrar na conta de um agente.'
      : 'Verifique a instalação e o modelo em Agentes.';
    this.waiting.delete(key);
    this.store.waitForAgent(key, new Date(until), reason);
    this.changed();
  }

  private async prepareEntry(entry: QueueEntry, controller: AbortController) {
    const key = entry.key;
    const ref = { repo: entry.repo, number: entry.number };
    const { signal } = controller;
    const generation = this.generation(key);
    const cancelled = () => signal.aborted || this.stopped || this.clearing || this.store.settings().githubDisconnected || !this.store.queueEntry(key);
    const login = this.account.login ?? (await this.github.viewer());
    if (cancelled()) return false;
    let pull: PullRequest | null;
    try {
      pull = await this.refreshPull(ref, login, undefined, signal);
    } catch (error) {
      if (cancelled()) return false;
      if (isFatal(error)) throw error;
      this.store.setQueueWait(key, new Date(this.now().getTime() + QUEUE_RETRY_MS).toISOString(), `Falha ao consultar a PR: ${errorText(error)}`.slice(0, 300));
      return false;
    }
    if (!pull || cancelled()) return false;
    const result = await this.evaluate(key, { network: true, manual: entry.manual, signal });
    if (cancelled()) return false;
    if (!result) {
      this.store.log('info', `${key}: a PR mudou durante a preparação. O pedido continua na fila para o commit atual.`);
      return false;
    }
    if (!result.eligible) {
      this.store.dequeue(key);
      this.waiting.delete(key);
      this.store.log('info', `${key}: saiu da fila antes de começar (${result.message})`);
      return false;
    }
    if (!entry.manual && result.retryAt && Date.parse(result.retryAt) > this.now().getTime()) return false;
    const facts = this.store.facts(key)!;
    const overrides = this.store.repoOverrides(pull.repo);
    const settings = effectiveSettings(this.store.settings(), overrides);
    if (!this.agents.agentInfos().some((a) => a.available && settings.agents.some((s) => s.id === a.id && s.enabled))) {
      this.waitForAgent(key);
      return false;
    }
    let checks: CheckRun[] | null | undefined;
    if (settings.checks.enabled) {
      checks = await this.loadChecks(pull, settings, signal);
      if (cancelled()) return false;
      const pending = checks ? checkSummary(checks).pending : [];
      if (!entry.manual && !result.answers && settings.checks.waitPending && pending.length) {
        const now = this.now().getTime();
        const since = entry.checksSince && entry.headSha === pull.headSha ? Date.parse(entry.checksSince) : now;
        if (now - since < settings.checks.maxWaitMinutes * 60_000) {
          if (!entry.checksSince) this.store.log('info', `${key}: aguardando ${count(pending.length, 'check terminar', 'checks terminarem')} antes de revisar.`);
          const names = pending.map((c) => c.name);
          this.waiting.set(key, names);
          this.store.setQueueWait(key, new Date(now + CHECKS_RETRY_MS).toISOString(), `Aguardando ${count(pending.length, 'check', 'checks')}: ${names.slice(0, 5).join(', ')}`.slice(0, 300), new Date(since).toISOString());
          this.store.setEligibility(key, { code: 'waiting-checks', eligible: true, message: `Aguardando ${count(pending.length, 'check terminar', 'checks terminarem')} (até ${settings.checks.maxWaitMinutes} min).`, checkedAt: this.now().toISOString() }, this.baselineRecord(result.baseline));
          return false;
        }
      }
    }
    if (cancelled()) return false;
    const latest = this.store.settings();
    if (!entry.manual && (latest.paused || !withinSchedule(latest.schedule, this.now()) || !this.store.repoEnabled(pull.repo, latest.repoScope))) return false;
    this.waiting.delete(key);
    const own = pull.author.toLowerCase() === login.toLowerCase();
    this.preparing = undefined;
    this.current = { key, controller };
    this.store.markQueueStarted(key, true);
    let waitingAgent = false;
    let kept = false;
    try {
      const draft = entry.full ? null : this.draftToUpdate(key, pull.headSha, entry.manual, result.reference);
      const manual = entry.manual || draft?.trigger === 'manual';
      const plan = { manual, full: entry.full, baseline: result.baseline, incremental: result.incremental && !entry.full, draft, signal, login, generation };
      if (result.answers === 'only') await this.rounds.evaluateAnswers(pull, settings, own, checks, plan);
      else await this.rounds.review(pull, settings, own, overrides, checks, plan);
    } catch (error) {
      if (!(error instanceof AgentsUnavailable)) throw error;
      waitingAgent = true;
    } finally {
      this.current = undefined;
      const cancelledRound = this.store.roundFacts(key).at(-1)?.status === 'cancelled';
      kept = !waitingAgent && cancelledRound && (!signal.aborted || signal.reason === INTERRUPTED_BY_QUIT);
      if (waitingAgent) this.waitForAgent(key);
      else if (kept) this.store.markQueueStarted(key, false);
      else this.store.dequeue(key, true);
      if (facts) await this.evaluate(key, { network: false }).catch(() => undefined);
    }
    return !waitingAgent && !kept;
  }
}
