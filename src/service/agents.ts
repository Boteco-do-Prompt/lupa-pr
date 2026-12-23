import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { promptLimit } from './context.ts';
import { CancelledError, checkExecutable, CommandError, isCancelled, locateExecutable, pathWith, type Located, type Runner } from './process.ts';
import { count } from './text.ts';
import { providerIds, providerLabels, type AgentAttempt, type AgentInfo, type AgentSetting, type AgentUsage, type ProviderId, type ProviderProbe, type ProviderSetting } from './types.ts';

const AGENT_TIMEOUT_MS = 15 * 60_000;
export const OLLAMA_URL = 'http://127.0.0.1:11434';
const DEFAULT_COOLDOWN_MS = 60 * 60_000;
const AUTH_COOLDOWN_MS = 10 * 60_000;

export const loginCommands: Record<ProviderId, string | null> = {
  claude: 'claude',
  codex: 'codex login',
  ollama: null,
};

export const installUrls: Record<ProviderId, string> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  ollama: 'https://ollama.com/download',
};

export const providerCapabilities: Record<ProviderId, string[]> = {
  claude: ['Resposta em JSON validada por schema', 'Roda sem ferramentas e sem MCP', 'Não guarda sessão'],
  codex: ['Resposta em JSON validada por schema', 'Sandbox somente leitura, sem shell', 'Sem busca na web, plugins e apps'],
  ollama: ['Roda na sua máquina, sem conta', 'Resposta em JSON por schema', 'Usa os modelos já baixados'],
};

export type JsonSchema = Record<string, unknown>;
export type AgentCall = { provider: ProviderId; prompt: string; model: string; schema: JsonSchema; signal?: AbortSignal; onUsage?: (usage: AgentUsage) => void };
export type AgentExecutor = (call: AgentCall) => Promise<unknown>;
export type CommandResolver = (provider: ProviderId) => string | null;

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(sk|rk|pk)-[A-Za-z0-9_-]{8,}/g, '[chave oculta]'],
  [/\bsk-ant-[A-Za-z0-9_-]{8,}/g, '[chave oculta]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})/g, '[token oculto]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{8,}/g, '[token oculto]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[chave oculta]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [oculto]'],
  [/\b(api[_-]?key|token|secret|password|senha)(\s*[:=]\s*)\S+/gi, '$1$2[oculto]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[e-mail oculto]'],
];

export function redact(text: string) {
  let result = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) result = result.replace(pattern, replacement);
  return result;
}

export type FailureKind = 'quota' | 'auth' | 'missing' | 'model' | 'timeout' | 'invalid' | 'other';

export class AgentError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
    readonly retryAt: Date | null = null,
  ) {
    super(message);
  }
}

export class AgentsUnavailable extends AgentError {
  constructor(readonly attempts: AgentAttempt[]) {
    super('missing', 'Nenhum agente de IA disponível. Confira a ordem e os provedores em Agentes.');
  }
}

export type Fetch = typeof fetch;

