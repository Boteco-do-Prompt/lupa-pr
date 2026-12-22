import { dirname } from 'node:path';
import { z } from 'zod';
import { OLLAMA_URL, redact, type Fetch } from './agents.ts';
import { CommandError, pathWith, type Runner } from './process.ts';
import { providerLabels, type ModelList, type ModelOption, type ProviderId } from './types.ts';

const CATALOG_TIMEOUT_MS = 20_000;
const LOCAL_TIMEOUT_MS = 5_000;
const MAX_LOCAL_MODELS = 60;

const option = (id: string, label: string, description: string, unavailable: string | null = null): ModelOption => ({ id, label, description, unavailable });

export const claudeAliases: ModelOption[] = [
  option('opus', 'Opus', 'Versão mais recente do Opus: raciocínio mais profundo.'),
  option('sonnet', 'Sonnet', 'Versão mais recente do Sonnet: equilíbrio entre qualidade, velocidade e cota.'),
  option('haiku', 'Haiku', 'Versão mais recente do Haiku: rápido e econômico.'),
  option('fable', 'Fable', 'Versão mais recente do Fable.'),
  option('best', 'O melhor disponível', 'O mais capaz disponível; hoje equivale ao Opus.'),
  option('opus[1m]', 'Opus com contexto de 1 milhão', 'Para diffs muito grandes. A disponibilidade varia conforme o plano.'),
  option('sonnet[1m]', 'Sonnet com contexto de 1 milhão', 'Para diffs muito grandes. A disponibilidade varia conforme o plano.'),
];

const codexCatalogSchema = z.object({
  models: z.array(
    z.object({
      slug: z.string().min(1),
      display_name: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
      visibility: z.string().nullable().optional(),
      priority: z.number().nullable().optional(),
    }),
  ),
});

export function parseCodexCatalog(output: string): ModelOption[] {
  const data = codexCatalogSchema.parse(JSON.parse(output.slice(output.indexOf('{'))));
  return data.models
    .filter((m) => (m.visibility ?? 'list') === 'list')
    .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))
    .map((m) => option(m.slug, m.display_name?.trim() || m.slug, (m.description ?? '').trim().slice(0, 200)));
}

async function codexModels(run: Runner, path: string): Promise<ModelList> {
  const base = { provider: 'codex' as const, custom: true, defaultLabel: 'Padrão do Codex' };
  const env = pathWith(dirname(path));
  for (const [source, extra] of [['catalog', []], ['bundled', ['--bundled']]] as const) {
    try {
      const options = parseCodexCatalog(await run(path, ['debug', 'models', ...extra], { timeoutMs: CATALOG_TIMEOUT_MS, env }));
      if (!options.length) continue;
      return {
        ...base,
        source,
        options,
        note: source === 'catalog' ? 'Lista informada pelo Codex para a sua conta.' : 'O Codex não conseguiu atualizar a lista; estes são os modelos que vieram com a versão instalada.',
      };
    } catch (error) {
      if (error instanceof CommandError && error.code === 'MISSING_TOOL') throw error;
    }
  }
  return { ...base, source: 'unknown', options: [], note: 'Esta versão do Codex não informa a lista de modelos. Use o padrão ou digite o nome exato.' };
}

const tagsSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      size: z.number().optional(),
      details: z.object({ parameter_size: z.string().optional(), quantization_level: z.string().optional() }).partial().optional(),
    }),
  ),
});
const showSchema = z.object({ capabilities: z.array(z.string()).optional() });

const gigabytes = (bytes: number) => (bytes / 1e9).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' GB';

async function ollamaModels(fetchImpl: Fetch): Promise<ModelList> {
  const signal = () => AbortSignal.timeout(LOCAL_TIMEOUT_MS);
  let tags: z.infer<typeof tagsSchema>;
  try {
    tags = tagsSchema.parse(await (await fetchImpl(OLLAMA_URL + '/api/tags', { signal: signal() })).json());
  } catch {
    throw new Error('O Ollama não respondeu em 127.0.0.1:11434. Abra o Ollama e tente de novo.');
  }
  const canWrite = async (name: string) => {
    try {
      const response = await fetchImpl(OLLAMA_URL + '/api/show', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: name }), signal: signal() });
      const { capabilities } = showSchema.parse(await response.json());
      return !capabilities || capabilities.includes('completion');
    } catch {
      return true;
    }
  };
  const options = await Promise.all(
    tags.models.slice(0, MAX_LOCAL_MODELS).map(async (m) => {
      const facts = [m.details?.parameter_size && `${m.details.parameter_size} parâmetros`, m.details?.quantization_level, m.size && gigabytes(m.size)].filter(Boolean);
      return option(m.name, m.name, facts.join(' · '), (await canWrite(m.name)) ? null : 'Só gera embeddings: não escreve revisões.');
    }),
  );
  return {
    provider: 'ollama',
    source: 'local',
    options: options.sort((a, b) => Number(!!a.unavailable) - Number(!!b.unavailable) || a.id.localeCompare(b.id)),
    custom: false,
    defaultLabel: null,
    note: options.length ? 'Modelos já baixados nesta máquina.' : 'Nenhum modelo baixado. Rode “ollama pull qwen2.5-coder:7b” no terminal e atualize a lista.',
  };
}

export async function listModels(id: ProviderId, deps: { run: Runner; path: string | null; fetchImpl?: Fetch }): Promise<ModelList> {
  if (id === 'ollama') return ollamaModels(deps.fetchImpl ?? fetch);
  if (id === 'claude')
    return {
      provider: 'claude',
      source: 'aliases',
      options: claudeAliases,
      custom: true,
      defaultLabel: 'Padrão do Claude Code',
      note: 'O Claude Code não informa quais modelos a sua conta pode usar. Estes são os atalhos oficiais; para fixar uma versão, digite o nome exato. O teste confirma o acesso.',
    };
  if (!deps.path) throw new Error(`${providerLabels[id]} não foi encontrado nesta máquina.`);
  try {
    return await codexModels(deps.run, deps.path);
  } catch (error) {
    throw new Error(redact(`Não foi possível ler os modelos do ${providerLabels[id]}: ${error instanceof CommandError ? error.detail || error.code : (error as Error).message}`));
  }
}
