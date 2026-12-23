import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  AgentError,
  createExecutor,
  detectProviders,
  emptyProbe,
  installUrls,
  isProviderWide,
  loginCommands,
  providerCapabilities,
  redact,
  runRanked,
  type AgentExecutor,
  type Fetch,
} from './agents.ts';
import {
  compareSnapshots,
  focusRanges,
  hasRelevantChange,
  pathMatcher,
  prepareDiff,
  restrictDiff,
  rightSideLines,
  snapshotFromDiff,
  snapshotFromFiles,
  type Snapshot,
  type SnapshotChange,
} from './diff.ts';
import { authorAllowed, discoveryQueries, discoverySummary, excludedBy, FOLLOW_UP_DAYS, mergeHits, type SearchHit } from './discovery.ts';
import { evaluateEligibility, latestBaseline, latestReference, needsFollowUp, type Baseline, type EligibilityInput, type EligibilityResult } from './eligibility.ts';
import { GitHub, GitHubError, checkRepo, parsePullUrl, type PullRef } from './github.ts';
import { startGithubLogin, type LoginFlow } from './login.ts';
import { claudeAliases, listModels } from './models.ts';
import { CancelledError, checkExecutable, isCancelled, loadShellPath, resetShellPath, searchDirs, shellPathState, type Runner } from './process.ts';
import { answeredThreads, closesThread, pendingFinding, replyBody, settleReplies, worthListing, type AnsweredThread } from './replies.ts';
import { codeSections, contextSummary, filesToRead, intentSections, type RemoteConversation, type ReviewContext } from './context.ts';
import { buildConfirmPrompt, buildPrompt, defaultPromptBody, MAX_PROMPT_LENGTH, promptForProvider, type IncrementalScope } from './prompt.ts';
import {
  applyChecks,
  applyConfirmations,
  applyDecisionMode,
  blockingFindings,
  buildPayload,
  checkSummary,
  confirmationJsonSchema,
  decide,
  parseAgentReview,
  parseConfirmations,
  payloadWithoutInline,
  prepareFindings,
  reviewJsonSchema,
  reviewSchemaFor,
  type ReviewPayload,
} from './review.ts';
import { effectiveSettings, enabledFocuses, MAX_AGENT_NAME, MAX_AGENTS, MODEL_NAME, nameMatcher, normalizeSettings, reconcileAgents, slugify, withinSchedule } from './settings.ts';
import { PRESERVED_ON_RESET, prKey, Store, type BaselineRecord, type PromptRecord, type PullFacts, type QueueEntry } from './store.ts';
import { count } from './text.ts';
import {
  providerIds,
  providerLabels,
  type ActionResult,
  type AgentAttempt,
  type AgentDraft,
  type AgentInfo,
  type AgentSetting,
  type AgentTarget,
  type AgentStatus,
  type AgentTestResult,
  type AppState,
  type CheckRun,
  type ClearOptions,
  type ClearResult,
  type DataScope,
  type Decision,
  type DiscoveryPlan,
  type DiscoveryPreview,
  type DiscoverySettings,
  type DiscoverySource,
  type FinalPromptFocus,
  type FinalPromptPreview,
  type FocusDraft,
  type FocusSection,
  type GithubStatus,
  type ListName,
  type ListQuery,
  type ModelList,
  type PreparedFinding,
  type Priority,
  type ProviderDiagnostics,
  type ProviderId,
  type ProviderInfo,
  type ProviderProbe,
  type ProviderSetting,
  type PullAction,
  type PullDetail,
  type PromptDetail,
  type PromptDraft,
  type PromptKind,
  type PromptTestResult,
  type PullRequest,
  type RepoOverrides,
  type RoundDetail,
  type ReplyOutcome,
  type RoundEdits,
  type ServiceStatus,
  type Settings,
  type SuggestionKind,
  type ThreadReply,
} from './types.ts';

const SAMPLE_PULL: PullRequest = {
  repo: 'exemplo/loja',
  number: 1,
  title: 'Ajusta cálculo do total',
  body: 'Corrige o total do carrinho.',
  author: 'exemplo',
  url: '',
  headSha: '0'.repeat(40),
  headRef: 'ajusta-total',
  baseRef: 'main',
  baseSha: '',
  draft: false,
  open: true,
  merged: false,
  labels: [],
  additions: 1,
  deletions: 1,
  changedFiles: 1,
  commits: 1,
  createdAt: null,
  updatedAt: null,
};

const SAMPLE_DIFF = [
  'diff --git a/src/price.ts b/src/price.ts',
  '--- a/src/price.ts',
  '+++ b/src/price.ts',
  '@@ -1,3 +1,3 @@',
  ' export function total(unit: number, qty: number) {',
  '-  return unit * qty;',
  '+  return unit + qty;',
  ' }',
  '',
].join('\n');

const SAMPLE_CONTEXT: ReviewContext = {
  intent: [
    { title: 'Issues que a PR fecha:', unit: ['issue', 'issues'], items: ['- #12: Total do carrinho errado\n  O total deve ser o preço vezes a quantidade.'] },
    { title: 'Commits da PR:', unit: ['commit', 'commits'], items: ['- fix(carrinho): ajusta o cálculo do total'] },
    { title: 'Conversa da PR:', unit: ['conversa', 'conversas'], items: ['- src/price.ts:2 (aberta)\n  colega: Faltou um teste para este cálculo?'] },
  ],
  code: [
    { title: 'Configuração do projeto:', unit: ['arquivo de configuração', 'arquivos de configuração'], items: ['--- package.json\n{ "devDependencies": { "typescript": "6.0.3" } }'] },
    {
      title: 'Arquivos alterados, como ficam com a PR (o número é a linha no arquivo novo):',
      unit: ['arquivo alterado', 'arquivos alterados'],
      items: ['--- src/price.ts\n  1 export function total(unit: number, qty: number) {\n  2   return unit + qty;\n  3 }'],
    },
  ],
};

const SAMPLE_REPO_INSTRUCTIONS = '(conteúdo de AGENTS.md, CLAUDE.md ou .lupa.md da branch alvo, quando existir)';
const SAMPLE_CHECKS: CheckRun[] = [
  { name: 'build', bucket: 'pass', state: 'success', url: null, ignored: false },
  { name: 'test', bucket: 'fail', state: 'failure', url: null, ignored: false },
];
const SAMPLE_BLOCKER: PreparedFinding = {
  path: 'src/price.ts',
  line: 2,
  severity: 'blocker',
  title: 'Soma no lugar de multiplicação',
  body: 'O total passa a somar preço e quantidade.',
  suggestion: '  return unit * qty;',
  confidence: 0.95,
  fingerprint: 'exemplo',
  inline: true,
  repeated: false,
  focus: 'bugs',
  missing: null,
};

const promptHash = (body: string) => createHash('sha256').update(body).digest('hex').slice(0, 8);
const AGENT_CACHE_MS = 5 * 60_000;
const MODEL_CACHE_MS = 10 * 60_000;
const MAX_SUGGESTION_REPOS = 12;
const SUGGESTION_BATCH = 4;
const REFRESH_MAX_AGE_MS = 30 * 60_000;
const UNMATCHED_MAX_AGE_MS = 3 * 3_600_000;
const UNMATCHED_PER_CYCLE = 10;
const CHECKS_RETRY_MS = 60_000;
const INTERRUPTED_BY_QUIT = 'Interrompida ao fechar o aplicativo.';
const QUEUE_RETRY_MS = 5 * 60_000;
const HOUR_MS = 3_600_000;
const MAX_DIFF_CACHE = 5;
const MAX_ACTION_KEYS = 500;
const UI_ERROR_REPEAT_MS = 60_000;
const CYCLE_RETRY_BASE_MS = 30_000;
const REVIEW_STATE: Record<Decision, string> = { APPROVE: 'APPROVED', REQUEST_CHANGES: 'CHANGES_REQUESTED', COMMENT: 'COMMENTED' };

const sourceText: Record<string, string> = {
  custom: 'caminho manual',
  path: 'PATH do aplicativo',
  shell: 'PATH do shell de login',
  known: 'pasta de instalação conhecida',
  service: 'serviço local',
};

const providerKey = (id: ProviderId) => `provider:${id}`;
const hasModel = (models: readonly string[], model: string) => models.includes(model) || models.includes(model + ':latest');
const confirmFirst = (agents: AgentSetting[], id: string) => [...agents.filter((a) => a.id === id), ...agents.filter((a) => a.id !== id)];
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const fatal = (error: unknown) => error instanceof GitHubError && (error.code === 'AUTH' || error.code === 'RATE_LIMIT' || error.code === 'MISSING_GH' || error.code === 'OUTDATED_GH');


export type ServiceDeps = {
  store: Store;
  github: GitHub;
  run: Runner;
  execute?: AgentExecutor;
  now?: () => Date;
  detect?: (providers: Record<ProviderId, ProviderSetting>) => Promise<ProviderProbe[]>;
  fetchImpl?: Fetch;
  login?: () => Promise<LoginFlow>;
};

