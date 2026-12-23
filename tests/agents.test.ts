import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentError, classify, createExecutor, emptyProbe, runRanked } from '../src/service/agents.ts';
import { listModels, parseCodexCatalog } from '../src/service/models.ts';
import { CommandError, type Runner } from '../src/service/process.ts';
import { normalizeSettings, reconcileAgents } from '../src/service/settings.ts';
import { Store } from '../src/service/store.ts';
import { providerIds, type AgentInfo, type AgentSetting, type ProviderId, type ProviderProbe } from '../src/service/types.ts';
import { setup, SHA2, diffWith } from './hub.ts';

const OLLAMA_READY: Partial<ProviderProbe> = { installed: true, authenticated: true, source: 'service', models: ['qwen2.5-coder:7b', 'llama3.2:latest'] };

const probes = (over: Partial<Record<ProviderId, Partial<ProviderProbe>>>) =>
  providerIds.map((id): ProviderProbe => ({ ...emptyProbe(id), checkedAt: '2026-12-16T12:00:00.000Z', ...over[id] }));

const ready: Partial<ProviderProbe> = { installed: true, authenticated: true };

const failingFetch = (async () => {
  throw new Error('ECONNREFUSED');
}) as unknown as typeof fetch;

const missingTool: Runner = async (command) => {
  throw new CommandError('MISSING_TOOL', command);
};

test('instalação nova: só vira agente o provedor que funciona, e o que é excluído não volta', () => {
  const fresh = normalizeSettings({});
  assert.deepEqual(fresh.agents, []);
  const first = reconcileAgents(fresh, probes({ claude: ready, codex: { installed: true, authenticated: false } }))!;
  assert.deepEqual(first.agents.map((a) => [a.id, a.name, a.provider, a.enabled]), [['claude', 'Claude Code', 'claude', true]]);
  assert.deepEqual([first.providers.claude.seen, first.providers.codex.seen, first.providers.ollama.seen], [true, false, false]);

  const later = reconcileAgents(first, probes({ claude: ready, codex: ready }))!;
  assert.deepEqual(later.agents.map((a) => a.id), ['claude', 'codex'], 'quando o login aparece, o agente entra no fim da ordem');
  const removed = { agents: later.agents.filter((a) => a.id !== 'codex'), providers: later.providers };
  assert.equal(reconcileAgents(removed, probes({ claude: ready, codex: ready })), null, 'quem o usuário excluiu não volta sozinho');
  assert.equal(reconcileAgents(fresh, providerIds.map(emptyProbe)), null, 'sem verificação concluída nada muda');

  const local = reconcileAgents(fresh, probes({ ollama: OLLAMA_READY }))!;
  assert.deepEqual(local.agents.map((a) => [a.provider, a.model]), [['ollama', 'qwen2.5-coder:7b']]);
  assert.equal(reconcileAgents(fresh, probes({ ollama: { ...OLLAMA_READY, models: ['llama3.2:latest'] } })), null, 'sem o modelo sugerido, quem escolhe é o usuário');
});

test('configuração antiga: a ordem e as personalizações ficam, e o provedor ausente sai da lista', () => {
  const legacy = normalizeSettings({
    agents: [
      { id: 'codex', enabled: true, model: 'gpt-x', path: '' },
      { id: 'claude', enabled: true, model: '', path: '' },
      { id: 'ollama', enabled: true, model: 'qwen2.5-coder:7b', path: '' },
    ],
  });
  assert.deepEqual(legacy.agents.map((a) => [a.id, a.name, a.model]), [['codex', 'Codex', 'gpt-x'], ['claude', 'Claude Code', ''], ['ollama', 'Ollama', 'qwen2.5-coder:7b']]);
  const next = reconcileAgents(legacy, probes({ claude: ready }))!;
  assert.deepEqual(next.agents.map((a) => a.id), ['codex', 'claude'], 'o Codex personalizado fica mesmo ausente; o Ollama intocado sai');
  assert.equal(next.removed[0]?.name, 'Ollama');
  const installed = reconcileAgents(next, probes({ claude: ready, ollama: OLLAMA_READY }))!;
  assert.deepEqual(installed.agents.map((a) => a.id), ['codex', 'claude', 'ollama'], 'instalado depois, ele volta');

  const paths = normalizeSettings({ agents: [{ id: 'claude', enabled: false, model: '', path: '/opt/claude' }, { id: 'ollama', enabled: false, model: '', path: '' }] });
  assert.equal(paths.providers.claude.path, '/opt/claude');
  assert.deepEqual(paths.agents.map((a) => [a.id, a.enabled]), [['claude', false]]);
  assert.equal(paths.providers.ollama.seen, true, 'Ollama que já estava desligado não reaparece ligado');
});

