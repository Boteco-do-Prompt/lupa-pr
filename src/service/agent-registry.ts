import { AgentError, emptyProbe, installUrls, isProviderWide, isUnavailable, loginCommands, providerCapabilities, redact, type Fetch } from './agents.ts';
import { claudeAliases, listModels } from './models.ts';
import { checkExecutable, resetShellPath, searchDirs, shellPathState, type Runner } from './process.ts';
import { MAX_AGENT_NAME, MAX_AGENTS, MODEL_NAME, reconcileAgents, slugify } from './settings.ts';
import { Store } from './store.ts';
import {
  providerIds,
  providerLabels,
  type AgentDraft,
  type AgentInfo,
  type AgentSetting,
  type AgentStatus,
  type ModelList,
  type ProviderDiagnostics,
  type ProviderId,
  type ProviderInfo,
  type ProviderProbe,
  type ProviderSetting,
} from './types.ts';

const sourceText: Record<string, string> = {
  custom: 'caminho manual',
  path: 'PATH do aplicativo',
  shell: 'PATH do shell de login',
  known: 'pasta de instalação conhecida',
  service: 'serviço local',
};

export const providerKey = (id: ProviderId) => `provider:${id}`;

const hasModel = (models: readonly string[], model: string) => models.includes(model) || models.includes(model + ':latest');

export const confirmFirst = (agents: AgentSetting[], id: string) => [...agents.filter((a) => a.id === id), ...agents.filter((a) => a.id !== id)];

const AGENT_CACHE_MS = 5 * 60_000;
const MAX_PAUSE_MS = 6 * 3_600_000;

const MODEL_CACHE_MS = 10 * 60_000;

type Cooldowns = ReturnType<Store['agentCooldowns']>;

type AgentRegistryDeps = {
  store: Store;
  run: Runner;
  fetchImpl: Fetch;
  now: () => Date;
  detect: (providers: Record<ProviderId, ProviderSetting>) => Promise<ProviderProbe[]>;
  changed: () => void;
};

export class AgentRegistry {
  private readonly store: Store;
  private readonly run: Runner;
  private readonly fetchImpl: Fetch;
  private readonly now: () => Date;
  private readonly detect: AgentRegistryDeps['detect'];
  private readonly changed: () => void;
  private detected: ProviderProbe[] = [];
  private detectedAt = 0;
  private detecting: Promise<void> | undefined;
  private readonly models = new Map<ProviderId, { at: number; list: ModelList }>();
  private readonly failuresInARow = new Map<string, number>();

  constructor(deps: AgentRegistryDeps) {
    this.store = deps.store;
    this.run = deps.run;
    this.fetchImpl = deps.fetchImpl;
    this.now = deps.now;
    this.detect = deps.detect;
    this.changed = deps.changed;
  }

  pathOf(provider: ProviderId) {
    return this.detected.find((p) => p.id === provider && p.source !== 'service')?.path ?? null;
  }

  forget() {
    this.detected = [];
    this.detectedAt = 0;
    this.models.clear();
    this.failuresInARow.clear();
    resetShellPath();
  }

  clearPauses(...keys: string[]) {
    for (const key of keys) this.failuresInARow.delete(key);
    this.store.clearAgentStatus(...keys);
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
    if (!force && this.detected.length && this.now().getTime() - this.detectedAt < AGENT_CACHE_MS) return this.agentInfos();
    if (force && this.detecting) await this.detecting.catch(() => undefined);
    this.detecting ??= (async () => {
      try {
        this.detected = await this.detect(this.store.settings().providers);
        this.detectedAt = this.now().getTime();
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
    this.failuresInARow.clear();
    this.store.log('info', 'Agentes: nova busca pedida (PATH do shell, pastas conhecidas e caminhos manuais).');
    await this.refreshAgents(true);
    const usable = new Set(this.detected.filter((p) => p.installed && !p.error && p.authenticated !== false).map((p) => p.id));
    const agents = this.store.settings().agents.filter((a) => usable.has(a.provider));
    this.clearPauses(...[...usable].map(providerKey), ...agents.map((a) => a.id));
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
    if (valid.provider !== current.provider || valid.model !== current.model) this.clearPauses(id);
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

  private growingPause(key: string) {
    const failures = this.failuresInARow.get(key) ?? 0;
    this.failuresInARow.set(key, failures + 1);
    return new Date(this.now().getTime() + Math.min(MAX_PAUSE_MS, AGENT_CACHE_MS * 2 ** failures));
  }

  readonly onAgentSuccess = (agent: AgentSetting) => {
    this.failuresInARow.delete(agent.id);
    this.failuresInARow.delete(providerKey(agent.provider));
  };

  readonly onAgentFailure = (agent: AgentSetting, error: AgentError) => {
    const message = redact(error.message);
    const key = isProviderWide(error.kind) ? providerKey(agent.provider) : agent.id;
    const until = error.retryAt ?? (isUnavailable(error.kind) ? this.growingPause(key) : null);
    if (until) this.store.setAgentStatus(key, until, message);
    this.store.log('warn', agent.name === providerLabels[agent.provider] ? message : `${agent.name}: ${message}`);
  };
}
