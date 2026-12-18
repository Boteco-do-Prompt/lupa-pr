import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { CommandError, type Runner } from './process.ts';
import { agentIds, type AgentAttempt, type AgentId, type AgentInfo, type AgentSetting } from './types.ts';

const AGENT_TIMEOUT_MS = 15 * 60_000;
const OLLAMA_URL = 'http://127.0.0.1:11434';
const DEFAULT_COOLDOWN_MS = 60 * 60_000;
const AUTH_COOLDOWN_MS = 10 * 60_000;

export const agentLabels: Record<AgentId, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  ollama: 'Ollama (local)',
};

export const loginCommands: Record<AgentId, string | null> = {
  claude: 'claude',
  codex: 'codex login',
  ollama: null,
};

export type JsonSchema = Record<string, unknown>;
export type AgentCall = { agent: AgentId; prompt: string; model: string; schema: JsonSchema };
export type AgentExecutor = (call: AgentCall) => Promise<unknown>;

export type FailureKind = 'quota' | 'auth' | 'missing' | 'timeout' | 'invalid' | 'other';

export class AgentError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
    readonly retryAt: Date | null = null,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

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
});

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

export function classify(label: string, detail: string, code: string, now = new Date()): AgentError {
  const line = relevantLine(detail, code);
  if (code === 'MISSING_TOOL') return new AgentError('missing', `${label} não está instalado.`);
  if (code === 'UNSUPPORTED_TOOL') return new AgentError('missing', `${label} foi encontrado, mas o atalho ${detail} não pode ser executado. Instale a versão nativa (.exe).`);
  if (code === 'TIMEOUT') return new AgentError('timeout', `${label} demorou mais de 15 minutos.`);
  if (/usage limit|rate limit|quota|too many requests|429|credit/i.test(detail))
    return new AgentError('quota', `${label} sem cota: ${line}`, parseRetryAt(detail, now) ?? new Date(now.getTime() + DEFAULT_COOLDOWN_MS));
  if (/not logged|log in|login|unauthori|authenticat|credential|401/i.test(detail))
    return new AgentError('auth', `${label} não está autenticado. Faça login no terminal.`, new Date(now.getTime() + AUTH_COOLDOWN_MS));
  return new AgentError('other', `${label} falhou: ${line}`);
}

export function createExecutor(run: Runner, fetchImpl: Fetch = fetch): AgentExecutor {
  return async ({ agent, prompt, model, schema }) => {
    const label = agentLabels[agent];
    const workdir = mkdtempSync(join(tmpdir(), 'lupa-pr-'));
    const fail = (error: unknown): never => {
      if (error instanceof CommandError) throw classify(label, error.detail, error.code);
      throw error;
    };
    try {
      if (agent === 'claude') {
        const out = await run('claude', claudeArgs(model, schema), { input: prompt, cwd: workdir, timeoutMs: AGENT_TIMEOUT_MS }).catch(fail);
        const data = claudeEnvelope.parse(JSON.parse(out));
        if (data.is_error) throw classify(label, String(data.result ?? data.subtype ?? ''), 'EXIT_1');
        return data.structured_output ?? data.result;
      }
      if (agent === 'codex') {
        const schemaFile = join(workdir, 'schema.json');
        const outputFile = join(workdir, 'output.json');
        writeFileSync(schemaFile, JSON.stringify(schema));
        const out = await run('codex', codexArgs(model, schemaFile, outputFile), { input: prompt, cwd: workdir, timeoutMs: AGENT_TIMEOUT_MS }).catch(fail);
        if (!existsSync(outputFile)) throw classify(label, out, 'NO_OUTPUT');
        return readFileSync(outputFile, 'utf8');
      }
      let response: Response;
      try {
        response = await fetchImpl(OLLAMA_URL + '/api/generate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: model || 'qwen2.5-coder:7b', prompt, stream: false, format: schema, options: { temperature: 0, num_ctx: 32768 } }),
          signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
        });
      } catch {
        throw new AgentError('missing', 'Ollama não está rodando.');
      }
      if (!response.ok) throw new AgentError('other', `Ollama respondeu ${response.status}: ${(await response.text()).slice(0, 200)}`);
      return z.object({ response: z.string() }).parse(await response.json()).response;
    } finally {
      rmSync(workdir, { recursive: true, force: true });
    }
  };
}

