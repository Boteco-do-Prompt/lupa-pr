import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { AgentError, createExecutor, detectAgents, runRanked, type AgentExecutor } from './agents.ts';
import { prepareDiff, pathMatcher, rightSideLines } from './diff.ts';
import { GitHub, GitHubError, checkRepo, parsePullUrl, type PullRef } from './github.ts';
import { startGithubLogin, type LoginFlow } from './login.ts';
import type { Runner } from './process.ts';
import { buildConfirmPrompt, buildPrompt, defaultPromptBody, MAX_PROMPT_LENGTH } from './prompt.ts';
import {
  applyChecks,
  applyConfirmations,
  applyDecisionMode,
  checkSummary,
  buildPayload,
  confirmationJsonSchema,
  decide,
  parseAgentReview,
  parseConfirmations,
  payloadWithoutInline,
  prepareFindings,
  reviewJsonSchema,
  type ReviewPayload,
} from './review.ts';
import { effectiveSettings, enabledFocuses, nameMatcher, withinSchedule } from './settings.ts';
import { prKey, Store, type PromptRecord } from './store.ts';
import type {
  AgentAttempt,
  AgentId,
  AgentInfo,
  AppState,
  CheckRun,
  FinalPromptFocus,
  FinalPromptPreview,
  FocusDraft,
  FocusSection,
  GithubStatus,
  ListName,
  ListQuery,
  PreparedFinding,
  PromptDetail,
  PromptDraft,
  PromptKind,
  PromptTestResult,
  PullRequest,
  RepoOverrides,
  RoundDetail,
  RoundEdits,
  ServiceStatus,
  Settings,
} from './types.ts';

const MAX_FAILED_ATTEMPTS = 3;

const SAMPLE_PULL: PullRequest = {
  repo: 'exemplo/loja',
  number: 1,
  title: 'Ajusta cálculo do total',
  body: 'Corrige o total do carrinho.',
  author: 'exemplo',
  url: '',
  headSha: '0'.repeat(40),
  baseRef: 'main',
  draft: false,
  open: true,
  labels: [],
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
};

const promptHash = (body: string) => createHash('sha256').update(body).digest('hex').slice(0, 8);
const TRACK_WINDOW_DAYS = 14;
const AGENT_CACHE_MS = 5 * 60_000;
const SEVERITY_RANK = { nit: 0, minor: 1, major: 2, blocker: 3 } as const;

export type ServiceDeps = {
  store: Store;
  github: GitHub;
  run: Runner;
  execute?: AgentExecutor;
  now?: () => Date;
  detect?: () => ReturnType<typeof detectAgents>;
  login?: () => Promise<LoginFlow>;
};

type Candidate = PullRef & { manual: boolean; source: 'manual' | 'requested' | 'authored' | 'tracked' };

export class ReviewService extends EventEmitter<{ changed: []; round: [RoundDetail] }> {
  private readonly store: Store;
  private readonly github: GitHub;
  private readonly execute: AgentExecutor;
  private readonly now: () => Date;
  private readonly detect: () => ReturnType<typeof detectAgents>;
  private readonly login: () => Promise<LoginFlow>;
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<void> | undefined;
  private stopped = true;
  private detected: Awaited<ReturnType<typeof detectAgents>> = [];
  private detectedAt = 0;
  private readonly manual: PullRef[] = [];
  private flow: LoginFlow | undefined;
  private version = 0;
  account: GithubStatus = { state: 'unknown', login: null, loginFlow: null };
  status: ServiceStatus = { state: 'idle', message: 'Iniciando…', lastCheck: null, nextCheck: null, current: null, unselectedPending: [], waitingChecks: [] };

  constructor(deps: ServiceDeps) {
    super();
    this.store = deps.store;
    this.github = deps.github;
    this.execute = deps.execute ?? createExecutor(deps.run);
    this.now = deps.now ?? (() => new Date());
    this.detect = deps.detect ?? (() => detectAgents(deps.run));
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
    return this.busy ?? Promise.resolve();
  }