test('agentes: criar, editar, ordenar e excluir, com validação do provedor e do modelo', async () => {
  const t = setup();
  try {
    await t.service.agents.refreshAgents();
    assert.deepEqual(t.service.agents.agentInfos().map((a) => a.id), ['claude', 'codex']);
    assert.throws(() => t.service.agents.createAgent({ name: ' ', provider: 'claude', model: '' }), /Dê um nome/);
    assert.throws(() => t.service.agents.createAgent({ name: 'claude code', provider: 'claude', model: '' }), /Já existe um agente/);
    assert.throws(() => t.service.agents.createAgent({ name: 'X', provider: 'claude', model: '--tools all' }), /caracteres que nenhum provedor aceita/);
    assert.throws(() => t.service.agents.createAgent({ name: 'Local', provider: 'ollama', model: 'llama3.2' }), /Ollama não está pronto para uso\. Instale o Ollama/);

    t.service.agents.createAgent({ name: 'Revisão rápida', provider: 'claude', model: 'haiku' });
    assert.deepEqual(t.service.agents.agentInfos().map((a) => [a.id, a.available]), [['claude', true], ['codex', true], ['revisao-rapida', true]]);
    assert.deepEqual(t.service.agents.agentInfos().map((a) => a.modelLabel), ['Padrão do Claude Code', 'Padrão do Codex', 'Haiku'], 'a lista mostra o nome do modelo, não o identificador');

    t.probes.ollama = OLLAMA_READY;
    await t.service.agents.rediscoverAgents();
    assert.equal(t.service.agents.agentInfos().at(-1)!.id, 'ollama', 'o Ollama entra sozinho quando passa a funcionar');
    assert.throws(() => t.service.agents.createAgent({ name: 'Local', provider: 'ollama', model: '' }), /Escolha um dos modelos baixados/);
    assert.throws(() => t.service.agents.createAgent({ name: 'Local', provider: 'ollama', model: 'nao-tem' }), /não está baixado/);
    t.service.agents.createAgent({ name: 'Local', provider: 'ollama', model: 'llama3.2' });
    assert.equal(t.service.agents.agentInfos().at(-1)!.status, 'available', 'a etiqueta latest é implícita');

    t.service.agents.moveAgent('revisao-rapida', -1);
    t.service.agents.setDefaultAgent('codex');
    assert.deepEqual(t.service.agents.agentInfos().map((a) => a.id), ['codex', 'claude', 'revisao-rapida', 'ollama', 'local']);
    t.service.agents.updateAgent('claude', { enabled: false });
    t.service.agents.updateAgent('revisao-rapida', { name: 'Rápida', model: 'sonnet' });
    assert.deepEqual(t.service.agents.agentInfos().map((a) => [a.name, a.model, a.status]).slice(1, 3), [['Claude Code', '', 'disabled'], ['Rápida', 'sonnet', 'available']]);

    t.store.seeRepo('time/app');
    t.service.setRepoOverrides('time/app', { agent: 'revisao-rapida', model: 'opus', publishMode: 'auto' });
    t.service.updateSettings({ confirmAgent: 'revisao-rapida' });
    assert.equal(t.service.agents.agentInfos().find((a) => a.id === 'revisao-rapida')!.repos, 1);
    assert.equal(t.service.agents.deleteAgent('revisao-rapida'), 1, 'informa quantos repositórios perderam a preferência');
    assert.deepEqual(t.store.repoOverrides('time/app'), { publishMode: 'auto' });
    assert.equal(t.store.settings().confirmAgent, '');
    t.service.agents.deleteAgent('claude');
    await t.service.agents.rediscoverAgents();
    assert.deepEqual(t.service.agents.agentInfos().map((a) => a.id), ['codex', 'ollama', 'local'], 'excluído continua excluído depois de procurar de novo');
  } finally {
    t.cleanup();
  }
});

