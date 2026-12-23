import { createHash } from 'node:crypto';
import { checkRepo } from './github.ts';
import type { PromptRecord } from './prompt-store.ts';
import { buildConfirmPrompt, buildPrompt, defaultPromptBody, MAX_PROMPT_LENGTH } from './prompt.ts';
import { SAMPLE_BLOCKER, SAMPLE_CHECKS, SAMPLE_CONTEXT, SAMPLE_DIFF, SAMPLE_PULL, SAMPLE_REPO_INSTRUCTIONS } from './samples.ts';
import { effectiveSettings, enabledFocuses } from './settings.ts';
import { Store } from './store.ts';
import type { FinalPromptFocus, FinalPromptPreview, FocusDraft, FocusSection, PromptDetail, PromptDraft, PromptKind, RepoOverrides } from './types.ts';

const promptHash = (body: string) => createHash('sha256').update(body).digest('hex').slice(0, 8);

export class PromptLibrary {
  constructor(
    private readonly store: Store,
    private readonly changed: () => void,
  ) {}

  promptDefaults() {
    const settings = this.store.settings();
    return { review: settings.reviewPrompt, confirm: settings.confirmPrompt };
  }

  private bodyOf(record: PromptRecord) {
    return record.body ?? defaultPromptBody(record.builtin ?? record.kind);
  }

  composeFocuses(overrides: RepoOverrides, replace?: { promptId?: number; focusId: number; body: string }) {
    const all = this.store.prompts.focuses();
    const focuses = enabledFocuses(all, overrides);
    if (replace && !focuses.some((f) => f.id === replace.focusId)) {
      const extra = all.find((f) => f.id === replace.focusId);
      if (extra) focuses.push(extra);
    }
    const prompts = this.store.prompts.focusPrompts(focuses.map((f) => f.id));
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
    const found = this.store.prompts.prompt(id);
    const record = found && found.kind === kind ? found : this.store.prompts.builtinPrompt(kind);
    const body = this.bodyOf(record);
    return { id: record.id, name: record.name, body, hash: promptHash(body) };
  }

  promptDetail(id: number): PromptDetail | null {
    const record = this.store.prompts.prompt(id);
    const row = this.store.prompts.promptRow(id, this.promptDefaults());
    if (!record || !row) return null;
    return { ...row, body: this.bodyOf(record), original: record.builtin ? defaultPromptBody(record.builtin) : null };
  }

  private validName(name: string, exceptId = 0) {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Dê um nome ao prompt.');
    if (trimmed.length > 80) throw new Error('O nome pode ter no máximo 80 caracteres.');
    if (this.store.prompts.promptNameTaken(trimmed, exceptId)) throw new Error(`Já existe um prompt chamado “${trimmed}”.`);
    return trimmed;
  }

  validBody(body: string) {
    if (!body.trim()) throw new Error('O prompt não pode ficar vazio.');
    if (body.length > MAX_PROMPT_LENGTH) throw new Error(`O prompt pode ter no máximo ${MAX_PROMPT_LENGTH} caracteres.`);
    return body.trim();
  }

  private starterFocusBody(focusId: number) {
    const focus = this.store.prompts.focus(focusId);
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
    const source = input.from ? this.store.prompts.prompt(input.from) : null;
    const focusId = kind === 'focus' ? (input.focusId ?? source?.focusId ?? null) : null;
    if (kind === 'focus' && (!focusId || !this.store.prompts.focus(focusId))) throw new Error('Escolha o foco deste prompt.');
    const fallback = kind === 'focus' ? this.starterFocusBody(focusId!) : defaultPromptBody(kind);
    const body = input.body !== undefined ? input.body : source && source.kind === kind ? this.bodyOf(source) : fallback;
    const id = this.store.prompts.createPrompt({ name: this.validName(input.name), kind, description: (input.description ?? '').slice(0, 300), body: this.validBody(body), focusId });
    this.store.log('info', `Prompt criado: ${input.name.trim()}`);
    this.changed();
    return id;
  }

  updatePrompt(id: number, draft: PromptDraft) {
    const record = this.store.prompts.prompt(id);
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
    this.store.prompts.updatePrompt(id, patch, previous);
    this.changed();
    return this.promptDetail(id);
  }