export function claudeArgs(model: string, schema: JsonSchema) {
  const args = ['-p', '--tools', '', '--disallowedTools', 'mcp__*', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json', '--json-schema', JSON.stringify(schema)];
  if (model) args.push('--model', model);
  return args;
}

export function codexArgs(model: string, schemaFile: string, outputFile: string) {
  const args = ['exec', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only'];
  for (const feature of ['shell_tool', 'hooks', 'plugins', 'apps', 'browser_use', 'computer_use', 'multi_agent', 'skill_mcp_dependency_install'])
    args.push('--disable', feature);
  args.push('-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '--output-schema', schemaFile, '-o', outputFile);
  if (model) args.push('--model', model);
  args.push('-');
  return args;
}

const claudeEnvelope = z.object({
  is_error: z.boolean().optional(),
  result: z.unknown().optional(),
  structured_output: z.unknown().optional(),
  subtype: z.string().optional(),
  usage: z
    .object({
      input_tokens: z.number(),
      cache_creation_input_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
      output_tokens: z.number(),
    })
    .optional()
    .catch(undefined),
});

export function codexTokens(out: string) {
  const total = Number(/tokens used:?\s*([\d.,]+)/i.exec(out)?.[1]?.replace(/\D/g, ''));
  return total > 0 ? total : null;
}

export function relevantLine(detail: string, fallback: string) {
  const lines = detail.split('\n').map((l) => l.trim()).filter(Boolean);
  const pick =
    lines.findLast((l) => /usage limit|rate limit|quota|limite/i.test(l)) ??
    lines.findLast((l) => /^error:/i.test(l)) ??
    lines.findLast((l) => /error/i.test(l)) ??
    lines[0];
  return (pick ?? fallback).replace(/^ERROR:\s*/i, '').slice(0, 300);
}

export function parseRetryAt(text: string, now = new Date()): Date | null {
  const match = /try again (?:at|after) ([^.\n]+?)(?:\.|$)/im.exec(text);
  if (match) {
    const cleaned = match[1]!.replace(/(\d+)(st|nd|rd|th)/g, '$1').replace(/\s+/g, ' ').trim();
    const parsed = new Date(cleaned);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > now.getTime()) return parsed;
  }
  const minutes = /try again in (\d+)\s*(minute|min|hour|h)/i.exec(text);
  if (minutes) return new Date(now.getTime() + Number(minutes[1]) * (/^h/i.test(minutes[2]!) ? 3_600_000 : 60_000));
  return null;
}

const MODEL_PROBLEM =
  /issue with the selected model|\bmodel\b.{0,120}?(?:is not supported|is not available|not found|does not exist)|(?:unknown|invalid|unsupported) model|model_not_found/i;

export function modelError(label: string, model: string, now = new Date()) {
  const which = model ? `o modelo “${model}” não existe` : 'o modelo escolhido não existe';
  return new AgentError('model', `${label}: ${which} ou não está disponível para a sua conta. Escolha outro em Agentes.`, new Date(now.getTime() + DEFAULT_COOLDOWN_MS));
}

export function classify(label: string, detail: string, code: string, now = new Date(), model = ''): AgentError {
  const line = redact(relevantLine(detail, code));
  if (code === 'MISSING_TOOL') return new AgentError('missing', `${label} não está instalado.`);
  if (code === 'NOT_EXECUTABLE') return new AgentError('missing', `${label} foi encontrado, mas o arquivo não tem permissão de execução.`);
  if (code === 'UNSUPPORTED_TOOL') return new AgentError('missing', `${label} foi encontrado, mas o atalho ${detail} não pode ser executado. Instale a versão nativa (.exe).`);
  if (code === 'TIMEOUT') return new AgentError('timeout', `${label} demorou mais de 15 minutos.`);
  if (/usage limit|rate limit|quota|too many requests|429|credit/i.test(detail))
    return new AgentError('quota', `${label} sem cota: ${line}`, parseRetryAt(detail, now) ?? new Date(now.getTime() + DEFAULT_COOLDOWN_MS));
  if (/not logged|log in|login|unauthori|authenticat|credential|401/i.test(detail))
    return new AgentError('auth', `${label} não está autenticado. Faça login no terminal.`, new Date(now.getTime() + AUTH_COOLDOWN_MS));
  if (MODEL_PROBLEM.test(detail)) return modelError(label, model, now);
  return new AgentError('other', `${label} falhou: ${line}`);
}

export function commandFor(provider: ProviderId, resolve: CommandResolver) {
  const path = resolve(provider);
  return path ? { command: path, env: pathWith(dirname(path)) } : { command: provider, env: undefined };
}

export function createExecutor(run: Runner, fetchImpl: Fetch = fetch, resolve: CommandResolver = () => null): AgentExecutor {
  return async ({ provider, prompt, model, schema, signal, onUsage }) => {
    if (prompt.length > promptLimit(provider)) throw new AgentError('other', 'O prompt excede o limite do agente. Reduza as instruções ou os focos.');
    const label = providerLabels[provider];
    if (signal?.aborted) throw new CancelledError();
    const workdir = mkdtempSync(join(tmpdir(), 'lupa-pr-'));
    const fail = (error: unknown): never => {
      if (isCancelled(error)) throw new CancelledError();
      if (error instanceof CommandError) throw classify(label, error.detail, error.code, new Date(), model);
      throw error;
    };
    try {
      if (provider === 'claude') {
        const target = commandFor('claude', resolve);
        const out = await run(target.command, claudeArgs(model, schema), { input: prompt, cwd: workdir, timeoutMs: AGENT_TIMEOUT_MS, env: target.env, signal }).catch(fail);
        const data = claudeEnvelope.parse(JSON.parse(out));
        const u = data.usage;
        if (u) onUsage?.({ total: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + u.output_tokens, output: u.output_tokens });
        if (data.is_error) throw classify(label, String(data.result ?? data.subtype ?? ''), 'EXIT_1', new Date(), model);
        return data.structured_output ?? data.result;
      }
      if (provider === 'codex') {
        const schemaFile = join(workdir, 'schema.json');
        const outputFile = join(workdir, 'output.json');
        writeFileSync(schemaFile, JSON.stringify(schema));
        const target = commandFor('codex', resolve);
        const out = await run(target.command, codexArgs(model, schemaFile, outputFile), { input: prompt, cwd: workdir, timeoutMs: AGENT_TIMEOUT_MS, env: target.env, signal, mergeStderr: true }).catch(fail);
        const total = codexTokens(out);
        if (total) onUsage?.({ total, output: null });
        if (!existsSync(outputFile)) throw classify(label, out, 'NO_OUTPUT', new Date(), model);
        return readFileSync(outputFile, 'utf8');
      }
      if (!model) throw new AgentError('model', 'O Ollama precisa de um modelo baixado. Escolha um em Agentes.');
      let response: Response;
      try {
        response = await fetchImpl(OLLAMA_URL + '/api/generate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model, prompt, stream: false, format: schema, options: { temperature: 0, num_ctx: 32768 } }),
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(AGENT_TIMEOUT_MS)]) : AbortSignal.timeout(AGENT_TIMEOUT_MS),
        });
      } catch (error) {
        if (signal?.aborted) throw new CancelledError();
        if (error instanceof Error && error.name === 'TimeoutError') throw new AgentError('timeout', `${label} demorou mais de 15 minutos.`);
        throw new AgentError('missing', 'Ollama não está rodando.');
      }
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 200);
        if (response.status === 404 || MODEL_PROBLEM.test(detail)) throw modelError(label, model);
        throw new AgentError('other', `Ollama respondeu ${response.status}: ${detail}`);
      }
      const data = z.object({ response: z.string(), prompt_eval_count: z.number().optional(), eval_count: z.number().optional() }).parse(await response.json());
      if (data.eval_count !== undefined) onUsage?.({ total: (data.prompt_eval_count ?? 0) + data.eval_count, output: data.eval_count });
      return data.response;
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  };
}