test('agente de provedor que deixou de funcionar continua na lista, sem parecer disponível', async () => {
  const t = setup();
  try {
    await t.service.agents.refreshAgents();
    t.service.agents.createAgent({ name: 'Rápida', provider: 'claude', model: 'haiku' });
    t.probes.claude = { installed: false, authenticated: null, path: null };
    await t.service.agents.rediscoverAgents();
    const rapid = t.service.agents.agentInfos().find((a) => a.name === 'Rápida')!;
    assert.deepEqual([rapid.status, rapid.available], ['missing', false]);
    assert.match(rapid.reason!, /Instale pelo site oficial/);
    t.service.agents.updateAgent(rapid.id, { name: 'Leve', enabled: false });
    assert.equal(t.service.agents.agentInfos().find((a) => a.id === rapid.id)!.name, 'Leve', 'renomear e desligar funcionam com o provedor fora do ar');
    assert.throws(() => t.service.agents.updateAgent(rapid.id, { model: 'opus' }), /não está pronto/);
    await assert.rejects(t.service.agents.providerModels('claude'), /Instale pelo site oficial/);
  } finally {
    t.cleanup();
  }
});

test('falha de login pausa o provedor inteiro; cota e modelo pausam só o agente', async () => {
  const t = setup();
  try {
    await t.service.agents.refreshAgents();
    t.service.agents.createAgent({ name: 'Rápida', provider: 'claude', model: 'haiku' });
    t.service.agents.moveAgent('rapida', -1);
    t.behavior.fail.claude = new AgentError('quota', 'Claude Code sem cota', new Date('2026-12-16T15:00:00Z'));
    await t.cycle();
    assert.deepEqual(t.lastRound().attempts.map((a) => a.agent), ['Claude Code', 'Rápida', 'Codex'], 'sem cota em um modelo, o outro agente do mesmo provedor ainda é tentado');
    assert.deepEqual(t.service.agents.providerInfos()[0]!.status, 'available');

    t.tick(4 * 3_600_000);
    t.behavior.fail.claude = new AgentError('auth', 'Claude Code não está autenticado.', new Date(t.now().getTime() + 600_000));
    t.hub.pulls[0]!.head = SHA2;
    t.hub.diffs[SHA2] = diffWith('// novo');
    await t.cycle();
    assert.deepEqual(t.lastRound().attempts.map((a) => a.agent), ['Claude Code', 'Codex'], 'sem login não adianta tentar o mesmo provedor');
    assert.equal(t.service.agents.providerInfos()[0]!.status, 'cooldown');
    assert.deepEqual(t.service.agents.agentInfos().map((a) => a.status), ['cooldown', 'cooldown', 'available']);

    t.behavior.fail = {};
    const result = await t.service.trials.testAgent({ id: 'claude' });
    assert.equal(result.ok, true);
    assert.deepEqual(t.service.agents.agentInfos().map((a) => a.status), ['available', 'available', 'available'], 'teste que dá certo tira da pausa');
  } finally {
    t.cleanup();
  }
});

test('segunda opinião: quem confere pode ser escolhido e nunca é quem revisou', async () => {
  const t = setup();
  try {
    await t.service.agents.refreshAgents();
    t.service.agents.createAgent({ name: 'Conferente', provider: 'claude', model: 'opus' });
    t.store.saveSettings({ secondOpinion: true, confirmAgent: 'conferente' });
    assert.deepEqual(t.service.agents.agentInfos().map((a) => [a.id, a.active, a.confirms]), [['claude', true, false], ['codex', false, false], ['conferente', false, true]]);
    await t.cycle();
    assert.deepEqual(t.calls.map((c) => [c.provider, c.model]), [['claude', ''], ['claude', 'opus']]);
    assert.deepEqual(t.lastRound().attempts.map((a) => [a.agent, a.model, a.role]), [['Claude Code', '', 'review'], ['Conferente', 'opus', 'second-opinion']]);
    t.store.saveSettings({ confirmAgent: 'claude' });
    assert.deepEqual(t.service.agents.agentInfos().map((a) => a.confirms), [false, true, false], 'se quem confere é quem revisa, vale o próximo da ordem');
  } finally {
    t.cleanup();
  }
});

