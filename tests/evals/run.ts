import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createExecutor } from '../../src/service/agents.ts';
import { runCommand } from '../../src/service/process.ts';
import { providerIds, type ProviderId } from '../../src/service/types.ts';
import { cases, type EvalCase } from './cases.ts';
import { openPull, playRound } from './fake-pull.ts';
import { grade } from './grade.ts';

type Result = { name: string; problems: string[]; seconds: number; tokens: number; report: string };
type Saved = Record<string, { passed: number; total: number }>;

const RESULTS = join(import.meta.dirname, '../../../.evals');

const { values: options } = parseArgs({
  options: {
    agent: { type: 'string', default: 'claude' },
    model: { type: 'string', default: '' },
    cases: { type: 'string', default: '' },
    repeat: { type: 'string', default: '1' },
    parallel: { type: 'string', default: '3' },
    verbose: { type: 'boolean', default: false },
  },
});

const agent = options.agent as ProviderId;
if (!providerIds.includes(agent)) throw Error(`Agente desconhecido: ${agent}. Use ${providerIds.join(', ')}.`);
const wanted = options.cases.split(',').filter(Boolean);
const unknown = wanted.filter((name) => !cases.some((c) => c.name === name));
if (unknown.length) throw Error(`Caso desconhecido: ${unknown.join(', ')}. Use ${cases.map((c) => c.name).join(', ')}.`);

const execute = createExecutor(runCommand);

async function runCase(scenario: EvalCase): Promise<Result> {
  const start = Date.now();
  const t = openPull(scenario, execute);
  try {
    for (const id of providerIds) t.probes[id] = { installed: id === agent, authenticated: id === agent };
    t.store.saveSettings({ agents: [{ id: agent, name: agent, provider: agent, model: options.model, enabled: true }] });
    const round = await playRound(scenario, t);
    const findings = t.store.findings(round.id);
    const report = [
      `decisão: ${round.decision}`,
      `resumo: ${round.summary}`,
      ...findings.map((f) => `- [${f.severity} ${f.confidence} ${f.focus}] ${f.path}:${f.line} ${f.title}${f.missing ? ` (falta: ${f.missing})` : ''}\n    ${f.body.replace(/\s+/g, ' ')}`),
      ...round.replies.map((r) => `> ${r.verdict}: ${r.title}\n    ${r.message.replace(/\s+/g, ' ')}`),
    ].join('\n');
    return { name: scenario.name, problems: grade(scenario.expect, round, findings), seconds: Math.round((Date.now() - start) / 1000), tokens: round.attempts.reduce((n, a) => n + (a.usage?.total ?? 0), 0), report };
  } finally {
    t.cleanup();
  }
}

function readSaved(file: string): Saved {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Saved;
  } catch {
    return {};
  }
}

const queue = Array.from({ length: Math.max(1, Number(options.repeat)) }, () => cases.filter((c) => !wanted.length || wanted.includes(c.name))).flat();
const results: Result[] = [];
const next = queue.values();
await Promise.all(
  Array.from({ length: Math.max(1, Number(options.parallel)) }, async () => {
    for (const scenario of next) {
      const result = await runCase(scenario);
      results.push(result);
      console.log(`${result.problems.length ? '✗' : '✓'} ${result.name} (${result.seconds} s, ${result.tokens.toLocaleString('pt-BR')} tokens)`);
      for (const problem of result.problems) console.log(`    ${problem}`);
      if (options.verbose || result.problems.length) console.log(result.report.replace(/^/gm, '    '));
    }
  }),
);

const file = join(RESULTS, `${[agent, options.model].filter(Boolean).join('-').replace(/[^\w.-]/g, '_')}.json`);
const saved = readSaved(file);
const current: Saved = {};
for (const { name, problems } of results) {
  const entry = (current[name] ??= { passed: 0, total: 0 });
  entry.total++;
  if (!problems.length) entry.passed++;
}
console.log('\nCaso | Agora | Antes');
for (const [name, { passed, total }] of Object.entries(current)) console.log(`${name} | ${passed}/${total} | ${saved[name] ? `${saved[name].passed}/${saved[name].total}` : '—'}`);
mkdirSync(RESULTS, { recursive: true });
writeFileSync(file, JSON.stringify({ ...saved, ...current }, null, 2) + '\n');
process.exitCode = results.some((r) => r.problems.length) ? 1 : 0;