const VERSION_TIMEOUT_MS = 20_000;
const AUTH_TIMEOUT_MS = 20_000;
const OLLAMA_PROBE_MS = 3_000;

export type DetectOptions = {
  run: Runner;
  fetchImpl?: Fetch;
  providers?: Partial<Record<ProviderId, ProviderSetting>>;
  now?: () => Date;
  locate?: (name: string) => Located | null;
  check?: (file: string) => string | null;
};

const claudeAuthSchema = z.object({ loggedIn: z.boolean(), authMethod: z.string().optional(), apiProvider: z.string().optional() });

const authMethodText: Record<string, string> = {
  'claude.ai': 'conta Claude (claude.ai)',
  oauth_token: 'token OAuth',
  api_key: 'chave de API',
  console: 'Claude Console',
  bedrock: 'Amazon Bedrock',
  vertex: 'Google Vertex AI',
  foundry: 'Microsoft Foundry',
};

function versionError(label: string, error: unknown) {
  if (!(error instanceof CommandError)) return `${label} falhou ao informar a versão.`;
  if (error.code === 'TIMEOUT') return `${label} não respondeu ao --version em ${VERSION_TIMEOUT_MS / 1000} s. Pode ser a primeira execução depois de uma atualização; tente de novo.`;
  if (error.code === 'NOT_EXECUTABLE') return `${label} foi encontrado, mas o arquivo não tem permissão de execução.`;
  if (error.code === 'MISSING_TOOL') return `${label} foi encontrado, mas não pôde ser iniciado.`;
  if (/env: .?node.?: No such file|node: not found|node: command not found/i.test(error.detail))
    return `${label} precisa do Node.js, que não foi encontrado junto do executável nem no PATH.`;
  return `${label} falhou ao informar a versão: ${redact(relevantLine(error.detail, error.code))}`;
}

