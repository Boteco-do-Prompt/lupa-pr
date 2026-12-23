import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  replyVerdicts,
  severities,
  type AgentReply,
  type AgentReview,
  type CheckFailureMode,
  type CheckRun,
  type Decision,
  type DecisionMode,
  type PreparedFinding,
  type ReplyVerdict,
  type ThreadReply,
  type Settings,
  type Severity,
} from './types.ts';

export const reviewJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['findings', 'summary'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'line', 'title', 'body', 'suggestion', 'focus', 'missing', 'severity', 'confidence'],
        properties: {
          path: { type: 'string' },
          line: { type: ['integer', 'null'] },
          title: { type: 'string' },
          body: { type: 'string' },
          suggestion: { type: ['string', 'null'] },
          focus: { type: ['string', 'null'] },
          missing: { type: ['string', 'null'] },
          severity: { type: 'string', enum: [...severities] },
          confidence: { type: 'number' },
        },
      },
    },
    summary: { type: 'string' },
  },
} as const;

const repliesJsonSchema = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['index', 'message', 'verdict'],
    properties: { index: { type: 'integer' }, message: { type: 'string' }, verdict: { type: 'string', enum: [...replyVerdicts] } },
  },
};

export const answersJsonSchema = { type: 'object', additionalProperties: false, required: ['replies'], properties: { replies: repliesJsonSchema } };

export function reviewSchemaFor(answers: number): Record<string, unknown> {
  if (!answers) return reviewJsonSchema;
  return {
    ...reviewJsonSchema,
    required: ['replies', ...reviewJsonSchema.required],
    properties: {
      replies: repliesJsonSchema,
      ...reviewJsonSchema.properties,
    },
  };
}

const replySchema = z.object({
  index: z.number().int().nonnegative(),
  message: z.string().trim().max(3000).catch(''),
  verdict: z.enum(replyVerdicts),
});

const MAX_TITLE_CHARS = 300;
const MAX_BODY_CHARS = 6000;
const MAX_SUGGESTION_CHARS = 4000;

const usableLine = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null);

function usableConfidence(value: unknown) {
  if (typeof value !== 'number' || !(value >= 0)) return 1;
  if (value <= 1) return value;
  return value >= 10 && value <= 100 ? value / 100 : 1;
}

const findingSchema = z.object({
  path: z.string().trim().min(1).max(500),
  line: z.unknown().optional().transform(usableLine),
  severity: z.enum(severities),
  title: z.string().trim().min(1).transform((v) => v.slice(0, MAX_TITLE_CHARS).trimEnd()),
  body: z.unknown().optional().transform((v) => (typeof v === 'string' ? v.trim().slice(0, MAX_BODY_CHARS) : '')),
  suggestion: z.unknown().optional().transform((v) => (typeof v === 'string' && v.length <= MAX_SUGGESTION_CHARS ? v : null)),
  confidence: z.unknown().optional().transform(usableConfidence),
  focus: z
    .string()
    .transform((v) => v.trim().replace(/^`|`$/g, '').toLowerCase())
    .nullable()
    .optional()
    .catch(null)
    .transform((v) => (v && /^[a-z0-9-]{1,40}$/.test(v) ? v : null)),
  missing: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v?.replace(/\s+/g, ' ').trim().slice(0, 400) || null),
});

const agentReviewSchema = z.object({
  summary: z.string().trim().max(6000),
  findings: z.array(z.unknown()).max(200),
  replies: z.array(z.unknown()).max(100).optional().catch([]),
});

export function parseAgentReview(value: unknown, focusSlugs?: readonly string[]): AgentReview & { invalid: number } {
  const data = typeof value === 'string' ? JSON.parse(extractJson(value)) : value;
  const parsed = agentReviewSchema.parse(data);
  const findings = parsed.findings.flatMap((item) => {
    const result = findingSchema.safeParse(item);
    if (!result.success) return [];
    const focus = result.data.focus && (!focusSlugs || focusSlugs.includes(result.data.focus)) ? result.data.focus : null;
    return [{ ...result.data, focus }];
  });
  return { summary: parsed.summary, findings, invalid: parsed.findings.length - findings.length, replies: validReplies(parsed.replies ?? []) };
}

function validReplies(items: readonly unknown[]): AgentReply[] {
  return items.flatMap((item) => {
    const result = replySchema.safeParse(item);
    return result.success ? [result.data] : [];
  });
}

export function parseAnswers(value: unknown): AgentReply[] {
  const data = typeof value === 'string' ? JSON.parse(extractJson(value)) : value;
  return validReplies(z.object({ replies: z.array(z.unknown()).max(100) }).parse(data).replies);
}

function extractJson(text: string) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const candidate = (fenced?.[1] ?? text).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end < start) throw Error('INVALID_AGENT_OUTPUT');
  return candidate.slice(start, end + 1);
}

const rank: Record<Severity, number> = { nit: 0, minor: 1, major: 2, blocker: 3 };

export function fingerprint(path: string, title: string) {
  const normalized = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return createHash('sha256').update(path + '|' + normalized).digest('hex').slice(0, 16);
}