test('teste de agente: usa o rascunho e guarda a pausa só quando o agente é o mesmo', async () => {
  const t = setup();
  try {
    await t.service.agents.refreshAgents();
    t.behavior.fail.claude = new AgentError('model', 'Claude Code: o modelo “x” não existe.', new Date('2026-12-16T13:00:00Z'));
    assert.equal((await t.service.trials.testAgent({ id: 'claude', provider: 'claude', model: 'x' })).ok, false);
    assert.equal(t.service.agents.agentInfos()[0]!.status, 'available', 'testar outro modelo no formulário não pausa o agente salvo');
    assert.equal(t.calls.at(-1)!.model, 'x');
    await t.service.trials.testAgent({ id: 'claude' });
    assert.deepEqual([t.service.agents.agentInfos()[0]!.status, t.service.agents.agentInfos()[1]!.status], ['cooldown', 'available']);
    t.service.agents.updateAgent('claude', { model: 'opus' });
    assert.equal(t.service.agents.agentInfos()[0]!.status, 'available', 'trocar o modelo limpa a pausa');
    await assert.rejects(t.service.trials.testAgent({ id: 'nada' }), /não encontrado/);
  } finally {
    t.cleanup();
  }
});

test('modelo inexistente é reconhecido e explicado', async () => {
  const now = new Date('2026-12-18T10:00:00');
  const claude = classify('Claude Code', "There's an issue with the selected model (claude-nada). It may not exist or you may not have access to it.", 'EXIT_1', now, 'claude-nada');
  assert.equal(claude.kind, 'model');
  assert.match(claude.message, /o modelo “claude-nada” não existe ou não está disponível para a sua conta/);
  assert.ok(claude.retryAt);
  assert.equal(classify('Codex', "The 'gpt-nada' model is not supported when using Codex with a ChatGPT account.", 'EXIT_1', now).kind, 'model');
  assert.equal(classify('Codex', 'stream disconnected before completion', 'EXIT_1', now).kind, 'other');
  const execute = createExecutor(missingTool, (async () => new Response('{"error":"model \\"x\\" not found, try pulling it first"}', { status: 404 })) as unknown as typeof fetch, () => null);
  await assert.rejects(execute({ provider: 'ollama', model: 'x', prompt: '', schema: {} }), (e: AgentError) => e.kind === 'model');
  await assert.rejects(execute({ provider: 'ollama', model: '', prompt: '', schema: {} }), /precisa de um modelo baixado/);
});

test('modelos do Codex: catálogo da conta, depois o que veio na instalação, depois só o padrão', async () => {
  const catalog = JSON.stringify({
    models: [
      { slug: 'gpt-b', display_name: 'GPT B', description: 'Rápido.', visibility: 'list', priority: 2 },
      { slug: 'gpt-a', display_name: 'GPT A', description: null, visibility: 'list', priority: 1 },
      { slug: 'interno', display_name: 'Interno', visibility: 'hide', priority: 0 },
    ],
  });
  assert.deepEqual(parseCodexCatalog('aviso qualquer\n' + catalog).map((m) => [m.id, m.label]), [['gpt-a', 'GPT A'], ['gpt-b', 'GPT B']]);
  const calls: string[][] = [];
  const run =
    (bundled: string | null): Runner =>
    async (_command, args) => {
      calls.push([...args]);
      if (!args.includes('--bundled') || !bundled) throw new CommandError('EXIT_2', "error: unrecognized subcommand 'models'");
      return bundled;
    };
  const online = await listModels('codex', { run: async () => catalog, path: '/x/codex' });
  assert.deepEqual([online.source, online.options.length, online.custom], ['catalog', 2, true]);
  const offline = await listModels('codex', { run: run(catalog), path: '/x/codex' });
  assert.deepEqual([offline.source, offline.options.length], ['bundled', 2]);
  assert.deepEqual(calls, [['debug', 'models'], ['debug', 'models', '--bundled']]);
  const old = await listModels('codex', { run: run(null), path: '/x/codex' });
  assert.deepEqual([old.source, old.options, old.custom], ['unknown', [], true]);
  await assert.rejects(listModels('codex', { run: missingTool, path: '/x/codex' }), /Não foi possível ler os modelos do Codex/);
});