async function probeCli(id: 'claude' | 'codex', options: DetectOptions): Promise<Partial<ProviderProbe>> {
  const label = providerLabels[id];
  const custom = options.providers?.[id]?.path.trim() ?? '';
  let located: Located | null;
  if (custom) {
    const problem = (options.check ?? checkExecutable)(custom);
    if (problem) return { installed: false, path: custom, source: 'custom', error: `Caminho informado para ${label}: ${problem}`, detail: 'Caminho manual inválido' };
    located = { path: custom, source: 'custom' };
  } else located = (options.locate ?? locateExecutable)(id);
  if (!located) return { installed: false, error: null, detail: 'Não encontrado no PATH nem nas pastas de instalação conhecidas' };
  const env = pathWith(dirname(located.path));
  let version: string;
  try {
    version = (await options.run(located.path, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS, env })).trim().split('\n')[0]?.trim() ?? '';
  } catch (error) {
    return { installed: true, path: located.path, source: located.source, error: versionError(label, error), detail: 'Encontrado, mas não respondeu' };
  }
  const versionText = (/\d+\.\d+[\w.+-]*/.exec(version)?.[0] ?? version).slice(0, 60);
  let authenticated: boolean | null = null;
  let authDetail: string | null = null;
  if (id === 'claude') {
    let out = '';
    try {
      out = await options.run(located.path, ['auth', 'status'], { timeoutMs: AUTH_TIMEOUT_MS, env });
    } catch (error) {
      out = error instanceof CommandError ? error.detail : '';
    }
    const parsed = claudeAuthSchema.safeParse((() => {
      try {
        return JSON.parse(out.slice(out.indexOf('{')));
      } catch {
        return null;
      }
    })());
    if (parsed.success) {
      authenticated = parsed.data.loggedIn;
      const method = parsed.data.authMethod ?? parsed.data.apiProvider;
      authDetail = authenticated ? (method ? `Login com ${authMethodText[method] ?? 'outro método'}` : 'Login ativo') : 'Sem login';
    } else authDetail = 'Não foi possível confirmar o login (versão antiga do Claude Code?).';
  } else {
    let out = '';
    let ok = false;
    try {
      out = await options.run(located.path, ['login', 'status'], { timeoutMs: AUTH_TIMEOUT_MS, env, mergeStderr: true });
      ok = true;
    } catch (error) {
      out = error instanceof CommandError ? error.detail : '';
    }
    if (/not logged in/i.test(out)) {
      authenticated = false;
      authDetail = 'Sem login';
    } else if (/logged in/i.test(out) || ok) {
      authenticated = /logged in/i.test(out) ? true : null;
      authDetail = /chatgpt/i.test(out) ? 'Login com ChatGPT' : /api key/i.test(out) ? 'Login com chave de API' : authenticated ? 'Login ativo' : 'Não foi possível confirmar o login.';
    } else authDetail = 'Não foi possível confirmar o login.';
  }
  return { installed: true, path: located.path, source: located.source, version: versionText || null, authenticated, authDetail, detail: version.slice(0, 120), error: null };
}

async function probeOllama(options: DetectOptions): Promise<Partial<ProviderProbe>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const custom = options.providers?.ollama?.path.trim() ?? '';
  const located: Located | null = custom && !(options.check ?? checkExecutable)(custom) ? { path: custom, source: 'custom' } : (options.locate ?? locateExecutable)('ollama');
  try {
    const response = await fetchImpl(OLLAMA_URL + '/api/tags', { signal: AbortSignal.timeout(OLLAMA_PROBE_MS) });
    const data = z.object({ models: z.array(z.object({ name: z.string() })) }).parse(await response.json());
    let version: string | null = null;
    try {
      const info = z.object({ version: z.string() }).parse(await (await fetchImpl(OLLAMA_URL + '/api/version', { signal: AbortSignal.timeout(OLLAMA_PROBE_MS) })).json());
      version = info.version.slice(0, 40);
    } catch {
      version = null;
    }
    const models = data.models.map((m) => m.name).slice(0, 100);
    return {
      installed: true,
      path: located?.path ?? null,
      source: located ? located.source : 'service',
      version,
      authenticated: true,
      authDetail: 'Não precisa de login',
      models,
      detail: models.length ? count(models.length, 'modelo baixado', 'modelos baixados') : 'Nenhum modelo baixado',
      error: null,
    };
  } catch {
    return {
      installed: !!located,
      path: located?.path ?? null,
      source: located?.source ?? null,
      authenticated: null,
      detail: located ? 'Instalado, mas o serviço não está rodando' : 'Não encontrado e o serviço não responde em 127.0.0.1:11434',
      error: null,
    };
  }
}

