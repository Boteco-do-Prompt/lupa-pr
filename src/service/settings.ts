import { z } from 'zod';
import {
  agentIds,
  decisionModes,
  checkFailureModes,
  notificationModes,
  publishModes,
  type AgentSetting,
  type ChecksSettings,
  type DiscoverySettings,
  type RepoOverrides,
  type Settings,
} from './types.ts';

const defaultChecks: ChecksSettings = { enabled: true, onFailure: 'no-approve', waitPending: true, maxWaitMinutes: 60, ignored: [] };

const defaultAgents: AgentSetting[] = [
  { id: 'claude', enabled: true, model: '', path: '' },
  { id: 'codex', enabled: true, model: '', path: '' },
  { id: 'ollama', enabled: true, model: 'qwen2.5-coder:7b', path: '' },
];

export const defaultDiscovery: DiscoverySettings = {
  direct: true,
  team: true,
  mentioned: false,
  assigned: false,
  authored: false,
  participated: false,
  followUp: true,
  drafts: false,
  orgs: [],
  repos: [],
  labels: [],
  excludeLabels: [],
  authors: [],
  excludeAuthors: [],
  updatedWithinDays: 0,
};

export const defaultSettings: Settings = {
  paused: false,
  intervalMinutes: 2,
  maxReviewsPerHour: 10,
  decisionMode: 'auto',
  publishMode: 'review',
  blockOn: 'blocker',
  minConfidence: 0.6,
  maxComments: 10,
  allowNits: false,
  checks: defaultChecks,
  discovery: defaultDiscovery,
  incremental: true,
  schedule: { enabled: false, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' },
  repoScope: 'all',
  agents: defaultAgents,
  secondOpinion: false,
  ignoredPaths: ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'Cargo.lock', 'go.sum', '**/dist/**', '**/*.min.js', '**/*.snap'],
  footer: 'Revisão gerada automaticamente por IA (Lupa PR).',
  instructions: '',
  reviewPrompt: 1,
  confirmPrompt: 2,
  githubDisconnected: false,
  autostart: false,
  autoUpdate: true,
  notifications: 'important',
  theme: 'system',
};

const text = (max: number) => z.string().transform((s) => s.slice(0, max));
const list = (max: number) =>
  z.array(z.unknown()).transform((items) => [
    ...new Set(items.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)),
  ].slice(0, max));
const int = (min: number, max: number) => z.number().finite().transform((n) => Math.round(Math.min(max, Math.max(min, n))));
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const checksSchema = z.object({
  enabled: z.boolean().catch(defaultChecks.enabled),
  onFailure: z.enum(checkFailureModes).catch(defaultChecks.onFailure),
  waitPending: z.boolean().catch(defaultChecks.waitPending),
  maxWaitMinutes: z.number().finite().transform((n) => Math.round(Math.min(720, Math.max(0, n)))).catch(defaultChecks.maxWaitMinutes),
  ignored: z.array(z.unknown()).transform((items) => [...new Set(items.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))].slice(0, 100)).catch([]),
});

const ownerName = /^[A-Za-z0-9_.-]{1,100}$/;
const repoName = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const matching = (max: number, pattern: RegExp) =>
  z.array(z.unknown()).transform((items) => [
    ...new Set(items.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter((x) => pattern.test(x) && !x.includes('..'))),
  ].slice(0, max));

const discoverySchema = z.object({
  direct: z.boolean().catch(defaultDiscovery.direct),
  team: z.boolean().catch(defaultDiscovery.team),
  mentioned: z.boolean().catch(defaultDiscovery.mentioned),
  assigned: z.boolean().catch(defaultDiscovery.assigned),
  authored: z.boolean().catch(defaultDiscovery.authored),
  participated: z.boolean().catch(defaultDiscovery.participated),
  followUp: z.boolean().catch(defaultDiscovery.followUp),
  drafts: z.boolean().catch(defaultDiscovery.drafts),
  orgs: matching(50, ownerName).catch([]),
  repos: matching(100, repoName).catch([]),
  labels: list(100).catch([]),
  excludeLabels: list(100).catch([]),
  authors: list(100).catch([]),
  excludeAuthors: list(100).catch([]),
  updatedWithinDays: z.number().finite().transform((n) => Math.round(Math.min(365, Math.max(0, n)))).catch(0),
});