test('modelos do Ollama: só os baixados, e o que não escreve texto fica desabilitado com o motivo', async () => {
  const fetchImpl = (async (url: string, init?: { body?: string }) => {
    if (url.endsWith('/api/tags'))
      return Response.json({ models: [{ name: 'nomic-embed-text:latest', size: 274_000_000 }, { name: 'qwen2.5-coder:7b', size: 4_700_000_000, details: { parameter_size: '7.6B', quantization_level: 'Q4_K_M' } }] });
    return Response.json({ capabilities: init?.body?.includes('nomic') ? ['embedding'] : ['completion', 'tools'] });
  }) as unknown as typeof fetch;
  const list = await listModels('ollama', { run: missingTool, path: null, fetchImpl });
  assert.deepEqual(list.options.map((o) => [o.id, !!o.unavailable]), [['qwen2.5-coder:7b', false], ['nomic-embed-text:latest', true]]);
  assert.equal(list.options[0]!.description, '7.6B parâmetros · Q4_K_M · 4,7 GB');
  assert.equal(list.custom, false, 'nome digitado não faz sentido: o modelo precisa estar baixado');
  await assert.rejects(listModels('ollama', { run: missingTool, path: null, fetchImpl: failingFetch }), /não respondeu em 127\.0\.0\.1:11434/);
  const claude = await listModels('claude', { run: missingTool, path: '/x/claude' });
  assert.ok(claude.options.some((o) => o.id === 'opus') && claude.custom && claude.source === 'aliases');
});

test('runRanked pula os outros agentes do provedor que perdeu o login', async () => {
  const agent = (id: string, provider: ProviderId): AgentSetting => ({ id, name: id, provider, model: '', enabled: true });
  const order = [agent('a', 'claude'), agent('b', 'claude'), agent('c', 'codex')];
  const infos = order.map((a, rank): AgentInfo => ({ ...a, providerLabel: '', modelLabel: '', status: 'available', reason: null, available: true, rank, active: false, confirms: false, repos: 0, cooldownUntil: null }));
  const tried: string[] = [];
  const result = await runRanked({
    order,
    agents: infos,
    role: 'review',
    prompt: '',
    schema: {},
    execute: async (call) => {
      if (call.provider === 'claude') throw new AgentError('auth', 'sem login');
      return 'ok';
    },
    parse: (v) => v,
    onFailure: (a) => void tried.push(a.id),
    now: new Date(),
  });
  assert.deepEqual([tried, result.agent.id], [['a'], 'c']);
});

test('migração: rodadas antigas mostram o nome do agente, e só a descrição original do foco muda', async () => {
  const t = setup();
  try {
    await t.cycle();
    const id = t.lastRound().id;
    t.store.db.prepare(`update rounds set agent = 'codex', attempts = ? where id = ?`).run('[{"agent":"claude","ok":false,"error":"x","role":"review"},{"agent":"codex","ok":true,"role":"review"}]', id);
    const [security, bugs] = t.store.prompts.promptsOf().filter((p) => p.kind === 'focus');
    const describe = (text: string, promptId: number) => t.store.db.prepare('update prompts set description = ? where id = ?').run(text, promptId);
    describe('Verificações padrão do foco Segurança.', security!.id);
    describe('Escrita por mim.', bugs!.id);
    t.store.db.exec('alter table findings drop column missing; alter table rounds drop column replies; alter table posted drop column dismissed; pragma user_version = 5');
    t.store.close();
    t.store = new Store(t.file, t.now);
    const round = t.store.round(id)!;
    assert.equal(round.agent, 'Codex');
    assert.deepEqual(round.attempts.map((a) => a.agent), ['Claude Code', 'Codex']);
    const description = (promptId: number) => t.store.prompts.promptsOf().find((p) => p.id === promptId)!.description;
    assert.equal(description(security!.id), t.store.prompts.focuses().find((f) => f.id === security!.focusId)!.description);
    assert.equal(description(bugs!.id), 'Escrita por mim.');
  } finally {
    t.cleanup();
  }
});