export function emptyProbe(id: ProviderId): ProviderProbe {
  return {
    id,
    installed: false,
    authenticated: null,
    version: null,
    path: null,
    source: null,
    detail: '',
    error: null,
    authDetail: null,
    models: [],
    checkedAt: null,
    durationMs: null,
  };
}

export async function detectProviders(options: DetectOptions): Promise<ProviderProbe[]> {
  const now = options.now ?? (() => new Date());
  const probe = async (id: ProviderId): Promise<ProviderProbe> => {
    const started = Date.now();
    let found: Partial<ProviderProbe>;
    try {
      found = id === 'ollama' ? await probeOllama(options) : await probeCli(id, options);
    } catch (error) {
      found = { error: redact(`Falha inesperada ao verificar ${providerLabels[id]}: ${error instanceof Error ? error.message : String(error)}`) };
    }
    return { ...emptyProbe(id), ...found, checkedAt: now().toISOString(), durationMs: Date.now() - started };
  };
  return Promise.all(providerIds.map(probe));
}

export type RankedResult = { value: unknown; agent: AgentSetting; attempts: AgentAttempt[] };

const PROVIDER_WIDE: readonly FailureKind[] = ['auth', 'missing'];

export function isProviderWide(kind: FailureKind) {
  return PROVIDER_WIDE.includes(kind);
}

const UNAVAILABLE: readonly FailureKind[] = ['quota', 'missing', 'auth', 'model'];

export function isUnavailable(kind: FailureKind) {
  return UNAVAILABLE.includes(kind);
}

export async function runRanked(input: {
  order: AgentSetting[];
  agents: AgentInfo[];
  exclude?: string[];
  role: AgentAttempt['role'];
  prompt: string | ((agent: AgentSetting) => string);
  schema: JsonSchema;
  execute: AgentExecutor;
  parse: (value: unknown) => unknown;
  onFailure: (agent: AgentSetting, error: AgentError) => void;
  onSuccess?: (agent: AgentSetting) => void;
  now: Date;
  signal?: AbortSignal;
  onAttempt?: (agent: AgentSetting) => void;
}): Promise<RankedResult & { parsed: unknown }> {
  const attempts: AgentAttempt[] = [];
  const candidates = input.order.filter((a) => {
    if (!a.enabled || input.exclude?.includes(a.id)) return false;
    const info = input.agents.find((i) => i.id === a.id);
    return !!info?.available;
  });
  if (!candidates.length) throw new AgentsUnavailable([]);
  const blocked = new Set<ProviderId>();
  let unavailable = true;
  let last: Error | undefined;
  for (const candidate of candidates) {
    if (input.signal?.aborted) throw Object.assign(new CancelledError(), { attempts });
    if (blocked.has(candidate.provider)) continue;
    const attempt: Omit<AgentAttempt, 'ok'> = { agent: candidate.name, model: candidate.model, role: input.role };
    try {
      input.onAttempt?.(candidate);
      const prompt = typeof input.prompt === 'string' ? input.prompt : input.prompt(candidate);
      const value = await input.execute({ provider: candidate.provider, prompt, model: candidate.model, schema: input.schema, signal: input.signal, onUsage: (usage) => (attempt.usage = usage) });
      let parsed: unknown;
      try {
        parsed = input.parse(value);
      } catch {
        throw new AgentError('invalid', `${candidate.name} devolveu uma resposta fora do formato.`);
      }
      attempts.push({ ...attempt, ok: true });
      input.onSuccess?.(candidate);
      return { value, parsed, agent: candidate, attempts };
    } catch (error) {
      if (isCancelled(error) || input.signal?.aborted) throw Object.assign(new CancelledError(), { attempts });
      const agentError = error instanceof AgentError ? error : new AgentError('other', redact(error instanceof Error ? error.message : String(error)));
      if (!isUnavailable(agentError.kind)) unavailable = false;
      attempts.push({ ...attempt, ok: false, error: agentError.message });
      if (isProviderWide(agentError.kind)) blocked.add(candidate.provider);
      input.onFailure(candidate, agentError);
      last = agentError;
    }
  }
  if (unavailable) throw new AgentsUnavailable(attempts);
  throw Object.assign(last ?? Error('Falha nos agentes.'), { attempts });
}
