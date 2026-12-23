import { confirmFirst, providerKey, type AgentRegistry } from './agent-registry.ts';
import { AgentError, isProviderWide, redact, runRanked, type AgentExecutor } from './agents.ts';
import type { PromptLibrary } from './prompt-library.ts';
import { buildPrompt } from './prompt.ts';
import { confirmationJsonSchema, parseAgentReview, parseConfirmations, reviewJsonSchema } from './review.ts';
import { SAMPLE_BLOCKER, SAMPLE_DIFF, SAMPLE_PULL } from './samples.ts';
import { MODEL_NAME } from './settings.ts';
import { Store } from './store.ts';
import { count, errorText } from './text.ts';
import type { AgentAttempt, AgentTarget, AgentTestResult, PromptKind, PromptTestResult } from './types.ts';

type TrialsDeps = { store: Store; agents: AgentRegistry; prompts: PromptLibrary; execute: AgentExecutor; now: () => Date; changed: () => void };

export class Trials {
  private readonly store: Store;
  private readonly agents: AgentRegistry;
  private readonly prompts: PromptLibrary;
  private readonly execute: AgentExecutor;
  private readonly now: () => Date;
  private readonly changed: () => void;

  constructor(deps: TrialsDeps) {
    this.store = deps.store;
    this.agents = deps.agents;
    this.prompts = deps.prompts;
    this.execute = deps.execute;
    this.now = deps.now;
    this.changed = deps.changed;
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
    const plan = this.prompts.composeFocuses({});
    const prompt = buildPrompt(
      { pull: SAMPLE_PULL, diff: SAMPLE_DIFF, repositoryInstructions: '', globalInstructions: '', previous: [], focuses: plan.sections, allowNits: settings.allowNits },
      this.prompts.resolvePrompt('review', settings.reviewPrompt).body,
    );
    try {
      const review = parseAgentReview(await this.execute({ provider, prompt, model, schema: reviewJsonSchema }));
      this.agents.clearPauses(providerKey(provider), ...(same ? [same.id] : []));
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

  async testPrompt(kind: PromptKind, body: string, target?: { promptId?: number; focusId?: number }): Promise<PromptTestResult> {
    const settings = this.store.settings();
    const confirm = kind === 'confirm';
    const started = Date.now();
    try {
      const sample = this.prompts.samplePrompt(kind, this.prompts.validBody(body), target);
      const ranked = await runRanked({
        order: confirm ? confirmFirst(settings.agents, settings.confirmAgent) : settings.agents,
        agents: this.agents.agentInfos(),
        role: confirm ? 'second-opinion' : 'review',
        prompt: sample.prompt,
        schema: confirm ? confirmationJsonSchema : reviewJsonSchema,
        execute: this.execute,
        parse: confirm ? parseConfirmations : (value) => parseAgentReview(value, sample.slugs),
        onFailure: this.agents.onAgentFailure,
        onSuccess: this.agents.onAgentSuccess,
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
      return { ok: false, agent: attempts.at(-1)?.agent ?? '', ms: Date.now() - started, message: attempts.at(-1)?.error ?? errorText(error), summary: '', findings: [] };
    } finally {
      this.changed();
    }
  }
}