const agentPath = z
  .string()
  .transform((s) => s.trim().slice(0, 1000))
  .refine((s) => !/[\0\n\r]/.test(s))
  .catch('');

const agentsSchema = z.array(z.unknown()).transform((items): AgentSetting[] => {
  const seen = new Map<string, AgentSetting>();
  for (const item of items) {
    const parsed = z.object({ id: z.enum(agentIds), enabled: z.boolean().catch(true), model: text(100).catch(''), path: agentPath.optional().transform((v) => v ?? '') }).safeParse(item);
    if (parsed.success && !seen.has(parsed.data.id)) seen.set(parsed.data.id, parsed.data);
  }
  for (const agent of defaultAgents) if (!seen.has(agent.id)) seen.set(agent.id, agent);
  return [...seen.values()];
});

const schema = z.object({
  paused: z.boolean().catch(defaultSettings.paused),
  intervalMinutes: int(1, 120).catch(defaultSettings.intervalMinutes),
  maxReviewsPerHour: int(1, 100).catch(defaultSettings.maxReviewsPerHour),
  decisionMode: z.enum(decisionModes).catch(defaultSettings.decisionMode),
  publishMode: z.enum(publishModes).catch(defaultSettings.publishMode),
  blockOn: z.enum(['blocker', 'major']).catch(defaultSettings.blockOn),
  minConfidence: z.number().finite().transform((n) => Math.min(1, Math.max(0, n))).catch(defaultSettings.minConfidence),
  maxComments: int(0, 50).catch(defaultSettings.maxComments),
  allowNits: z.boolean().catch(false),
  checks: checksSchema.catch(defaultChecks),
  discovery: discoverySchema.catch(defaultDiscovery),
  incremental: z.boolean().catch(true),
  schedule: z
    .object({
      enabled: z.boolean().catch(false),
      days: z.array(z.number().int().min(0).max(6)).transform((d) => [...new Set(d)].sort()).catch([1, 2, 3, 4, 5]),
      start: time.catch('09:00'),
      end: time.catch('18:00'),
    })
    .catch(defaultSettings.schedule),
  repoScope: z.enum(['all', 'selected']).catch(defaultSettings.repoScope),
  agents: agentsSchema.catch(defaultAgents),
  secondOpinion: z.boolean().catch(false),
  ignoredPaths: list(200).catch(defaultSettings.ignoredPaths),
  footer: text(300).catch(defaultSettings.footer),
  instructions: text(20_000).catch(''),
  reviewPrompt: z.number().int().positive().catch(1),
  confirmPrompt: z.number().int().positive().catch(2),
  githubDisconnected: z.boolean().catch(false),
  autostart: z.boolean().catch(false),
  autoUpdate: z.boolean().catch(true),
  notifications: z.enum(notificationModes).catch(defaultSettings.notifications),
  theme: z.enum(['system', 'light', 'dark']).catch('system'),
});

const LEGACY_FOOTER = 'Revisão gerada automaticamente por IA (AI Reviewer).';

export const LEGACY_SETTING_KEYS = ['publish', 'triggers', 'focus'];

function discoveryFromTriggers(raw: unknown): Partial<DiscoverySettings> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const legacy = raw as { teamRequests?: unknown; ownPullRequests?: unknown; authors?: unknown; labels?: unknown };
  return {
    ...defaultDiscovery,
    team: typeof legacy.teamRequests === 'boolean' ? legacy.teamRequests : defaultDiscovery.team,
    authored: typeof legacy.ownPullRequests === 'boolean' ? legacy.ownPullRequests : defaultDiscovery.authored,
    authors: Array.isArray(legacy.authors) ? (legacy.authors as string[]) : [],
    labels: Array.isArray(legacy.labels) ? (legacy.labels as string[]) : [],
  };
}