  state(): AppState {
    return {
      status: this.status,
      settings: this.store.settings(),
      github: this.account,
      agents: this.agentInfos(),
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

  pull(key: string) {
    return this.store.pull(key);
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
    const reschedule = ['paused', 'intervalMinutes', 'schedule', 'githubDisconnected', 'repoScope', 'triggers'].some((k) => k in patch);
    if (reschedule) this.schedule(settings.paused || settings.githubDisconnected ? null : 0);
    this.changed();
    return settings;
  }

  resetSettings() {
    this.store.resetSettings();
    this.schedule(0);
    this.changed();
  }

  agentInfos(): AgentInfo[] {
    const cooldowns = this.store.agentCooldowns();
    const now = this.now().getTime();
    return this.detected.map((a) => {
      const cool = cooldowns.get(a.id);
      const until = cool?.until && Date.parse(cool.until) > now ? cool.until : null;
      return { ...a, cooldownUntil: until, lastError: cool?.error ?? null, available: a.installed && a.authenticated && !until };
    });
  }

  async refreshAgents(force = false) {
    if (!force && this.detected.length && Date.now() - this.detectedAt < AGENT_CACHE_MS) return this.agentInfos();
    this.detected = await this.detect();
    this.detectedAt = Date.now();
    this.changed();
    return this.agentInfos();
  }

  clearAgentCache() {
    this.store.clearAgentStatus();
    this.detectedAt = 0;
    void this.refreshAgents(true).catch(() => undefined);
    this.changed();
  }

  async testAgent(id: AgentId) {
    const settings = this.store.settings();
    const setting = settings.agents.find((a) => a.id === id)!;
    const started = Date.now();
    const plan = this.composeFocuses({});
    const prompt = buildPrompt(
      { pull: SAMPLE_PULL, diff: SAMPLE_DIFF, repositoryInstructions: '', globalInstructions: '', previous: [], focuses: plan.sections, allowNits: settings.allowNits },
      this.resolvePrompt('review', settings.reviewPrompt).body,
    );
    try {
      const review = parseAgentReview(await this.execute({ agent: id, prompt, model: setting.model, schema: reviewJsonSchema }));
      this.store.setAgentStatus(id, null, null);
      this.changed();
      return { ok: true, ms: Date.now() - started, message: `${review.findings.length} apontamento(s): ${review.findings[0]?.title ?? review.summary}`.slice(0, 300) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof AgentError && error.retryAt) this.store.setAgentStatus(id, error.retryAt, message);
      this.changed();
      return { ok: false, ms: Date.now() - started, message };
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
    this.schedule(0);
  }

  reviewUrl(url: string) {
    const ref = parsePullUrl(url);
    if (!ref) throw Error('Link de PR inválido. Use https://github.com/dono/repo/pull/123');
    this.rerun(ref);
  }

  rerun(ref: PullRef) {
    this.manual.push({ repo: checkRepo(ref.repo), number: ref.number });
    this.store.setIgnored(prKey(ref.repo, ref.number), false);
    this.schedule(0);
  }

  ignore(key: string, ignored: boolean) {
    this.store.setIgnored(key, ignored);
    this.changed();
  }

  async loadRepositories() {
    const names = await this.github.repositories();
    this.store.seeRepos(names);
    this.store.log('info', `${names.length} repositório(s) carregado(s) do GitHub.`);
    this.changed();
    return names.length;
  }

  setReposEnabled(names: string[], enabled: boolean) {
    this.store.setReposEnabled(names.map(checkRepo), enabled);
    if (enabled) this.status = { ...this.status, unselectedPending: this.status.unselectedPending.filter((u) => !names.includes(u.repo)) };
    if (enabled) this.schedule(0);
    this.changed();
  }

  setOwnerEnabled(owner: string, enabled: boolean) {
    this.store.setOwnerEnabled(owner, enabled);
    if (enabled) this.schedule(0);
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
    this.rebuild(id);
    this.changed();
    return this.store.round(id);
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
    });
    this.store.setRoundContent(id, payload.body, JSON.stringify(payload));
    return payload;
  }

  discard(id: number) {
    const round = this.store.round(id);
    if (!round || (round.status !== 'pending' && round.status !== 'simulated')) throw Error('Só é possível descartar uma rodada pendente ou simulada.');
    this.store.setRoundStatus(id, 'discarded');
    this.store.log('info', `Rodada descartada em ${round.prKey}`);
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
    this.store.markPublished(id, sent.url, sent.payload.body, JSON.stringify(sent.payload));
    this.store.log('info', `Rodada publicada em ${round.prKey}`);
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
      '',
      'Severidade típica: `minor`; `major` quando houver risco real.',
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
      },
      base.body,
    );
    return { repo: repo ?? null, base: { id: base.id, name: base.name }, focuses, allowNits: settings.allowNits, checks: settings.checks.enabled, prompt };
  }

  private samplePrompt(kind: PromptKind, body: string, target?: { promptId?: number; focusId?: number }) {
    const settings = this.store.settings();
    if (kind === 'confirm') return { prompt: buildConfirmPrompt({ pull: SAMPLE_PULL, diff: SAMPLE_DIFF, blocking: [SAMPLE_BLOCKER] }, body), slugs: [] as string[] };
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
        order: settings.agents,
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
          agent: ranked.agent,
          ms,
          message: verdict ? (verdict.confirmed ? 'Confirmou o bloqueante de exemplo.' : 'Refutou o bloqueante de exemplo.') : 'Não respondeu sobre o apontamento.',
          summary: verdict?.reason ?? '',
          findings: [{ severity: SAMPLE_BLOCKER.severity, title: SAMPLE_BLOCKER.title, path: SAMPLE_BLOCKER.path, line: SAMPLE_BLOCKER.line, confirmed: verdict?.confirmed }],
        };
      }
      const review = ranked.parsed as ReturnType<typeof parseAgentReview>;
      return {
        ok: true,
        agent: ranked.agent,
        ms,
        message: `${review.findings.length} apontamento(s).`,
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

  clearData(kind: 'old-rounds' | 'history' | 'logs' | 'agents' | 'settings', days = 30) {
    let removed = 0;
    if (kind === 'old-rounds') removed = this.store.clearRoundsOlderThan(Math.max(1, Math.round(days)));
    else if (kind === 'history') removed = this.store.clearHistory();
    else if (kind === 'logs') removed = this.store.clearLogs();
    else if (kind === 'agents') this.clearAgentCache();
    else this.resetSettings();
    this.changed();
    return removed;
  }

  private schedule(delayMs: number | null) {
    clearTimeout(this.timer);
    if (this.stopped || delayMs === null) {
      this.status = { ...this.status, nextCheck: null };
      return;
    }
    this.status = { ...this.status, nextCheck: new Date(this.now().getTime() + delayMs).toISOString() };
    this.timer = setTimeout(() => void this.tick(), delayMs);
  }

  private setStatus(patch: Partial<ServiceStatus>) {
    this.status = { ...this.status, ...patch };
    this.changed();
  }

  private async tick() {
    if (this.busy) {
      await this.busy;
      return this.schedule(0);
    }
    const settings = this.store.settings();
    const manual = this.manual.length > 0;
    if (settings.githubDisconnected) {
      this.manual.splice(0);
      this.setStatus({ state: 'disconnected', message: 'GitHub desconectado do app', current: null });
      return this.schedule(null);
    }
    if (settings.paused && !manual) {
      this.setStatus({ state: 'paused', message: 'Pausado', current: null });
      return this.schedule(null);
    }
    if (!manual && !withinSchedule(settings.schedule, this.now())) {
      this.setStatus({ state: 'off-hours', message: 'Fora do horário de revisão', current: null });
      return this.schedule(settings.intervalMinutes * 60_000);
    }
    this.busy = this.cycle(settings).finally(() => {
      this.busy = undefined;
    });
    await this.busy;
    const latest = this.store.settings();
    this.schedule(latest.paused || latest.githubDisconnected ? null : this.manual.length ? 0 : latest.intervalMinutes * 60_000);
  }

  private readonly waiting = new Map<string, { key: string; since: number; pending: string[]; cycle: number }>();
  private cycleNumber = 0;

  private async loadChecks(pull: PullRequest, settings: Settings): Promise<CheckRun[] | null> {
    try {
      const ignored = nameMatcher(settings.checks.ignored);
      return (await this.github.checks(pull.repo, pull.headSha)).map((c) => ({ ...c, ignored: ignored(c.name) }));
    } catch (error) {
      if (error instanceof GitHubError && (error.code === 'AUTH' || error.code === 'RATE_LIMIT')) throw error;
      this.store.log('warn', `${prKey(pull.repo, pull.number)}: não foi possível ler os checks (${error instanceof Error ? error.message : String(error)}).`);
      return null;
    }
  }

  private async cycle(settings: Settings) {
    this.setStatus({ state: 'checking', message: 'Procurando PRs para revisar…', current: null });
    try {
      const login = await this.github.viewer();
      this.account = { ...this.account, state: 'connected', login };
      await this.refreshAgents();
      const candidates = await this.candidates(settings);
      this.cycleNumber++;
      let reviewed = 0;
      for (const candidate of candidates) {
        if (this.stopped) break;
        const current = this.store.settings();
        if ((current.paused || current.githubDisconnected) && !candidate.manual) continue;
        if (!candidate.manual && this.store.roundsSince(new Date(this.now().getTime() - 3_600_000)) >= current.maxReviewsPerHour) {
          this.store.log('warn', 'Limite de revisões por hora atingido. As próximas PRs ficam para depois.');
          break;
        }
        if (await this.reviewIfNeeded(candidate, current, login)) reviewed++;
      }
      for (const [id, entry] of this.waiting) if (entry.cycle !== this.cycleNumber) this.waiting.delete(id);
      this.status = {
        ...this.status,
        waitingChecks: [...this.waiting.values()].map((w) => ({ key: w.key, since: new Date(w.since).toISOString(), pending: w.pending })),
      };
      const paused = this.store.settings().paused;
      this.setStatus({
        state: paused ? 'paused' : 'idle',
        message: paused ? 'Pausado' : reviewed ? `${reviewed} PR(s) revisada(s) nesta verificação` : 'Nenhuma PR nova para revisar',
        lastCheck: this.now().toISOString(),
        current: null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof GitHubError && (error.code === 'AUTH' || error.code === 'MISSING_GH'))
        this.account = { ...this.account, state: error.code === 'AUTH' ? 'logged-out' : 'missing-gh', login: null };
      this.store.log('error', message);
      this.setStatus({ state: 'error', message, lastCheck: this.now().toISOString(), current: null });
    }
  }

  private async candidates(settings: Settings): Promise<Candidate[]> {
    const result = new Map<string, Candidate>();
    const add = (ref: PullRef, source: Candidate['source']) => {
      const key = prKey(ref.repo, ref.number);
      if (!result.has(key)) result.set(key, { ...ref, manual: source === 'manual', source });
    };
    for (const ref of this.manual.splice(0)) add(ref, 'manual');
    if (settings.paused) return [...result.values()];
    const unselected = new Map<string, number>();
    const requested = await this.github.requested(settings.triggers.teamRequests);
    const authored = settings.triggers.ownPullRequests ? await this.github.authored() : [];
    const tracked = this.store.trackedPulls(new Date(this.now().getTime() - TRACK_WINDOW_DAYS * 86_400_000));
    const groups: [PullRef[], Candidate['source']][] = [
      [requested, 'requested'],
      [authored, 'authored'],
      [tracked, 'tracked'],
    ];
    for (const [refs, source] of groups) {
      for (const ref of refs) {
        this.store.seeRepo(ref.repo);
        if (!this.store.repoEnabled(ref.repo, settings.repoScope)) {
          if (source === 'requested') unselected.set(ref.repo, (unselected.get(ref.repo) ?? 0) + 1);
          continue;
        }
        add(ref, source);
      }
    }
    this.status = { ...this.status, unselectedPending: [...unselected].map(([repo, count]) => ({ repo, count })) };
    return [...result.values()];
  }

  private async reviewIfNeeded(candidate: Candidate, settings: Settings, login: string) {
    const key = prKey(candidate.repo, candidate.number);
    if (!candidate.manual && this.store.isIgnored(key)) return false;
    const pull = await this.github.pull(candidate);
    this.store.upsertPull(pull);
    if (!pull.open || pull.draft) {
      if (!pull.open) this.store.setPullOpen(key, false);
      return false;
    }
    const own = pull.author.toLowerCase() === login.toLowerCase();
    if (!candidate.manual) {
      if (own && !settings.triggers.ownPullRequests) return false;
      const { authors, labels } = settings.triggers;
      if (!own && authors.length && !authors.some((a) => a.toLowerCase() === pull.author.toLowerCase())) return false;
      if (labels.length && !pull.labels.some((l) => labels.some((x) => x.toLowerCase() === l.toLowerCase()))) return false;
      if (this.store.hasRound(key, pull.headSha)) return false;
      if (this.store.failedAttempts(key, pull.headSha) >= MAX_FAILED_ATTEMPTS) return false;
    }
    const overrides = this.store.repoOverrides(pull.repo);
    let checks: CheckRun[] | null | undefined;
    if (settings.checks.enabled) {
      checks = await this.loadChecks(pull, settings);
      const id = key + '@' + pull.headSha;
      const pending = checks ? checkSummary(checks).pending : [];
      if (!candidate.manual && settings.checks.waitPending && pending.length) {
        const since = this.waiting.get(id)?.since ?? this.now().getTime();
        if (this.now().getTime() - since < settings.checks.maxWaitMinutes * 60_000) {
          if (!this.waiting.has(id)) this.store.log('info', `${key}: aguardando ${pending.length} check(s) terminarem antes de revisar.`);
          this.waiting.set(id, { key, since, pending: pending.map((c) => c.name), cycle: this.cycleNumber });
          return false;
        }
      }
      this.waiting.delete(id);
    }
    await this.reviewPull(pull, effectiveSettings(settings, overrides), own, overrides, checks);
    return true;
  }

  private readonly onAgentFailure = (agent: AgentId, error: AgentError) => {
    if (error.retryAt) this.store.setAgentStatus(agent, error.retryAt, error.message);
    this.store.log('warn', error.message);
  };

  private async reviewPull(pull: PullRequest, settings: Settings, own: boolean, overrides: RepoOverrides = {}, checks?: CheckRun[] | null) {
    const key = prKey(pull.repo, pull.number);
    const ref = { repo: pull.repo, number: pull.number };
    this.setStatus({ state: 'reviewing', message: `Revisando ${key}`, current: key });
    const roundId = this.store.startRound(key, pull.headSha);
    this.changed();
    let attempts: AgentAttempt[] = [];
    let agent = '';
    try {
      const ignored = pathMatcher(settings.ignoredPaths);
      const diff = prepareDiff(await this.github.diff(ref), ignored);
      const notes: string[] = [];
      if (diff.truncated) notes.push('O diff é grande demais e foi analisado só em parte.');
      if (diff.skipped.length) notes.push(`Arquivos ignorados pela configuração: ${diff.skipped.slice(0, 10).join(', ')}${diff.skipped.length > 10 ? '…' : ''}.`);
      if (own) notes.push('PR própria: a revisão só comenta.');
      const posted = this.store.postedFindings(key);
      const plan = this.composeFocuses(overrides);
      const promptIds: number[] = [];
      if (settings.checks.enabled && checks === null) notes.push('Não foi possível consultar os checks da PR.');
      let findings: PreparedFinding[] = [];
      let summary = 'A PR só altera arquivos ignorados pela configuração.';
      if (diff.files.length) {
        const reviewPrompt = this.resolvePrompt('review', settings.reviewPrompt);
        this.store.setRoundPrompt(roundId, reviewPrompt);
        promptIds.push(reviewPrompt.id, ...plan.promptIds);
        const prompt = buildPrompt({
          pull,
          diff: diff.text,
          repositoryInstructions: await this.github.instructions(pull.repo, pull.baseRef),
          globalInstructions: settings.instructions,
          previous: [...posted.values()],
          focuses: plan.sections,
          allowNits: settings.allowNits,
          checks: settings.checks.enabled ? checks : undefined,
        }, reviewPrompt.body);
        const ranked = await runRanked({
          order: settings.agents,
          agents: this.agentInfos(),
          role: 'review',
          prompt,
          schema: reviewJsonSchema,
          execute: this.execute,
          parse: (value) => parseAgentReview(value, plan.slugs),
          onFailure: this.onAgentFailure,
          now: this.now(),
        });
        attempts = ranked.attempts;
        agent = ranked.agent;
        const review = ranked.parsed as ReturnType<typeof parseAgentReview>;
        summary = review.summary;
        findings = prepareFindings(review, {
          lines: rightSideLines(diff.text),
          files: diff.files,
          ignored,
          posted: new Set(posted.keys()),
          settings: { ...settings, nits: settings.allowNits },
        });
        const blocking = findings.flatMap((f, i) => (SEVERITY_RANK[f.severity] >= SEVERITY_RANK[settings.blockOn] && !f.repeated ? [i] : []));
        if (settings.secondOpinion && blocking.length) {
          const confirmPrompt = this.resolvePrompt('confirm', settings.confirmPrompt);
          try {
            const second = await runRanked({
              order: settings.agents,
              agents: this.agentInfos(),
              exclude: [ranked.agent],
              role: 'second-opinion',
              prompt: buildConfirmPrompt({ pull, diff: diff.text, blocking: blocking.map((i) => findings[i]!) }, confirmPrompt.body),
              schema: confirmationJsonSchema,
              execute: this.execute,
              parse: parseConfirmations,
              onFailure: this.onAgentFailure,
              now: this.now(),
            });
            attempts = [...attempts, ...second.attempts];
            promptIds.push(confirmPrompt.id);
            const applied = applyConfirmations(findings, blocking, second.parsed as ReturnType<typeof parseConfirmations>);
            findings = applied.findings;
            notes.push(
              applied.downgraded
                ? `Segunda opinião (${second.agent}) não confirmou ${applied.downgraded} apontamento(s) bloqueante(s), que viraram importantes.`
                : `Segunda opinião (${second.agent}) confirmou os apontamentos bloqueantes.`,
            );
          } catch (error) {
            attempts = [...attempts, ...((error as { attempts?: AgentAttempt[] }).attempts ?? [])];
            notes.push('Segunda opinião indisponível: os bloqueantes não foram confirmados por outro agente.');
          }
        }
      } else notes.push('Nenhum arquivo analisável.');
      let decision = decide(findings, settings.blockOn, !diff.truncated && diff.files.length > 0);
      if (settings.checks.enabled && checks) {
        const summaryOfChecks = checkSummary(checks);
        if (summaryOfChecks.failing.length) {
          decision = applyChecks(decision, summaryOfChecks.failing.length, settings.checks.onFailure);
          notes.push(`${summaryOfChecks.failing.length} check(s) falhando: ${summaryOfChecks.failing.map((c) => c.name).slice(0, 8).join(', ')}.`);
        }
        if (summaryOfChecks.pending.length) notes.push(`${summaryOfChecks.pending.length} check(s) ainda em andamento quando a revisão rodou.`);
      }
      decision = applyDecisionMode(decision, settings.decisionMode, own);
      const payload = buildPayload({ summary, findings, decision, notes, footer: settings.footer, focusNames: plan.names, checks: settings.checks.enabled ? checks : undefined });
      let status: 'simulated' | 'pending' | 'published' = settings.publishMode === 'review' ? 'pending' : 'simulated';
      let githubUrl: string | undefined;
      let sent = payload;
      if (settings.publishMode === 'auto') {
        const result = await this.submit(ref, payload);
        status = 'published';
        githubUrl = result.url;
        sent = result.payload;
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
        checks: checks ?? [],
        focuses: plan.focuses,
        promptIds,
      });
      this.store.log('info', `${key}: ${decision} (${status}) com ${agent || 'nenhum agente'}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      attempts = [...attempts, ...((error as { attempts?: AgentAttempt[] }).attempts ?? [])];
      this.store.failRound(roundId, message, attempts, agent, checks ?? []);
      this.store.log('error', `${key}: ${message}`);
      if (error instanceof GitHubError && (error.code === 'AUTH' || error.code === 'RATE_LIMIT')) throw error;
    } finally {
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