export async function detectAgents(run: Runner, fetchImpl: Fetch = fetch): Promise<Omit<AgentInfo, 'cooldownUntil' | 'lastError' | 'available'>[]> {
  const probe = async (id: AgentId) => {
    const base = { id, label: agentLabels[id], loginCommand: loginCommands[id] };
    if (id === 'ollama') {
      try {
        const response = await fetchImpl(OLLAMA_URL + '/api/tags', { signal: AbortSignal.timeout(2000) });
        const data = z.object({ models: z.array(z.object({ name: z.string() })) }).parse(await response.json());
        return { ...base, installed: true, authenticated: data.models.length > 0, detail: data.models.length ? data.models.map((m) => m.name).join(', ') : 'Nenhum modelo baixado' };
      } catch {
        return { ...base, installed: false, authenticated: false, detail: 'Não está rodando' };
      }
    }
    let version: string;
    try {
      version = (await run(id, ['--version'], { timeoutMs: 10_000 })).trim().split('\n')[0] ?? '';
    } catch {
      return { ...base, installed: false, authenticated: false, detail: 'Não instalado' };
    }
    let authenticated = false;
    try {
      if (id === 'claude') authenticated = z.object({ loggedIn: z.boolean() }).parse(JSON.parse(await run('claude', ['auth', 'status'], { timeoutMs: 15_000 }))).loggedIn;
      else authenticated = /logged in/i.test(await run('codex', ['login', 'status'], { timeoutMs: 15_000, mergeStderr: true }));
    } catch (error) {
      authenticated = error instanceof CommandError && /logged in/i.test(error.detail) && !/not logged/i.test(error.detail);
    }
    return { ...base, installed: true, authenticated, detail: version };
  };
  return Promise.all(agentIds.map(probe));
}

export type RankedResult = { value: unknown; agent: AgentId; attempts: AgentAttempt[] };

export async function runRanked(input: {
  order: AgentSetting[];
  agents: AgentInfo[];
  exclude?: AgentId[];
  role: AgentAttempt['role'];
  prompt: string;
  schema: JsonSchema;
  execute: AgentExecutor;
  parse: (value: unknown) => unknown;
  onFailure: (agent: AgentId, error: AgentError) => void;
  now: Date;
}): Promise<RankedResult & { parsed: unknown }> {
  const attempts: AgentAttempt[] = [];
  const candidates = input.order.filter((a) => {
    if (!a.enabled || input.exclude?.includes(a.id)) return false;
    const info = input.agents.find((i) => i.id === a.id);
    if (!info?.installed || !info.authenticated) return false;
    return !info.cooldownUntil || Date.parse(info.cooldownUntil) <= input.now.getTime();
  });
  if (!candidates.length) throw new AgentError('missing', 'Nenhum agente de IA disponível. Confira a ordem e o login em Agentes.');
  let last: Error | undefined;
  for (const candidate of candidates) {
    try {
      const value = await input.execute({ agent: candidate.id, prompt: input.prompt, model: candidate.model, schema: input.schema });
      let parsed: unknown;
      try {
        parsed = input.parse(value);
      } catch {
        throw new AgentError('invalid', `${agentLabels[candidate.id]} devolveu uma resposta fora do formato.`);
      }
      attempts.push({ agent: candidate.id, ok: true, role: input.role });
      return { value, parsed, agent: candidate.id, attempts };
    } catch (error) {
      const agentError = error instanceof AgentError ? error : new AgentError('other', error instanceof Error ? error.message : String(error));
      attempts.push({ agent: candidate.id, ok: false, error: agentError.message, role: input.role });
      input.onFailure(candidate.id, agentError);
      last = agentError;
    }
  }
  throw Object.assign(last ?? Error('Falha nos agentes.'), { attempts });
}