export function normalizeSettings(raw: Record<string, unknown>): Settings {
  const filled: Record<string, unknown> = { ...defaultSettings };
  for (const [key, value] of Object.entries(raw)) if (key in defaultSettings && value !== undefined) filled[key] = value;
  if (raw.publish === true && raw.publishMode === undefined) filled.publishMode = 'auto';
  if (raw.footer === LEGACY_FOOTER) filled.footer = defaultSettings.footer;
  if (raw.discovery === undefined && raw.triggers !== undefined) filled.discovery = discoveryFromTriggers(raw.triggers) ?? defaultDiscovery;
  if (filled.discovery && typeof filled.discovery === 'object') filled.discovery = { ...defaultDiscovery, ...(filled.discovery as object) };
  const legacyFocus = raw.focus as { nits?: unknown } | undefined;
  if (raw.allowNits === undefined && typeof legacyFocus?.nits === 'boolean') filled.allowNits = legacyFocus.nits;
  return schema.parse(filled) as Settings;
}

const FOCUS_SLUG = /^[a-z0-9-]{1,40}$/;

const overridesSchema = z.object({
  decisionMode: z.enum(decisionModes).optional().catch(undefined),
  publishMode: z.enum(publishModes).optional().catch(undefined),
  agent: z.enum(agentIds).optional().catch(undefined),
  model: text(100).optional().catch(undefined),
  instructions: text(20_000).optional().catch(undefined),
  ignoredPaths: list(200).optional().catch(undefined),
  focus: z.record(z.string().regex(FOCUS_SLUG), z.boolean()).optional().catch(undefined),
  allowNits: z.boolean().optional().catch(undefined),
  prompt: z.number().int().positive().optional().catch(undefined),
});

export function normalizeOverrides(raw: unknown): RepoOverrides {
  const source = { ...((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>) };
  const focus = source.focus as Record<string, unknown> | undefined;
  if (focus && typeof focus === 'object') {
    const { nits, ...rest } = focus;
    if (typeof nits === 'boolean' && source.allowNits === undefined) source.allowNits = nits;
    source.focus = Object.fromEntries(Object.entries(rest).filter(([k, v]) => FOCUS_SLUG.test(k) && typeof v === 'boolean'));
  }
  const parsed = overridesSchema.safeParse(source);
  if (!parsed.success) return {};
  const out: RepoOverrides = {};
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value === undefined || value === '' || (Array.isArray(value) && !value.length)) continue;
    if (key === 'focus' && !Object.keys(value as object).length) continue;
    (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

export function effectiveSettings(settings: Settings, overrides: RepoOverrides): Settings {
  let agents = settings.agents;
  if (overrides.agent) {
    const chosen = agents.find((a) => a.id === overrides.agent)!;
    agents = [{ ...chosen, enabled: true, model: overrides.model ?? chosen.model }, ...agents.filter((a) => a.id !== overrides.agent)];
  }
  return {
    ...settings,
    decisionMode: overrides.decisionMode ?? settings.decisionMode,
    publishMode: overrides.publishMode ?? settings.publishMode,
    agents,
    instructions: [settings.instructions, overrides.instructions].filter((s) => s && s.trim()).join('\n\n'),
    ignoredPaths: overrides.ignoredPaths ? [...new Set([...settings.ignoredPaths, ...overrides.ignoredPaths])] : settings.ignoredPaths,
    allowNits: overrides.allowNits ?? settings.allowNits,
    reviewPrompt: overrides.prompt ?? settings.reviewPrompt,
  };
}

function minutes(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
}

export function withinSchedule(schedule: Settings['schedule'], now: Date) {
  if (!schedule.enabled) return true;
  if (!schedule.days.includes(now.getDay())) return false;
  const current = now.getHours() * 60 + now.getMinutes();
  const start = minutes(schedule.start);
  const end = minutes(schedule.end);
  return start <= end ? current >= start && current < end : current >= start || current < end;
}

export function enabledFocuses<T extends { slug: string; enabled: boolean }>(focuses: readonly T[], overrides: RepoOverrides): T[] {
  return focuses.filter((f) => overrides.focus?.[f.slug] ?? f.enabled);
}

export function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'foco';
}

function wildcard(pattern: string) {
  const escaped = pattern.trim().toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + escaped + '$');
}

export function nameMatcher(patterns: readonly string[]) {
  const compiled = patterns.filter((p) => p.trim()).map(wildcard);
  return (name: string) => compiled.some((r) => r.test(name.toLowerCase()));
}