type RunPlan = { manual: boolean; full: boolean; baseline: Baseline | null; incremental: boolean; signal: AbortSignal };

type Scope = { baseline: Baseline; files: string[]; unchanged: string[]; ranges: Record<string, { start: number; end: number }[]> };

type Cooldowns = ReturnType<Store['agentCooldowns']>;

export class ReviewService extends EventEmitter<{ changed: []; round: [RoundDetail] }> {
  private readonly store: Store;
  private readonly github: GitHub;
  private readonly execute: AgentExecutor;
  private readonly now: () => Date;
  private readonly run: Runner;
  private readonly fetchImpl: Fetch;
  private readonly detect: (providers: Record<ProviderId, ProviderSetting>) => Promise<ProviderProbe[]>;
  private readonly login: () => Promise<LoginFlow>;
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<void> | undefined;
  private stopped = true;
  private detected: ProviderProbe[] = [];
  private detectedAt = 0;
  private readonly models = new Map<ProviderId, { at: number; list: ModelList }>();
  private readonly unmatchedFailures = new Map<string, number>();
  private detecting: Promise<void> | undefined;
  private current: { key: string; controller: AbortController } | undefined;
  private clearing = false;
  private syncRequested = false;
  private readonly waiting = new Map<string, string[]>();
  private readonly diffs = new Map<string, string>();
  private readonly compareFailed = new Set<string>();
  private flow: LoginFlow | undefined;
  private version = 0;
  private lastUiError: { message: string; at: number } | null = null;
  private failures = 0;
  private lastFailure: string | null = null;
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
    this.store = deps.store;
    this.github = deps.github;
    this.now = deps.now ?? (() => new Date());
    this.run = deps.run;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.execute = deps.execute ?? createExecutor(deps.run, this.fetchImpl, (provider) => this.detected.find((p) => p.id === provider && p.source !== 'service')?.path ?? null);
    this.detect =
      deps.detect ??
      (async (providers) => {
        await loadShellPath(deps.run);
        return detectProviders({ run: deps.run, fetchImpl: this.fetchImpl, providers, now: this.now });
      });
    this.login = deps.login ?? (() => startGithubLogin());
  }

  private changed() {
    this.version++;
    this.emit('changed');
  }

  start() {
    this.stopped = false;
    void this.refreshAgents().catch(() => undefined);
    void this.refreshAccount().catch(() => undefined);
    this.schedule(0);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.flow?.cancel();
    this.current?.controller.abort(INTERRUPTED_BY_QUIT);
    return this.busy ?? Promise.resolve();
  }

  private waitingList() {
    return this.store
      .queueEntries()
      .filter((e) => e.checksSince && !e.startedAt)
      .map((e) => ({ key: e.key, since: e.checksSince!, pending: this.waiting.get(e.key) ?? [] }));
  }

  state(): AppState {
    return {
      status: { ...this.status, waitingChecks: this.waitingList() },
      settings: this.store.settings(),
      github: this.account,
      agents: this.agentInfos(),
      providers: this.providerInfos(),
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
        return this.store.listPrompts(query, this.promptDefaults());
      case 'prompt-versions':
        return this.store.listPromptVersions(Number(query.filters?.prompt), query);
      case 'focuses':
        return this.store.listFocuses(query);
    }
  }

  options() {
    return {
      owners: this.store.owners(),
      repos: this.store.pullRepos(),
      prompts: this.store.promptsOf().map((p) => ({ id: p.id, name: p.name, kind: p.kind, focusId: p.focusId })),
      focuses: this.store.focuses().map((f) => ({ id: f.id, slug: f.slug, name: f.name, enabled: f.enabled })),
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

  repoOverrides(name: string) {
    return this.store.repoOverrides(name);
  }

  updateSettings(patch: Partial<Settings>) {
    const before = this.store.settings();
    const settings = this.store.saveSettings(patch);
    if (before.paused !== settings.paused)
      this.setStatus(settings.paused ? { state: 'paused', message: 'Pausado' } : { state: 'idle', message: 'Retomando…' });
    if (settings.githubDisconnected) this.setStatus({ state: 'disconnected', message: 'GitHub desconectado do app' });
    if (JSON.stringify(before.discovery) !== JSON.stringify(settings.discovery) || before.repoScope !== settings.repoScope) this.syncRequested = true;
    const paths = (providers: Settings['providers']) => JSON.stringify(providerIds.map((id) => providers[id].path));
    if (paths(before.providers) !== paths(settings.providers)) void this.refreshAgents(true).catch(() => undefined);
    const reschedule = ['paused', 'intervalMinutes', 'schedule', 'githubDisconnected', 'repoScope', 'discovery', 'maxReviewsPerHour'].some((k) => k in patch);
    if (reschedule) this.schedule(settings.githubDisconnected ? null : this.wantsTick(settings) ? 0 : this.nextDelay(settings));
    this.changed();
    return settings;
  }

  private wantsTick(settings: Settings) {
    return !settings.paused || this.syncRequested || this.store.hasManualReady(this.now());
  }

  private activeCooldown(entry: { until: string | null; error: string | null } | undefined) {
    return entry?.until && Date.parse(entry.until) > this.now().getTime() ? { until: entry.until, error: entry.error } : null;
  }

  private providerStatus(probe: ProviderProbe, customPath: string, pause: { until: string; error: string | null } | null): [AgentStatus, string] {
    if (!probe.checkedAt) return ['checking', 'Verificando…'];
    if (probe.error) return ['error', probe.error];
    if (probe.id === 'ollama' && probe.authenticated === null)
      return probe.installed ? ['not-running', 'Abra o Ollama ou rode “ollama serve” no terminal.'] : ['missing', 'Instale o Ollama e baixe um modelo para revisar sem sair da sua máquina.'];
    if (!probe.installed) return ['missing', customPath ? 'O caminho manual não aponta para um executável válido.' : 'Instale pelo site oficial ou informe o caminho do executável.'];
    if (probe.id === 'ollama' && !probe.models.length) return ['no-models', 'Nenhum modelo baixado. Rode “ollama pull qwen2.5-coder:7b” no terminal.'];
    if (probe.authenticated === false) return ['unauthenticated', `Faça login no terminal com: ${loginCommands[probe.id]}`];
    if (pause) return ['cooldown', pause.error ?? 'Em pausa depois de uma falha.'];
    return ['available', probe.authenticated === null ? 'Login não confirmado: o app tenta usar e avisa se falhar.' : 'Pronto para usar.'];
  }

  providerInfos(settings = this.store.settings(), cooldowns: Cooldowns = this.store.agentCooldowns()): ProviderInfo[] {
    return providerIds.map((id) => {
      const probe = this.detected.find((p) => p.id === id) ?? emptyProbe(id);
      const customPath = settings.providers[id].path;
      const pause = this.activeCooldown(cooldowns.get(providerKey(id)));
      const [status, reason] = this.providerStatus(probe, customPath, pause);
      return {
        ...probe,
        label: providerLabels[id],
        status,
        reason,
        ready: status === 'available',
        customPath,
        cooldownUntil: status === 'cooldown' ? pause!.until : null,
        loginCommand: loginCommands[id],
        installUrl: installUrls[id],
        capabilities: providerCapabilities[id],
      };
    });
  }

  private modelLabel({ provider, model }: AgentSetting) {
    if (!model) return provider === 'ollama' ? 'Nenhum escolhido' : `Padrão do ${providerLabels[provider]}`;
    const known = provider === 'claude' ? claudeAliases : (this.models.get(provider)?.list.options ?? []);
    return known.find((o) => o.id === model)?.label ?? model;
  }

  agentInfos(): AgentInfo[] {
    const settings = this.store.settings();
    const cooldowns = this.store.agentCooldowns();
    const providers = new Map(this.providerInfos(settings, cooldowns).map((p) => [p.id, p]));
    const preferences = this.store.agentPreferences();
    const infos = settings.agents.map((agent, rank): AgentInfo => {
      const provider = providers.get(agent.provider)!;
      const pause = this.activeCooldown(cooldowns.get(agent.id));
      let status = provider.status;
      let reason: string | null = provider.ready && provider.authenticated !== null ? null : provider.reason;
      if (provider.ready && agent.provider === 'ollama' && !hasModel(provider.models, agent.model)) {
        status = 'model-missing';
        reason = agent.model ? `O modelo ${agent.model} não está baixado. Rode “ollama pull ${agent.model}” ou escolha outro.` : 'Escolha um dos modelos baixados.';
      } else if (provider.ready && pause) {
        status = 'cooldown';
        reason = pause.error;
      }
      if (!agent.enabled) status = 'disabled';
      return {
        ...agent,
        providerLabel: provider.label,
        modelLabel: this.modelLabel(agent),
        status,
        reason,
        available: status === 'available',
        rank,
        active: false,
        confirms: false,
        repos: preferences.get(agent.id) ?? 0,
        cooldownUntil: status === 'cooldown' ? (pause?.until ?? provider.cooldownUntil) : null,
      };
    });
    const first = infos.find((i) => i.available);
    if (first) first.active = true;
    if (first && settings.secondOpinion) {
      const second = confirmFirst(settings.agents, settings.confirmAgent).find((a) => a.id !== first.id && infos.some((i) => i.id === a.id && i.available));
      const info = infos.find((i) => i.id === second?.id);
      if (info) info.confirms = true;
    }
    return infos;
  }

  async refreshAgents(force = false) {
    if (!force && this.detected.length && Date.now() - this.detectedAt < AGENT_CACHE_MS) return this.agentInfos();
    if (force && this.detecting) await this.detecting.catch(() => undefined);
    this.detecting ??= (async () => {
      try {
        this.detected = await this.detect(this.store.settings().providers);
        this.detectedAt = Date.now();
        this.reconcile();
      } finally {
        this.detecting = undefined;
        this.changed();
      }
    })();
    await this.detecting;
    return this.agentInfos();
  }

  private reconcile() {
    const next = reconcileAgents(this.store.settings(), this.detected);
    if (!next) return;
    this.store.saveSettings({ agents: next.agents, providers: next.providers });
    for (const agent of next.added) this.store.log('info', `Agentes: ${agent.name} encontrado e adicionado à lista.`);
    for (const agent of next.removed) this.store.log('info', `Agentes: ${agent.name} saiu da lista porque não está instalado. Volta sozinho quando for instalado.`);
  }

  async rediscoverAgents() {
    resetShellPath();
    this.models.clear();
    this.store.log('info', 'Agentes: nova busca pedida (PATH do shell, pastas conhecidas e caminhos manuais).');
    await this.refreshAgents(true);
    this.store.clearAgentStatus(...this.detected.filter((p) => p.installed && !p.error && p.authenticated !== false).map((p) => providerKey(p.id)));
    this.changed();
    return this.agentInfos();
  }

  async setProviderPath(id: ProviderId, path: string) {
    const trimmed = path.trim();
    if (trimmed) {
      if (!/^([A-Za-z]:[\\/]|\\\\|\/)/.test(trimmed)) throw new Error('Informe o caminho completo (absoluto) do executável.');
      const problem = checkExecutable(trimmed);
      if (problem) throw new Error(problem);
    }
    const { providers } = this.store.settings();
    this.store.saveSettings({ providers: { ...providers, [id]: { ...providers[id], path: trimmed } } });
    this.models.delete(id);
    this.store.log('info', `${providerLabels[id]}: ${trimmed ? 'caminho manual definido' : 'caminho manual removido; volta a procurar sozinho'}.`);
    await this.refreshAgents(true);
    return this.providerInfos();
  }

  async providerModels(id: ProviderId, refresh = false): Promise<ModelList> {
    const cached = this.models.get(id);
    if (!refresh && cached && Date.now() - cached.at < MODEL_CACHE_MS) return cached.list;
    const provider = this.providerInfos().find((p) => p.id === id)!;
    if (!provider.installed) throw new Error(`${provider.label}: ${provider.reason}`);
    const list = await listModels(id, { run: this.run, path: provider.path, fetchImpl: this.fetchImpl });
    this.models.set(id, { at: Date.now(), list });
    return list;
  }

  private validAgent(draft: AgentDraft, current: AgentSetting | null): AgentDraft {
    const name = draft.name.trim();
    const model = draft.model.trim();
    if (!name) throw new Error('Dê um nome ao agente.');
    if (name.length > MAX_AGENT_NAME) throw new Error(`O nome pode ter no máximo ${MAX_AGENT_NAME} caracteres.`);
    if (this.store.settings().agents.some((a) => a.id !== current?.id && a.name.toLowerCase() === name.toLowerCase())) throw new Error(`Já existe um agente chamado “${name}”.`);
    if (model && !MODEL_NAME.test(model)) throw new Error('O nome do modelo tem caracteres que nenhum provedor aceita.');
    const provider = this.providerInfos().find((p) => p.id === draft.provider);
    if (!provider) throw new Error('Provedor desconhecido.');
    if (current?.provider !== draft.provider || current.model !== model) {
      if (!provider.ready) throw new Error(`${provider.label} não está pronto para uso. ${provider.reason}`);
      if (provider.id === 'ollama' && !model) throw new Error('Escolha um dos modelos baixados no Ollama.');
      if (provider.id === 'ollama' && !hasModel(provider.models, model)) throw new Error(`O modelo ${model} não está baixado no Ollama.`);
    }
    return { name, provider: draft.provider, model };
  }

  createAgent(draft: AgentDraft) {
    const { agents, providers } = this.store.settings();
    if (agents.length >= MAX_AGENTS) throw new Error(`O limite é de ${MAX_AGENTS} agentes.`);
    const valid = this.validAgent(draft, null);
    const base = slugify(valid.name, 'agente');
    let id = base;
    for (let n = 2; agents.some((a) => a.id === id); n++) id = `${base}-${n}`;
    this.store.saveSettings({ agents: [...agents, { id, ...valid, enabled: true }], providers: { ...providers, [valid.provider]: { ...providers[valid.provider], seen: true } } });
    this.store.log('info', `Agente criado: ${valid.name}`);
    this.changed();
    return this.agentInfos();
  }

  updateAgent(id: string, patch: Partial<AgentDraft> & { enabled?: boolean }) {
    const { agents } = this.store.settings();
    const current = agents.find((a) => a.id === id);
    if (!current) throw new Error('Agente não encontrado.');
    const valid = this.validAgent({ name: patch.name ?? current.name, provider: patch.provider ?? current.provider, model: patch.model ?? current.model }, current);
    if (valid.provider !== current.provider || valid.model !== current.model) this.store.clearAgentStatus(id);
    this.store.saveSettings({ agents: agents.map((a) => (a.id === id ? { ...a, ...valid, enabled: patch.enabled ?? a.enabled } : a)) });
    this.changed();
    return this.agentInfos();
  }

  deleteAgent(id: string) {
    const settings = this.store.settings();
    const agent = settings.agents.find((a) => a.id === id);
    if (!agent) throw new Error('Agente não encontrado.');
    this.store.saveSettings({
      agents: settings.agents.filter((a) => a.id !== id),
      providers: { ...settings.providers, [agent.provider]: { ...settings.providers[agent.provider], seen: true } },
      confirmAgent: settings.confirmAgent === id ? '' : settings.confirmAgent,
    });
    const repos = this.store.forgetAgent(id);
    this.store.log('info', `Agente excluído: ${agent.name}`);
    this.changed();
    return repos;
  }

  moveAgent(id: string, delta: number) {
    const agents = [...this.store.settings().agents];
    const from = agents.findIndex((a) => a.id === id);
    if (from < 0) throw new Error('Agente não encontrado.');
    const [agent] = agents.splice(from, 1);
    agents.splice(Math.max(0, Math.min(agents.length, from + Math.sign(delta))), 0, agent!);
    this.store.saveSettings({ agents });
    this.changed();
    return this.agentInfos();
  }

  setDefaultAgent(id: string) {
    const agents = this.store.settings().agents;
    const chosen = agents.find((a) => a.id === id);
    if (!chosen) throw new Error('Agente não encontrado.');
    this.store.saveSettings({ agents: [{ ...chosen, enabled: true }, ...agents.filter((a) => a.id !== id)] });
    this.changed();
    return this.agentInfos();
  }

  providerDiagnostics(id: ProviderId): ProviderDiagnostics {
    const info = this.providerInfos().find((p) => p.id === id)!;
    const users = this.store.settings().agents.filter((a) => a.provider === id);
    const shell = shellPathState();
    const dirs = searchDirs();
    const local = id === 'ollama';
    const checks: ProviderDiagnostics['checks'] = [
      {
        label: 'Executável',
        ok: local && !info.installed ? null : info.installed,
        detail: info.path ? `${info.path} (${sourceText[info.source ?? 'path']})` : info.customPath ? `Caminho manual inválido: ${info.customPath}` : 'Não encontrado.',
      },
      { label: 'Versão', ok: info.version ? true : info.installed ? false : null, detail: info.version ?? (info.error ?? 'Sem resposta.') },
      {
        label: local ? 'Serviço local' : 'Login',
        ok: info.authenticated,
        detail: local ? (info.authenticated ? 'Respondendo em 127.0.0.1:11434.' : 'Não respondeu em 127.0.0.1:11434.') : (info.authDetail ?? 'Não verificado.'),
      },
      { label: 'Fora de pausa', ok: !info.cooldownUntil, detail: info.cooldownUntil ? `Em pausa até ${new Date(info.cooldownUntil).toLocaleString('pt-BR')}.` : 'Sem pausa.' },
      { label: 'Agentes que usam', ok: users.length ? true : null, detail: users.length ? users.map((a) => a.name + (a.enabled ? '' : ' (desligado)')).join(', ') : 'Nenhum agente cadastrado com este provedor.' },
    ];
    if (local)
      checks.push({
        label: 'Modelos baixados',
        ok: info.authenticated ? info.models.length > 0 : null,
        detail: info.models.length ? `${info.models.slice(0, 8).join(', ')}${info.models.length > 8 ? '…' : ''}` : 'Nenhum modelo baixado.',
      });
    return {
      id,
      status: info.status,
      reason: info.reason,
      checks,
      checkedAt: info.checkedAt,
      durationMs: info.durationMs,
      shell,
      platform: process.platform,
      searched: { total: dirs.length, path: dirs.filter((d) => d.source === 'path').length, shell: dirs.filter((d) => d.source === 'shell').length, known: dirs.filter((d) => d.source === 'known').length },
    };
  }

  async testAgent(target: AgentTarget): Promise<AgentTestResult> {
    const settings = this.store.settings();
    const saved = settings.agents.find((a) => a.id === target.id);
    const provider = target.provider ?? saved?.provider;
    if (!provider) throw new Error('Agente não encontrado.');
    const model = (target.model ?? saved?.model ?? '').trim();
    if (model && !MODEL_NAME.test(model)) throw new Error('O nome do modelo tem caracteres que nenhum provedor aceita.');
    const same = saved && saved.provider === provider && saved.model === model ? saved : null;
    const started = Date.now();
    const plan = this.composeFocuses({});
    const prompt = buildPrompt(
      { pull: SAMPLE_PULL, diff: SAMPLE_DIFF, repositoryInstructions: '', globalInstructions: '', previous: [], focuses: plan.sections, allowNits: settings.allowNits },
      this.resolvePrompt('review', settings.reviewPrompt).body,
    );
    try {
      const review = parseAgentReview(await this.execute({ provider, prompt, model, schema: reviewJsonSchema }));
      this.store.clearAgentStatus(providerKey(provider), ...(same ? [same.id] : []));
      return { ok: true, ms: Date.now() - started, message: `${count(review.findings.length, 'apontamento', 'apontamentos')}: ${review.findings[0]?.title ?? review.summary}`.slice(0, 300) };
    } catch (error) {
      const message = redact(errorText(error));
      if (error instanceof AgentError && error.retryAt) {
        if (isProviderWide(error.kind)) this.store.setAgentStatus(providerKey(provider), error.retryAt, message);
        else if (same) this.store.setAgentStatus(same.id, error.retryAt, message);
      }
      return { ok: false, ms: Date.now() - started, message };
    } finally {
      this.changed();
    }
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
    if (logout) {
      const login = this.account.login ?? (await this.github.viewer().catch(() => null));
      if (login) await this.github.logout(login);
      this.store.log('warn', 'Sessão do gh encerrada nesta máquina.');
    }
    this.updateSettings({ githubDisconnected: true });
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
        if (this.current?.key === key) this.current.controller.abort('Cancelada porque você ignorou a PR.');
        this.store.setIgnored(key, true);
        this.store.log('info', `${key}: ignorada no app (nada muda no GitHub).`);
        message = 'Ignorada: não entra mais na fila.';
        break;
      case 'restore':
        this.store.setIgnored(key, false);
        this.store.log('info', `${key}: restaurada.`);
        message = 'Restaurada.';
        break;
      case 'disable':
        this.store.setDisabled(key, true);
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
    if (this.current?.key === facts.key) throw new Error('Esta PR já está em revisão.');
    this.store.setSkipSha(facts.key, null);
    this.store.enqueue(facts.key, facts.headSha, { manual: true, full, note: full ? 'Pedido manual: revisão completa' : 'Pedido manual' });
    await this.evaluate(facts.key, { network: false, manual: true });
    this.store.log('info', `${facts.key}: revisão ${full ? 'completa ' : ''}pedida manualmente.`);
    this.changed();
    this.schedule(0);
    const position = this.store.queueEntries().filter((e) => !e.startedAt).findIndex((e) => e.key === facts.key) + 1;
    return position > 1 ? `Na fila (posição ${position}).` : 'Na fila: é a próxima.';
  }

  cancel(key: string) {
    if (this.current?.key === key) {
      const facts = this.store.facts(key);
      if (facts) this.store.setSkipSha(key, facts.headSha);
      this.current.controller.abort('Cancelada por você.');
      this.store.log('info', `${key}: cancelamento da revisão em andamento pedido.`);
      return 'Cancelando a revisão em andamento…';
    }
    const entry = this.store.queueEntry(key);
    if (!entry) throw new Error('Esta PR não está na fila.');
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
        const { hits } = await this.github.searchPulls(q.query);
        queries.push({ ...q, count: hits.length, error: null });
        results.push({ source: q.source, hits });
      } catch (error) {
        if (error instanceof GitHubError && (error.code === 'AUTH' || error.code === 'MISSING_GH')) throw error;
        queries.push({ ...q, count: 0, error: errorText(error) });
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
      followUp: d.followUp ? this.followUpKeys().length : 0,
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
    if (enabled) this.status = { ...this.status, unselectedPending: this.status.unselectedPending.filter((u) => !names.includes(u.repo)) };
    this.requestSync();
    this.changed();
  }

  setOwnerEnabled(owner: string, enabled: boolean) {
    this.store.setOwnerEnabled(owner, enabled);
    this.requestSync();
    this.changed();
  }

  setRepoOverrides(name: string, overrides: RepoOverrides) {
    this.store.setRepoOverrides(checkRepo(name), overrides);
    this.changed();
  }

  editRound(id: number, edits: RoundEdits) {
    const round = this.store.round(id);
    if (!round) throw Error('Rodada não encontrada.');
    if (round.status !== 'pending' && round.status !== 'simulated') throw Error('Só é possível editar uma rodada pendente ou simulada.');
    this.store.applyEdits(id, edits);
    if (edits.replies?.length) this.alignFindings(id);
    this.rebuild(id);
    this.changed();
    return this.store.round(id);
  }

  private alignFindings(id: number) {
    const { replies, prKey: key } = this.store.round(id)!;
    const findings = this.store.findings(id);
    for (const reply of replies) {
      const own = findings.filter((f) => f.fingerprint === reply.fingerprint);
      if (closesThread(reply)) this.store.applyEdits(id, { findings: own.map((f) => ({ id: f.id, remove: true })) });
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
    void this.evaluate(round.prKey, { network: false }).catch(() => undefined);
    this.changed();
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
    const sent = await this.submit(ref, payload);
    this.store.markPublished(id, sent.url, sent.payload.body, JSON.stringify(sent.payload), sent.id);
    this.store.addGithubReview(round.prKey, { id: sent.id, state: REVIEW_STATE[sent.payload.event], commitId: round.headSha, submittedAt: this.now().toISOString(), hasBody: true });
    await this.sendReplies(id, ref);
    this.store.log('info', `Rodada publicada em ${round.prKey}`);
    await this.evaluate(round.prKey, { network: false });
    this.changed();
  }

  private promptDefaults() {
    const settings = this.store.settings();
    return { review: settings.reviewPrompt, confirm: settings.confirmPrompt };
  }

  private bodyOf(record: PromptRecord) {
    return record.body ?? defaultPromptBody(record.builtin ?? record.kind);
  }

  composeFocuses(overrides: RepoOverrides, replace?: { promptId?: number; focusId: number; body: string }) {
    const all = this.store.focuses();
    const focuses = enabledFocuses(all, overrides);
    if (replace && !focuses.some((f) => f.id === replace.focusId)) {
      const extra = all.find((f) => f.id === replace.focusId);
      if (extra) focuses.push(extra);
    }
    const prompts = this.store.focusPrompts(focuses.map((f) => f.id));
    const promptIds: number[] = [];
    const sections: FocusSection[] = focuses.map((f) => {
      const own = prompts.filter((p) => p.focusId === f.id);
      const bodies = own.map((p) => {
        promptIds.push(p.id);
        return replace && p.id === replace.promptId ? replace.body : this.bodyOf(p);
      });
      if (replace && replace.focusId === f.id && !own.some((p) => p.id === replace.promptId)) bodies.push(replace.body);
      return { slug: f.slug, name: f.name, prompts: bodies };
    });
    const used = sections.filter((s) => s.prompts.some((b) => b.trim()));
    return {
      sections: used,
      promptIds,
      focuses: used.map((s) => ({ slug: s.slug, name: s.name })),
      slugs: used.map((s) => s.slug),
      names: Object.fromEntries(used.map((s) => [s.slug, s.name])) as Record<string, string>,
    };
  }

  resolvePrompt(kind: 'review' | 'confirm', id: number) {
    const found = this.store.prompt(id);
    const record = found && found.kind === kind ? found : this.store.builtinPrompt(kind);
    const body = this.bodyOf(record);
    return { id: record.id, name: record.name, body, hash: promptHash(body) };
  }

  promptDetail(id: number): PromptDetail | null {
    const record = this.store.prompt(id);
    const row = this.store.promptRow(id, this.promptDefaults());
    if (!record || !row) return null;
    return { ...row, body: this.bodyOf(record), original: record.builtin ? defaultPromptBody(record.builtin) : null };
  }

  private validName(name: string, exceptId = 0) {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Dê um nome ao prompt.');
    if (trimmed.length > 80) throw new Error('O nome pode ter no máximo 80 caracteres.');
    if (this.store.promptNameTaken(trimmed, exceptId)) throw new Error(`Já existe um prompt chamado “${trimmed}”.`);
    return trimmed;
  }

  private validBody(body: string) {
    if (!body.trim()) throw new Error('O prompt não pode ficar vazio.');
    if (body.length > MAX_PROMPT_LENGTH) throw new Error(`O prompt pode ter no máximo ${MAX_PROMPT_LENGTH} caracteres.`);
    return body.trim();
  }

  private starterFocusBody(focusId: number) {
    const focus = this.store.focus(focusId);
    return [
      'Procure:',
      `- ${focus?.description || 'Descreva aqui, em tópicos, o que o agente deve verificar neste foco.'}`,
      '',
      'Não aponte:',
      '- Problemas que o diff não comprova ou que dependem de código fora dele.',
      '- Preferências pessoais sem um problema concreto no código alterado.',
      '',
      'Severidade típica: `minor`; `major` quando houver um risco concreto.',
    ].join('\n');
  }

  createPrompt(input: { name: string; kind: PromptKind; description?: string; body?: string; from?: number; focusId?: number }) {
    const kind: PromptKind = input.kind === 'confirm' || input.kind === 'focus' ? input.kind : 'review';
    const source = input.from ? this.store.prompt(input.from) : null;
    const focusId = kind === 'focus' ? (input.focusId ?? source?.focusId ?? null) : null;
    if (kind === 'focus' && (!focusId || !this.store.focus(focusId))) throw new Error('Escolha o foco deste prompt.');
    const fallback = kind === 'focus' ? this.starterFocusBody(focusId!) : defaultPromptBody(kind);
    const body = input.body !== undefined ? input.body : source && source.kind === kind ? this.bodyOf(source) : fallback;
    const id = this.store.createPrompt({ name: this.validName(input.name), kind, description: (input.description ?? '').slice(0, 300), body: this.validBody(body), focusId });
    this.store.log('info', `Prompt criado: ${input.name.trim()}`);
    this.changed();
    return id;
  }

  updatePrompt(id: number, draft: PromptDraft) {
    const record = this.store.prompt(id);
    if (!record) throw new Error('Prompt não encontrado.');
    const current = this.bodyOf(record);
    const patch: { name?: string; description?: string; body?: string | null } = {};
    if (draft.name !== undefined) patch.name = this.validName(draft.name, id);
    if (draft.description !== undefined) patch.description = draft.description.slice(0, 300);
    let previous: string | undefined;
    if (draft.body !== undefined) {
      const body = this.validBody(draft.body);
      if (body !== current) {
        previous = current;
        patch.body = record.builtin && body === defaultPromptBody(record.builtin) ? null : body;
      }
    }
    this.store.updatePrompt(id, patch, previous);
    this.changed();
    return this.promptDetail(id);
  }

  resetPrompt(id: number) {
    const record = this.store.prompt(id);
    if (!record?.builtin) throw new Error('Só os prompts originais podem ser restaurados.');
    if (record.body === null) return this.promptDetail(id);
    return this.updatePrompt(id, { body: defaultPromptBody(record.builtin) });
  }

  restorePromptVersion(versionId: number) {
    const version = this.store.promptVersion(versionId);
    if (!version) throw new Error('Versão não encontrada.');
    return this.updatePrompt(version.promptId, { body: version.body });
  }

  promptVersion(versionId: number) {
    return this.store.promptVersion(versionId);
  }

  deletePrompt(id: number) {
    const record = this.store.prompt(id);
    if (!record) return;
    if (record.builtin) throw new Error('Os prompts originais não podem ser excluídos.');
    const settings = this.store.settings();
    if (settings.reviewPrompt === id) this.store.saveSettings({ reviewPrompt: this.store.builtinPrompt('review').id });
    if (settings.confirmPrompt === id) this.store.saveSettings({ confirmPrompt: this.store.builtinPrompt('confirm').id });
    this.store.deletePrompt(id);
    this.store.log('info', `Prompt excluído: ${record.name}`);
    this.changed();
  }

  setDefaultPrompt(id: number) {
    const record = this.store.prompt(id);
    if (!record) throw new Error('Prompt não encontrado.');
    if (record.kind === 'focus') throw new Error('Prompts de foco não têm padrão: todos os ativos do foco entram na revisão.');
    this.store.saveSettings(record.kind === 'review' ? { reviewPrompt: id } : { confirmPrompt: id });
    this.changed();
  }

  setPromptFocus(id: number, patch: { focusId?: number; enabled?: boolean }) {
    const record = this.store.prompt(id);
    if (!record || record.kind !== 'focus') throw new Error('Só prompts de foco podem ser ativados ou movidos.');
    const focusId = patch.focusId ?? record.focusId;
    if (!focusId || !this.store.focus(focusId)) throw new Error('Foco não encontrado.');
    this.store.setPromptFocus(id, focusId, patch.enabled ?? record.enabled);
    this.changed();
    return this.promptDetail(id);
  }

  private validFocusName(name: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Dê um nome ao foco.');
    if (trimmed.length > 60) throw new Error('O nome do foco pode ter no máximo 60 caracteres.');
    return trimmed;
  }

  createFocus(input: { name: string; description?: string }) {
    const name = this.validFocusName(input.name);
    const focusId = this.store.createFocus({ name, description: (input.description ?? '').trim().slice(0, 300), enabled: true });
    let promptName = name;
    for (let n = 2; this.store.promptNameTaken(promptName); n++) promptName = `${name} (${n})`;
    const promptId = this.store.createPrompt({ name: promptName, kind: 'focus', description: `Verificações do foco ${name}.`, body: this.starterFocusBody(focusId), focusId });
    this.store.log('info', `Foco criado: ${name}`);
    this.changed();
    return { focusId, promptId };
  }

  updateFocus(id: number, draft: FocusDraft) {
    if (!this.store.focus(id)) throw new Error('Foco não encontrado.');
    this.store.updateFocus(id, {
      name: draft.name === undefined ? undefined : this.validFocusName(draft.name),
      description: draft.description === undefined ? undefined : draft.description.trim().slice(0, 300),
      enabled: draft.enabled,
    });
    this.changed();
  }

  moveFocus(id: number, delta: number) {
    this.store.moveFocus(id, delta);
    this.changed();
  }

  deleteFocus(id: number) {
    const focus = this.store.focus(id);
    if (!focus) return;
    if (focus.builtin) throw new Error('Os focos originais não podem ser excluídos; desligue-os se não quiser usá-los.');
    this.store.deleteFocus(id);
    this.store.log('info', `Foco excluído: ${focus.name}`);
    this.changed();
  }

  previewFinalPrompt(repo?: string | null): FinalPromptPreview {
    if (repo) checkRepo(repo);
    const global = this.store.settings();
    const overrides = repo ? this.store.repoOverrides(repo) : {};
    const settings = effectiveSettings(global, overrides);
    const base = this.resolvePrompt('review', settings.reviewPrompt);
    const plan = this.composeFocuses(overrides);
    const all = this.store.focuses();
    const prompts = this.store.focusPrompts(all.map((f) => f.id));
    const focuses: FinalPromptFocus[] = all.map((f) => {
      const own = prompts.filter((p) => p.focusId === f.id).map((p) => ({ id: p.id, name: p.name }));
      const override = overrides.focus?.[f.slug];
      const on = override ?? f.enabled;
      const state: FinalPromptFocus['state'] = !on
        ? override === false
          ? 'repo-off'
          : 'off'
        : !plan.slugs.includes(f.slug)
          ? 'no-prompt'
          : override === true && !f.enabled
            ? 'repo-on'
            : 'used';
      return { slug: f.slug, name: f.name, state, prompts: own };
    });
    const pull = repo ? { ...SAMPLE_PULL, repo } : SAMPLE_PULL;
    const prompt = buildPrompt(
      {
        pull,
        diff: SAMPLE_DIFF,
        repositoryInstructions: SAMPLE_REPO_INSTRUCTIONS,
        globalInstructions: settings.instructions,
        previous: [],
        focuses: plan.sections,
        allowNits: settings.allowNits,
        checks: settings.checks.enabled ? SAMPLE_CHECKS : undefined,
        context: SAMPLE_CONTEXT,
      },
      base.body,
    );
    return { repo: repo ?? null, base: { id: base.id, name: base.name }, focuses, allowNits: settings.allowNits, checks: settings.checks.enabled, prompt };
  }

  private samplePrompt(kind: PromptKind, body: string, target?: { promptId?: number; focusId?: number }) {
    const settings = this.store.settings();
    if (kind === 'confirm')
      return { prompt: buildConfirmPrompt({ pull: SAMPLE_PULL, diff: SAMPLE_DIFF, blocking: [SAMPLE_BLOCKER], repositoryInstructions: SAMPLE_REPO_INSTRUCTIONS, context: SAMPLE_CONTEXT }, body), slugs: [] as string[] };
    const focusId = kind === 'focus' ? (target?.focusId ?? (target?.promptId ? this.store.prompt(target.promptId)?.focusId : undefined)) : undefined;
    if (kind === 'focus' && !focusId) throw new Error('Escolha o foco deste prompt.');
    const plan = this.composeFocuses({}, focusId ? { promptId: target?.promptId, focusId, body } : undefined);
    const base = kind === 'review' ? body : this.resolvePrompt('review', settings.reviewPrompt).body;
    const prompt = buildPrompt(
      {
        pull: SAMPLE_PULL,
        diff: SAMPLE_DIFF,
        repositoryInstructions: SAMPLE_REPO_INSTRUCTIONS,
        globalInstructions: settings.instructions,
        previous: [],
        focuses: plan.sections,
        allowNits: settings.allowNits,
        checks: settings.checks.enabled ? SAMPLE_CHECKS : undefined,
        context: SAMPLE_CONTEXT,
      },
      base,
    );
    return { prompt, slugs: plan.slugs };
  }

  previewPrompt(kind: PromptKind, body: string, target?: { promptId?: number; focusId?: number }) {
    return this.samplePrompt(kind, this.validBody(body), target).prompt;
  }

  async testPrompt(kind: PromptKind, body: string, target?: { promptId?: number; focusId?: number }): Promise<PromptTestResult> {
    const settings = this.store.settings();
    const confirm = kind === 'confirm';
    const started = Date.now();
    try {
      const sample = this.samplePrompt(kind, this.validBody(body), target);
      const ranked = await runRanked({
        order: confirm ? confirmFirst(settings.agents, settings.confirmAgent) : settings.agents,
        agents: this.agentInfos(),
        role: confirm ? 'second-opinion' : 'review',
        prompt: sample.prompt,
        schema: confirm ? confirmationJsonSchema : reviewJsonSchema,
        execute: this.execute,
        parse: confirm ? parseConfirmations : (value) => parseAgentReview(value, sample.slugs),
        onFailure: this.onAgentFailure,
        now: this.now(),
      });
      const ms = Date.now() - started;
      if (confirm) {
        const confirmations = ranked.parsed as ReturnType<typeof parseConfirmations>;
        const verdict = confirmations.find((c) => c.index === 0);
        return {
          ok: true,
          agent: ranked.agent.name,
          ms,
          message: verdict ? (verdict.confirmed ? 'Confirmou o bloqueante de exemplo.' : 'Refutou o bloqueante de exemplo.') : 'Não respondeu sobre o apontamento.',
          summary: verdict?.reason ?? '',
          findings: [{ severity: SAMPLE_BLOCKER.severity, title: SAMPLE_BLOCKER.title, path: SAMPLE_BLOCKER.path, line: SAMPLE_BLOCKER.line, confirmed: verdict?.confirmed }],
        };
      }
      const review = ranked.parsed as ReturnType<typeof parseAgentReview>;
      return {
        ok: true,
        agent: ranked.agent.name,
        ms,
        message: `${count(review.findings.length, 'apontamento', 'apontamentos')}.`,
        summary: review.summary,
        findings: review.findings.map((f) => ({ severity: f.severity, title: f.title, path: f.path, line: f.line, focus: f.focus })),
      };
    } catch (error) {
      const attempts = (error as { attempts?: AgentAttempt[] }).attempts ?? [];
      return { ok: false, agent: attempts.at(-1)?.agent ?? '', ms: Date.now() - started, message: error instanceof Error ? error.message : String(error), summary: '', findings: [] };
    } finally {
      this.changed();
    }
  }

  stats() {
    return this.store.stats();
  }

  oldRounds(days: number) {
    return this.store.countRoundsOlderThan(Math.max(1, Math.round(days)));
  }

  async clearData(scope: DataScope, options: ClearOptions = {}): Promise<ClearResult> {
    if (this.clearing) throw new Error('Já existe uma limpeza em andamento.');
    this.clearing = true;
    clearTimeout(this.timer);
    const cancelsRunning = scope === 'history' || scope === 'factory';
    try {
      if (cancelsRunning) this.current?.controller.abort('Cancelada pela limpeza de dados.');
      await this.busy?.catch(() => undefined);
      let removed = 0;
      let message: string;
      const settings = this.store.settings();
      switch (scope) {
        case 'cache':
          removed = this.store.clearCache();
          this.detected = [];
          this.detectedAt = 0;
          this.models.clear();
          this.diffs.clear();
          this.compareFailed.clear();
          resetShellPath();
          message = 'Cache apagado. Agentes e PATH voltam a ser verificados agora.';
          break;
        case 'old-rounds':
          removed = this.store.clearRoundsOlderThan(Math.max(1, Math.round(options.days ?? 30)));
          message = `${count(removed, 'rodada antiga apagada', 'rodadas antigas apagadas')}.`;
          break;
        case 'history':
          removed = this.store.clearHistory(options.forgetPosted === true);
          message = `${count(removed, 'rodada apagada', 'rodadas apagadas')}.`;
          break;
        case 'logs':
          removed = this.store.clearLogs();
          message = `${count(removed, 'linha apagada', 'linhas apagadas')} do registro.`;
          break;
        case 'queue':
          removed = this.store.clearQueue();
          this.waiting.clear();
          message = `${count(removed, 'PR saiu', 'PRs saíram')} da fila.`;
          break;
        case 'synced':
          removed = this.store.clearSynced();
          this.diffs.clear();
          this.compareFailed.clear();
          message = 'Dados sincronizados apagados. A lista volta a ser montada a partir do GitHub na próxima verificação.';
          break;
        case 'settings': {
          const preserved = Object.fromEntries(PRESERVED_ON_RESET.map((k) => [k, settings[k]])) as Partial<Settings>;
          this.store.resetSettings(preserved, options.includeRepoSettings === true);
          message = 'Configurações restauradas para o padrão.';
          break;
        }
        case 'factory':
          removed = this.store.factoryReset({ paused: true, githubDisconnected: settings.githubDisconnected, autostart: settings.autostart });
          this.detected = [];
          this.detectedAt = 0;
          this.models.clear();
          this.diffs.clear();
          this.compareFailed.clear();
          this.waiting.clear();
          this.failures = 0;
          this.lastFailure = null;
          resetShellPath();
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
      if (scope === 'cache' || scope === 'factory' || scope === 'settings') void this.refreshAgents(true).catch(() => undefined);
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

  private async loadChecks(pull: PullRequest, settings: Settings): Promise<CheckRun[] | null> {
    try {
      const ignored = nameMatcher(settings.checks.ignored);
      return (await this.github.checks(pull.repo, pull.headSha)).map((c) => ({ ...c, ignored: ignored(c.name) }));
    } catch (error) {
      if (fatal(error)) throw error;
      this.store.log('warn', `${prKey(pull.repo, pull.number)}: não foi possível ler os checks (${errorText(error)}).`);
      return null;
    }
  }

  private async cycle(mode: { sync: boolean; auto: boolean }) {
    this.setStatus({ state: 'checking', message: mode.sync ? 'Procurando PRs para revisar…' : 'Processando pedidos manuais…', current: null });
    try {
      const login = await this.github.viewer();
      this.account = { ...this.account, state: 'connected', login };
      await this.refreshAgents();
      if (mode.sync) await this.sync(login);
      await this.evaluateAll();
      const reviewed = await this.drain(mode.auto);
      const settings = this.store.settings();
      const paused = settings.paused;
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
        if (truncated) this.store.log('warn', `A busca “${query.label}” trouxe resultados demais; só as primeiras ${hits.length} PRs foram consideradas.`);
      } catch (error) {
        if (this.stopped || fatal(error)) throw error;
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
    for (const source of failed)
      for (const key of this.store.evaluationKeys()) {
        const facts = this.store.facts(key);
        if (facts?.sources.includes(source)) found.set(key, new Set([...(found.get(key) ?? []), source]));
      }
    if (d.followUp) for (const key of this.followUpKeys()) found.set(key, new Set([...(found.get(key) ?? []), 'follow-up']));
    for (const [key, sources] of found) {
      if (this.stopped || this.clearing) return;
      const hit = hits.get(key);
      const [repo, number] = [key.slice(0, key.lastIndexOf('#')), Number(key.slice(key.lastIndexOf('#') + 1))];
      const followOnly = !hit && sources.has('follow-up');
      try {
        if (followOnly || this.store.needsRefresh(key, hit?.updatedAt ?? null, REFRESH_MAX_AGE_MS)) await this.refreshPull({ repo, number }, login, hit?.updatedAt);
        else if (hit) this.store.touchFromHit(hit);
      } catch (error) {
        if (fatal(error)) throw error;
        found.delete(key);
        this.store.log('warn', `${key}: não foi possível atualizar (${errorText(error)}).`);
      }
    }
    const known = new Map([...found].filter(([key]) => this.store.facts(key)).map(([key, sources]) => [key, [...sources]] as [string, DiscoverySource[]]));
    const lost = this.store.setSources(known);
    for (const key of lost) {
      const facts = this.store.facts(key);
      if (!facts?.open || this.stopped || this.clearing) continue;
      try {
        await this.refreshPull({ repo: facts.repo, number: facts.number }, login);
      } catch (error) {
        if (fatal(error)) throw error;
      }
      if (d.followUp && this.followUpDue(key)) this.store.addSource(key, 'follow-up');
    }
    await this.recheckUnmatched(login);
    this.status = { ...this.status, unselectedPending: [...unselected].map(([repo, count]) => ({ repo, count })) };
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
        if (fatal(error)) throw error;
        this.unmatchedFailures.set(key, now);
      }
    }
  }

  private followUpDue(key: string) {
    const facts = this.store.facts(key);
    if (!facts?.open || facts.ignored) return false;
    const since = new Date(this.now().getTime() - FOLLOW_UP_DAYS * 86_400_000);
    return needsFollowUp(latestBaseline(this.store.githubReviews(key), this.store.roundFacts(key)), since);
  }

  private followUpKeys() {
    return this.store.evaluationKeys().filter((key) => this.followUpDue(key));
  }

  private async refreshPull(ref: PullRef, login: string, seen?: string | null) {
    const key = prKey(ref.repo, ref.number);
    let pull: PullRequest;
    try {
      pull = await this.github.pull(ref);
    } catch (error) {
      if (error instanceof GitHubError && error.code === 'NOT_FOUND' && this.store.facts(key)) {
        this.store.setPullOpen(key, false);
        this.store.dequeue(key);
        return null;
      }
      throw error;
    }
    const realKey = prKey(pull.repo, pull.number);
    this.store.upsertPull(pull, seen ?? null);
    if (pull.open) this.store.replaceGithubReviews(realKey, await this.github.reviews({ repo: pull.repo, number: pull.number }, login));
    else this.store.dequeue(realKey);
    return pull;
  }

  private async evaluateAll() {
    for (const key of this.store.evaluationKeys()) {
      if (this.stopped || this.clearing) return;
      try {
        await this.evaluate(key, { network: true });
      } catch (error) {
        if (fatal(error)) throw error;
        this.store.log('warn', `${key}: não foi possível avaliar a elegibilidade (${errorText(error)}).`);
      }
    }
  }

  private baselineRecord(baseline: Baseline | null): BaselineRecord | null {
    return baseline ? { kind: baseline.kind, sha: baseline.sha, at: baseline.at, state: baseline.state, roundId: baseline.roundId } : null;
  }

  private async evaluate(key: string, options: { network: boolean; manual?: boolean }): Promise<EligibilityResult | null> {
    const facts = this.store.facts(key);
    if (!facts) return null;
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
    };
    const baseline = latestBaseline(reviews, rounds);
    const reference = latestReference(reviews, rounds);
    let result = evaluateEligibility(input);
    if (result.eligible && reference && reference.sha !== facts.headSha) {
      input.change = await this.changeSince(facts, reference.sha, settings, options.network);
      if (input.change !== undefined) result = evaluateEligibility(input);
    }
    const current = this.store.facts(key);
    if (!current || current.headSha !== facts.headSha) return result;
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
        notBefore: entry?.manual ? entry.notBefore : result.retryAt,
        note: result.retryAt && !entry?.manual ? 'Nova tentativa depois de uma falha' : undefined,
      });
    } else if (entry && !entry.manual) {
      this.store.dequeue(facts.key);
      this.waiting.delete(facts.key);
    }
  }

  private async changeSince(facts: PullFacts, sha: string, settings: Settings, network: boolean): Promise<SnapshotChange | null | undefined> {
    const ignored = pathMatcher(settings.ignoredPaths);
    const after = this.store.snapshot(facts.key, facts.headSha) ?? (network ? await this.headSnapshot(facts) : null);
    const before = this.store.snapshot(facts.key, sha) ?? (network ? await this.snapshotAt(facts, sha) : null);
    if (!after || !before) return network ? null : undefined;
    return compareSnapshots(before, after, ignored);
  }

  private async pullDiff(ref: PullRef, headSha: string, signal?: AbortSignal) {
    const id = `${prKey(ref.repo, ref.number)}@${headSha}`;
    const cached = this.diffs.get(id);
    if (cached !== undefined) return cached;
    const diff = await this.github.diff(ref, signal);
    this.diffs.set(id, diff);
    while (this.diffs.size > MAX_DIFF_CACHE) this.diffs.delete(this.diffs.keys().next().value!);
    return diff;
  }

  private async headSnapshot(facts: PullFacts): Promise<Snapshot | null> {
    try {
      const snapshot = snapshotFromDiff(await this.pullDiff(facts, facts.headSha));
      this.store.saveSnapshot(facts.key, facts.headSha, snapshot);
      return snapshot;
    } catch (error) {
      if (fatal(error)) throw error;
      this.store.log('warn', `${facts.key}: não foi possível ler o diff para comparar (${errorText(error)}).`);
      return null;
    }
  }

  private async snapshotAt(facts: PullFacts, sha: string): Promise<Snapshot | null> {
    const id = `${facts.key}@${sha}`;
    if (this.compareFailed.has(id) || !facts.baseRef) return null;
    try {
      const snapshot = snapshotFromFiles(await this.github.compareFiles(facts.repo, facts.baseRef, sha));
      this.store.saveSnapshot(facts.key, sha, snapshot);
      return snapshot;
    } catch (error) {
      if (fatal(error)) throw error;
      this.compareFailed.add(id);
      this.store.log('warn', `${facts.key}: não foi possível comparar com o commit ${sha.slice(0, 7)} da última revisão (${errorText(error)}). A próxima revisão será completa.`);
      return null;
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
    const key = entry.key;
    const ref = { repo: entry.repo, number: entry.number };
    const login = this.account.login ?? (await this.github.viewer());
    let pull: PullRequest | null;
    try {
      pull = await this.refreshPull(ref, login);
    } catch (error) {
      if (this.stopped || fatal(error)) throw error;
      this.store.setQueueWait(key, new Date(this.now().getTime() + QUEUE_RETRY_MS).toISOString(), `Falha ao consultar a PR: ${errorText(error)}`.slice(0, 300));
      return false;
    }
    if (!pull) return false;
    const result = await this.evaluate(key, { network: true, manual: entry.manual });
    if (!result?.eligible) {
      this.store.dequeue(key);
      this.waiting.delete(key);
      if (result) this.store.log('info', `${key}: saiu da fila antes de começar (${result.message})`);
      return false;
    }
    if (!entry.manual && result.retryAt && Date.parse(result.retryAt) > this.now().getTime()) return false;
    const facts = this.store.facts(key)!;
    const overrides = this.store.repoOverrides(pull.repo);
    const settings = effectiveSettings(this.store.settings(), overrides);
    let checks: CheckRun[] | null | undefined;
    if (settings.checks.enabled) {
      checks = await this.loadChecks(pull, settings);
      const pending = checks ? checkSummary(checks).pending : [];
      if (!entry.manual && settings.checks.waitPending && pending.length) {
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
    if (this.stopped) return false;
    this.waiting.delete(key);
    const own = pull.author.toLowerCase() === login.toLowerCase();
    const controller = new AbortController();
    this.current = { key, controller };
    this.store.markQueueStarted(key, true);
    try {
      await this.reviewPull(pull, settings, own, overrides, checks, {
        manual: entry.manual,
        full: entry.full,
        baseline: result.baseline,
        incremental: result.incremental && !entry.full,
        signal: controller.signal,
      });
    } finally {
      this.current = undefined;
      const interrupted = controller.signal.reason === INTERRUPTED_BY_QUIT && this.store.roundFacts(key).at(-1)?.status === 'cancelled';
      if (interrupted) this.store.markQueueStarted(key, false);
      else this.store.dequeue(key, true);
      if (facts) await this.evaluate(key, { network: false }).catch(() => undefined);
    }
    return true;
  }

  private readonly onAgentFailure = (agent: AgentSetting, error: AgentError) => {
    const message = redact(error.message);
    if (error.retryAt) this.store.setAgentStatus(isProviderWide(error.kind) ? providerKey(agent.provider) : agent.id, error.retryAt, message);
    this.store.log('warn', agent.name === providerLabels[agent.provider] ? message : `${agent.name}: ${message}`);
  };

  private async incrementalScope(pull: PullRequest, raw: string, after: Snapshot, plan: RunPlan, ignored: (path: string) => boolean): Promise<Scope | null> {
    if (!plan.incremental || plan.full || !plan.baseline || plan.baseline.sha === pull.headSha) return null;
    const facts = this.store.facts(prKey(pull.repo, pull.number));
    if (!facts) return null;
    const before = this.store.snapshot(facts.key, plan.baseline.sha) ?? (await this.snapshotAt(facts, plan.baseline.sha));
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
    const viewer = this.account.login ?? (await optional('a conta conectada', this.github.viewer(), ''));
    const conversation = await optional('os commits, as issues e a conversa da PR', this.github.conversation({ repo: pull.repo, number: pull.number }, signal), nothing);
    const answers = answeredThreads(conversation, pull.author, viewer, posted);
    const { files, manifests } = filesToRead(diff, answers);
    const blobs = await optional('os arquivos alterados por inteiro', this.github.blobs(pull.repo, pull.headSha, [...files, ...manifests], signal), []);
    const context = { intent: intentSections(conversation, pull, new Set(answers.map((a) => a.threadId))), code: codeSections(blobs, diff, answers) };
    return { context, answers };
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

  private async reviewPull(pull: PullRequest, settings: Settings, own: boolean, overrides: RepoOverrides, checks: CheckRun[] | null | undefined, plan: RunPlan) {
    const key = prKey(pull.repo, pull.number);
    const ref = { repo: pull.repo, number: pull.number };
    const roundId = this.store.startRound(key, pull.headSha, plan.manual ? 'manual' : 'auto');
    this.setStatus({ state: 'reviewing', message: `Revisando ${key}`, current: key, runningSince: this.now().toISOString(), step: 'Iniciando' });
    const step = (label: string) => {
      this.store.addStep(roundId, label);
      this.setStatus({ step: label });
    };
    let attempts: AgentAttempt[] = [];
    let agent = '';
    try {
      step('Lendo o diff da PR');
      const ignored = pathMatcher(settings.ignoredPaths);
      const raw = await this.pullDiff(ref, pull.headSha, plan.signal);
      const headSnapshot = snapshotFromDiff(raw);
      this.store.saveSnapshot(key, pull.headSha, headSnapshot);
      const scope = await this.incrementalScope(pull, raw, headSnapshot, plan, ignored);
      const diff = prepareDiff(scope ? restrictDiff(raw, scope.files) : raw, ignored);
      this.store.setRoundScope(roundId, scope ? 'incremental' : 'full', scope?.baseline.sha ?? plan.baseline?.sha ?? null, diff.files);
      const notes: string[] = [];
      if (scope) {
        notes.push(`Revisão incremental: ${count(scope.files.length, 'arquivo mudou', 'arquivos mudaram')} desde ${scope.baseline.label}.`);
        step(`Escopo incremental: ${count(scope.files.length, 'arquivo mudou', 'arquivos mudaram')} desde ${scope.baseline.sha.slice(0, 7)}`);
      } else step(plan.full ? 'Escopo: revisão completa pedida por você' : 'Escopo: PR inteira');
      if (diff.truncated) notes.push('O diff é grande demais e foi analisado só em parte.');
      if (diff.skipped.length) notes.push(`Arquivos ignorados pela configuração: ${diff.skipped.slice(0, 10).join(', ')}${diff.skipped.length > 10 ? '…' : ''}.`);
      if (own) notes.push('PR própria: a revisão só comenta.');
      const posted = this.store.postedFindings(key);
      const focusPlan = this.composeFocuses(overrides);
      const promptIds: number[] = [];
      if (settings.checks.enabled && checks === null) notes.push('Não foi possível consultar os checks da PR.');
      let findings: PreparedFinding[] = [];
      let replies: ThreadReply[] = [];
      const dropped = new Set([...posted].filter(([, p]) => p.dismissed !== null).map(([print]) => print));
      let summary = 'A PR só altera arquivos ignorados pela configuração.';
      if (diff.files.length) {
        step('Lendo as instruções do repositório');
        const reviewPrompt = this.resolvePrompt('review', settings.reviewPrompt);
        this.store.setRoundPrompt(roundId, reviewPrompt);
        promptIds.push(reviewPrompt.id, ...focusPlan.promptIds);
        const incremental: IncrementalScope | undefined = scope
          ? { since: scope.baseline.label, files: scope.files.map((path) => ({ path, ranges: scope.ranges[path] ?? [] })), unchanged: scope.unchanged }
          : undefined;
        const repositoryInstructions = await this.github.instructions(pull.repo, pull.baseRef);
        step('Lendo o contexto da PR');
        const { context, answers } = await this.reviewContext(pull, diff.text, posted, notes, plan.signal);
        step(contextSummary(context));
        if (answers.length) step(`Avaliando ${count(answers.length, 'resposta a um apontamento', 'respostas a apontamentos')}`);
        const underTalk = new Set(answers.map((a) => a.fingerprint));
        const dismissed = [...posted.values()].flatMap((p) => (p.dismissed === null ? [] : [{ path: p.path, title: p.title, reason: p.dismissed }]));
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
          agents: this.agentInfos(),
          role: 'review',
          prompt,
          schema: reviewSchemaFor(answers.length),
          execute: this.execute,
          parse: (value) => parseAgentReview(value, focusPlan.slugs),
          onFailure: this.onAgentFailure,
          now: this.now(),
          signal: plan.signal,
          onAttempt: (candidate) => step(`Analisando com ${candidate.name}`),
        });
        attempts = ranked.attempts;
        agent = ranked.agent.name;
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
          const confirmPrompt = this.resolvePrompt('confirm', settings.confirmPrompt);
          const toConfirm = blocking.map((i) => findings[i]!);
          try {
            const second = await runRanked({
              order: confirmFirst(settings.agents, settings.confirmAgent),
              agents: this.agentInfos(),
              exclude: [ranked.agent.id],
              role: 'second-opinion',
              prompt: (candidate) =>
                promptForProvider(candidate.provider, context, (fitted) =>
                  buildConfirmPrompt({ pull, diff: diff.text, blocking: toConfirm, repositoryInstructions, context: fitted }, confirmPrompt.body),
                ),
              schema: confirmationJsonSchema,
              execute: this.execute,
              parse: parseConfirmations,
              onFailure: this.onAgentFailure,
              now: this.now(),
              signal: plan.signal,
            });
            attempts = [...attempts, ...second.attempts];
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
            attempts = [...attempts, ...((error as { attempts?: AgentAttempt[] }).attempts ?? [])];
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
      step('Montando a revisão');
      const payload = buildPayload({ summary, findings, decision, notes, footer: settings.footer, focusNames: focusPlan.names, checks: settings.checks.enabled ? checks : undefined, replies: replies.filter(worthListing) });
      let status: 'simulated' | 'pending' | 'published' = settings.publishMode === 'review' ? 'pending' : 'simulated';
      let githubUrl: string | undefined;
      let githubReviewId: number | undefined;
      let sent = payload;
      if (plan.signal.aborted) throw new CancelledError();
      if (settings.publishMode === 'auto') {
        step('Publicando no GitHub');
        const result = await this.submit(ref, payload);
        status = 'published';
        githubUrl = result.url;
        githubReviewId = result.id;
        sent = result.payload;
        this.store.addGithubReview(key, { id: result.id, state: REVIEW_STATE[sent.event], commitId: pull.headSha, submittedAt: this.now().toISOString(), hasBody: true });
      }
      this.store.finishRound(roundId, {
        status,
        decision,
        summary,
        body: sent.body,
        payload: JSON.stringify(sent),
        agent,
        attempts,
        notes,
        findings,
        githubUrl,
        githubReviewId,
        checks: checks ?? [],
        focuses: focusPlan.focuses,
        promptIds,
        replies,
      });
      if (status === 'published') await this.sendReplies(roundId, ref);
      this.store.addStep(roundId, status === 'published' ? 'Publicada no GitHub' : status === 'pending' ? 'Aguardando sua publicação' : 'Simulação concluída: nada foi publicado');
      this.store.log('info', `${key}: ${decision} (${status}) com ${agent || 'nenhum agente'}${scope ? ', revisão incremental' : ''}`);
    } catch (error) {
      attempts = [...attempts, ...((error as { attempts?: AgentAttempt[] }).attempts ?? [])];
      if (isCancelled(error) || plan.signal.aborted) {
        const reason = typeof plan.signal.reason === 'string' ? plan.signal.reason : 'Cancelada.';
        this.store.cancelRound(roundId, reason, attempts, agent);
        this.store.log('info', `${key}: ${reason}`);
      } else {
        const text = redact(errorText(error));
        this.store.addStep(roundId, 'Falhou');
        this.store.failRound(roundId, text, attempts, agent, checks ?? []);
        this.store.log('error', `${key}: ${text}`);
        if (fatal(error)) throw error;
      }
    } finally {
      this.status = { ...this.status, step: null, runningSince: null, current: null };
      const done = this.store.round(roundId);
      if (done) this.emit('round', done);
      this.changed();
    }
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