export type PrepareOptions = {
  lines: Set<string>;
  files: readonly string[];
  ignored: (path: string) => boolean;
  posted: Set<string>;
  dropped?: ReadonlySet<string>;
  settings: Pick<Settings, 'minConfidence' | 'maxComments'> & { nits: boolean };
};

type Ranked = Pick<PreparedFinding, 'missing' | 'severity' | 'confidence'>;

const bySeverity = (a: Ranked, b: Ranked) => Number(!!b.missing) - Number(!!a.missing) || rank[b.severity] - rank[a.severity] || b.confidence - a.confidence;

export function limitFindings(findings: readonly PreparedFinding[], max: number) {
  const fresh = findings.filter((f) => !f.repeated).sort(bySeverity);
  return [...fresh.slice(0, Math.max(0, max)), ...findings.filter((f) => f.repeated)];
}

export function prepareFindings(review: Pick<AgentReview, 'findings'>, options: PrepareOptions): PreparedFinding[] {
  const files = new Set(options.files);
  const seen = new Set<string>();
  const ordered = review.findings
    .map((f) => ({ ...f, path: f.path.replace(/^(?:a|b)\//, '').replace(/^\.\//, '') }))
    .filter((f) => files.has(f.path) && !options.ignored(f.path))
    .filter((f) => f.confidence >= options.settings.minConfidence)
    .map((f) => (f.missing && rank[f.severity] < rank.major ? { ...f, severity: 'major' as const } : f))
    .filter((f) => options.settings.nits || f.severity !== 'nit')
    .sort(bySeverity);
  const result: PreparedFinding[] = [];
  for (const f of ordered) {
    const key = fingerprint(f.path, f.title);
    if (seen.has(key) || options.dropped?.has(key)) continue;
    seen.add(key);
    const inline = f.line !== null && options.lines.has(f.path + ':' + f.line);
    result.push({ ...f, fingerprint: key, inline, repeated: options.posted.has(key) });
  }
  const hasBlocking = result.some((f) => rank[f.severity] >= rank.major);
  const trimmed = hasBlocking ? result.filter((f) => f.severity !== 'nit') : result;
  return trimmed.slice(0, Math.max(0, options.settings.maxComments));
}

export function blockingFindings<T extends PreparedFinding>(findings: readonly T[], blockOn: Settings['blockOn']) {
  return findings.filter((f) => f.missing || rank[f.severity] >= rank[blockOn]);
}

export function decide(findings: readonly PreparedFinding[], blockOn: Settings['blockOn'], complete: boolean): Decision {
  if (blockingFindings(findings, blockOn).length) return 'REQUEST_CHANGES';
  if (!complete) return 'COMMENT';
  return 'APPROVE';
}

export function applyDecisionMode(decision: Decision, mode: DecisionMode, ownPullRequest: boolean): Decision {
  if (ownPullRequest || mode === 'comment-only') return 'COMMENT';
  if (mode === 'never-approve' && decision === 'APPROVE') return 'COMMENT';
  return decision;
}

export function applyChecks(decision: Decision, failing: number, mode: CheckFailureMode): Decision {
  if (!failing) return decision;
  if (mode === 'request-changes') return 'REQUEST_CHANGES';
  if (mode === 'no-approve' && decision === 'APPROVE') return 'COMMENT';
  return decision;
}

export function checkSummary(checks: readonly CheckRun[]) {
  const relevant = checks.filter((c) => !c.ignored);
  return {
    total: relevant.length,
    failing: relevant.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel'),
    pending: relevant.filter((c) => c.bucket === 'pending'),
    passing: relevant.filter((c) => c.bucket === 'pass' || c.bucket === 'skip'),
  };
}

export const confirmationJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['confirmations'],
  properties: {
    confirmations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['index', 'reason', 'confirmed'],
        properties: { index: { type: 'integer' }, reason: { type: 'string' }, confirmed: { type: 'boolean' } },
      },
    },
  },
} as const;

const confirmationSchema = z.object({
  confirmations: z.array(z.object({ index: z.number().int(), confirmed: z.boolean(), reason: z.string().catch('') })),
});

export function parseConfirmations(value: unknown) {
  const data = typeof value === 'string' ? JSON.parse(extractJson(value)) : value;
  return confirmationSchema.parse(data).confirmations;
}

export function applyConfirmations(findings: PreparedFinding[], blocking: number[], confirmations: { index: number; confirmed: boolean; reason: string }[]) {
  const refuted = new Set(confirmations.filter((c) => !c.confirmed).map((c) => c.index));
  const confirmed = new Set(confirmations.filter((c) => c.confirmed).map((c) => c.index));
  let downgraded = 0;
  const result = findings.map((f, i) => {
    const position = blocking.indexOf(i);
    if (position < 0 || confirmed.has(position) || !refuted.has(position)) return f;
    downgraded++;
    return { ...f, severity: rank[f.severity] > rank.major ? ('major' as const) : f.severity, missing: null };
  });
  return { findings: result, downgraded };
}

export const severityLabel: Record<Severity, string> = {
  blocker: '🔴 Bloqueante',
  major: '🟠 Importante',
  minor: '🟡 Menor',
  nit: '⚪ Detalhe',
};

export const decisionLabel: Record<Decision, string> = {
  APPROVE: '✅ Aprovado',
  REQUEST_CHANGES: '❌ Mudanças necessárias',
  COMMENT: '💬 Apenas comentários',
};

const REVIEW_HEADING = '## Revisão automática';

export function isAutomaticReview(body: string) {
  return body.startsWith(REVIEW_HEADING);
}

export function isAutomaticComment(body: string) {
  return Object.values(severityLabel).some((label) => body.startsWith(`**${label}`));
}

export type FocusNames = Record<string, string>;

function focusTag(f: PreparedFinding, names: FocusNames) {
  return f.focus && names[f.focus] ? ` · ${names[f.focus]}` : '';
}

function commentBody(f: PreparedFinding, names: FocusNames) {
  let text = `**${severityLabel[f.severity]}${focusTag(f, names)} · ${f.title}**`;
  if (f.body) text += '\n\n' + f.body;
  if (f.suggestion !== null && f.suggestion.trim() !== '' && !f.suggestion.includes('```'))
    text += '\n\n```suggestion\n' + f.suggestion.replace(/\n$/, '') + '\n```';
  return text;
}

const verdictLine: Record<ReplyVerdict, string> = { accepted: '✅ Motivo aceito, apontamento desconsiderado', fixed: '✅ Corrigido', insisted: '💬 Continua valendo', waiting: '⏳ Pendente' };

export type ReviewPayload = {
  event: Decision;
  body: string;
  comments: { path: string; line: number; side: 'RIGHT'; body: string }[];
};

export function buildPayload(input: {
  summary: string;
  findings: readonly PreparedFinding[];
  decision: Decision;
  notes: readonly string[];
  footer: string;
  focusNames?: FocusNames;
  checks?: readonly CheckRun[] | null;
  replies?: readonly ThreadReply[];
}): ReviewPayload {
  const names = input.focusNames ?? {};
  const fresh = input.findings.filter((f) => !f.repeated);
  const inline = fresh.filter((f) => f.inline && f.line !== null);
  const loose = fresh.filter((f) => !f.inline || f.line === null);
  const pending = input.findings.filter((f) => f.repeated);
  const lines = [REVIEW_HEADING, '', input.summary.trim() || 'Sem resumo.', '', `**Decisão:** ${decisionLabel[input.decision]}`];
  const missing = input.findings.filter((f) => f.missing);
  if (missing.length) {
    lines.push('', '### O que falta');
    for (const f of missing) lines.push(`- ${f.missing} (\`${f.path}${f.line ? ':' + f.line : ''}\`)`);
  }
  if (loose.length) {
    lines.push('', '### Apontamentos');
    for (const f of loose)
      lines.push(`- ${severityLabel[f.severity]}${focusTag(f, names)} \`${f.path}${f.line ? ':' + f.line : ''}\` — **${f.title}**${f.body ? ': ' + f.body.replace(/\n+/g, ' ') : ''}`);
  }
  if (input.checks && input.checks.some((c) => !c.ignored)) {
    const summary = checkSummary(input.checks);
    lines.push('', '### Checks da PR', '', `${summary.passing.length} de ${summary.total} checks passando.`);
    const label = (c: CheckRun) => {
      const name = c.name.replace(/[[\]()<>`*_|]/g, '').slice(0, 120);
      return c.url && /^https:\/\/github\.com\//.test(c.url) ? `[${name}](${c.url})` : name;
    };
    for (const c of summary.failing) lines.push(`- ❌ ${label(c)} — ${c.bucket === 'cancel' ? 'cancelado' : 'falhou'}`);
    for (const c of summary.pending) lines.push(`- ⏳ ${label(c)} — em andamento`);
  }
  if (pending.length) {
    lines.push('', '### Ainda pendentes da revisão anterior');
    for (const f of pending) lines.push(`- ${severityLabel[f.severity]} \`${f.path}\` — ${f.title}`);
  }
  if (input.replies?.length) {
    lines.push('', '### Respostas avaliadas');
    for (const r of input.replies) lines.push(`- ${verdictLine[r.verdict]}: ${r.title} (\`${r.path}${r.line ? ':' + r.line : ''}\`)`);
  }
  if (input.notes.length) {
    lines.push('', '### Limitações');
    for (const note of input.notes) lines.push('- ' + note);
  }
  if (input.footer.trim()) lines.push('', '<sub>' + input.footer.trim() + '</sub>');
  return {
    event: input.decision,
    body: lines.join('\n'),
    comments: inline.map((f) => ({ path: f.path, line: f.line!, side: 'RIGHT', body: commentBody(f, names) })),
  };
}

export function payloadWithoutInline(payload: ReviewPayload): ReviewPayload {
  if (!payload.comments.length) return payload;
  const extra = payload.comments.map((c) => `#### \`${c.path}:${c.line}\`\n\n${c.body}`).join('\n\n');
  return { ...payload, body: payload.body + '\n\n### Comentários por linha\n\n' + extra, comments: [] };
}