  resetPrompt(id: number) {
    const record = this.store.prompts.prompt(id);
    if (!record?.builtin) throw new Error('Só os prompts originais podem ser restaurados.');
    if (record.body === null) return this.promptDetail(id);
    return this.updatePrompt(id, { body: defaultPromptBody(record.builtin) });
  }

  restorePromptVersion(versionId: number) {
    const version = this.store.prompts.promptVersion(versionId);
    if (!version) throw new Error('Versão não encontrada.');
    return this.updatePrompt(version.promptId, { body: version.body });
  }

  promptVersion(versionId: number) {
    return this.store.prompts.promptVersion(versionId);
  }

  deletePrompt(id: number) {
    const record = this.store.prompts.prompt(id);
    if (!record) return;
    if (record.builtin) throw new Error('Os prompts originais não podem ser excluídos.');
    const settings = this.store.settings();
    if (settings.reviewPrompt === id) this.store.saveSettings({ reviewPrompt: this.store.prompts.builtinPrompt('review').id });
    if (settings.confirmPrompt === id) this.store.saveSettings({ confirmPrompt: this.store.prompts.builtinPrompt('confirm').id });
    this.store.prompts.deletePrompt(id);
    this.store.log('info', `Prompt excluído: ${record.name}`);
    this.changed();
  }

  setDefaultPrompt(id: number) {
    const record = this.store.prompts.prompt(id);
    if (!record) throw new Error('Prompt não encontrado.');
    if (record.kind === 'focus') throw new Error('Prompts de foco não têm padrão: todos os ativos do foco entram na revisão.');
    this.store.saveSettings(record.kind === 'review' ? { reviewPrompt: id } : { confirmPrompt: id });
    this.changed();
  }

  setPromptFocus(id: number, patch: { focusId?: number; enabled?: boolean }) {
    const record = this.store.prompts.prompt(id);
    if (!record || record.kind !== 'focus') throw new Error('Só prompts de foco podem ser ativados ou movidos.');
    const focusId = patch.focusId ?? record.focusId;
    if (!focusId || !this.store.prompts.focus(focusId)) throw new Error('Foco não encontrado.');
    this.store.prompts.setPromptFocus(id, focusId, patch.enabled ?? record.enabled);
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
    const focusId = this.store.prompts.createFocus({ name, description: (input.description ?? '').trim().slice(0, 300), enabled: true });
    let promptName = name;
    for (let n = 2; this.store.prompts.promptNameTaken(promptName); n++) promptName = `${name} (${n})`;
    const promptId = this.store.prompts.createPrompt({ name: promptName, kind: 'focus', description: `Verificações do foco ${name}.`, body: this.starterFocusBody(focusId), focusId });
    this.store.log('info', `Foco criado: ${name}`);
    this.changed();
    return { focusId, promptId };
  }

  updateFocus(id: number, draft: FocusDraft) {
    if (!this.store.prompts.focus(id)) throw new Error('Foco não encontrado.');
    this.store.prompts.updateFocus(id, {
      name: draft.name === undefined ? undefined : this.validFocusName(draft.name),
      description: draft.description === undefined ? undefined : draft.description.trim().slice(0, 300),
      enabled: draft.enabled,
    });
    this.changed();
  }

  moveFocus(id: number, delta: number) {
    this.store.prompts.moveFocus(id, delta);
    this.changed();
  }

  deleteFocus(id: number) {
    const focus = this.store.prompts.focus(id);
    if (!focus) return;
    if (focus.builtin) throw new Error('Os focos originais não podem ser excluídos; desligue-os se não quiser usá-los.');
    this.store.prompts.deleteFocus(id);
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
    const all = this.store.prompts.focuses();
    const prompts = this.store.prompts.focusPrompts(all.map((f) => f.id));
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

  samplePrompt(kind: PromptKind, body: string, target?: { promptId?: number; focusId?: number }) {
    const settings = this.store.settings();
    if (kind === 'confirm')
      return { prompt: buildConfirmPrompt({ pull: SAMPLE_PULL, diff: SAMPLE_DIFF, blocking: [SAMPLE_BLOCKER], repositoryInstructions: SAMPLE_REPO_INSTRUCTIONS, context: SAMPLE_CONTEXT }, body), slugs: [] as string[] };
    const focusId = kind === 'focus' ? (target?.focusId ?? (target?.promptId ? this.store.prompts.prompt(target.promptId)?.focusId : undefined)) : undefined;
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
}
