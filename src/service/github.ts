import { z } from 'zod';
import { CommandError, type Runner } from './process.ts';
import type { CheckBucket, CheckRun, PullRequest } from './types.ts';
import type { ReviewPayload } from './review.ts';

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', '.lupa.md', '.github/copilot-instructions.md'];
const MAX_INSTRUCTION_CHARS = 8000;

const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.string(),
  draft: z.boolean().optional().default(false),
  html_url: z.string(),
  user: z.object({ login: z.string() }).nullable(),
  head: z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) }),
  base: z.object({ ref: z.string(), repo: z.object({ full_name: z.string() }) }),
  labels: z.array(z.object({ name: z.string() })).optional().default([]),
});

const searchSchema = z.object({
  items: z.array(z.object({ number: z.number().int().positive(), repository_url: z.string() })),
});

const checkRunsSchema = z.array(
  z.object({
    check_runs: z.array(
      z.object({
        id: z.number(),
        name: z.string(),
        status: z.string(),
        conclusion: z.string().nullable().optional(),
        html_url: z.string().nullable().optional(),
      }),
    ),
  }),
);

const statusSchema = z.object({
  statuses: z.array(z.object({ context: z.string(), state: z.string(), target_url: z.string().nullable().optional() })).default([]),
});

export function checkRunBucket(status: string, conclusion: string | null | undefined): CheckBucket {
  if (status !== 'completed') return 'pending';
  switch (conclusion) {
    case 'success':
    case 'neutral':
      return 'pass';
    case 'skipped':
      return 'skip';
    case 'cancelled':
    case 'stale':
      return 'cancel';
    default:
      return 'fail';
  }
}

export function statusBucket(state: string): CheckBucket {
  if (state === 'success') return 'pass';
  if (state === 'pending') return 'pending';
  return 'fail';
}

export function checkRepo(repo: string) {
  if (!REPO.test(repo) || repo.includes('..')) throw Error('INVALID_REPOSITORY');
  return repo;
}

export function parsePullUrl(url: string) {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(url.trim());
  if (!match) return null;
  return { repo: checkRepo(match[1]!), number: Number(match[2]) };
}

export type PullRef = { repo: string; number: number };

export class GitHub {
  constructor(private readonly run: Runner) {}

  private env() {
    return { ...process.env, GH_PROMPT_DISABLED: '1', GH_PAGER: 'cat', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' };
  }

  private async api(path: string, extra: string[] = [], input?: string) {
    try {
      return await this.run('gh', ['api', ...extra, path], { env: this.env(), input, timeoutMs: 60_000 });
    } catch (error) {
      throw translate(error);
    }
  }

  async viewer(): Promise<string> {
    const data = z.object({ login: z.string() }).parse(JSON.parse(await this.api('user')));
    return data.login;
  }

  private async search(qualifier: string): Promise<PullRef[]> {
    const q = encodeURIComponent('is:pr is:open draft:false archived:false ' + qualifier);
    const data = searchSchema.parse(JSON.parse(await this.api(`search/issues?per_page=100&q=${q}`)));
    return data.items.flatMap((item) => {
      const repo = item.repository_url.replace(/^https:\/\/api\.github\.com\/repos\//, '');
      return REPO.test(repo) ? [{ repo, number: item.number }] : [];
    });
  }

  async checks(repo: string, sha: string): Promise<Omit<CheckRun, 'ignored'>[]> {
    checkRepo(repo);
    if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('INVALID_SHA');
    const [runsOut, statusOut] = await Promise.all([
      this.api(`repos/${repo}/commits/${sha}/check-runs?per_page=100`, ['--paginate', '--slurp']),
      this.api(`repos/${repo}/commits/${sha}/status`),
    ]);
    const latest = new Map<string, { id: number; name: string; status: string; conclusion?: string | null; html_url?: string | null }>();
    for (const run of checkRunsSchema.parse(JSON.parse(runsOut)).flatMap((page) => page.check_runs)) {
      const current = latest.get(run.name);
      if (!current || run.id > current.id) latest.set(run.name, run);
    }
    const runs = [...latest.values()].map((r) => ({ name: r.name, bucket: checkRunBucket(r.status, r.conclusion), state: r.conclusion ?? r.status, url: r.html_url ?? null }));
    const statuses = statusSchema.parse(JSON.parse(statusOut)).statuses.map((s) => ({ name: s.context, bucket: statusBucket(s.state), state: s.state, url: s.target_url ?? null }));
    return [...runs, ...statuses].sort((a, b) => a.name.localeCompare(b.name));
  }

  requested(includeTeams: boolean) {
    return this.search(includeTeams ? 'review-requested:@me' : 'user-review-requested:@me');
  }

  authored() {
    return this.search('author:@me');
  }

  async repositories(): Promise<string[]> {
    const out = await this.api('user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member', ['--paginate', '--slurp']);
    const pages = z.array(z.array(z.object({ full_name: z.string(), archived: z.boolean().optional() }))).parse(JSON.parse(out));
    return pages.flat().filter((r) => !r.archived && REPO.test(r.full_name)).map((r) => r.full_name);
  }

  async authStatus(): Promise<'connected' | 'logged-out' | 'missing-gh'> {
    try {
      await this.run('gh', ['auth', 'status', '--hostname', 'github.com'], { env: this.env(), timeoutMs: 15_000 });
      return 'connected';
    } catch (error) {
      if (error instanceof CommandError && error.code === 'MISSING_TOOL') return 'missing-gh';
      return 'logged-out';
    }
  }

  async logout(login: string) {
    try {
      await this.run('gh', ['auth', 'logout', '--hostname', 'github.com', '--user', login], { env: this.env(), timeoutMs: 30_000 });
    } catch (error) {
      throw translate(error);
    }
  }

  async pull(ref: PullRef): Promise<PullRequest> {
    const repo = checkRepo(ref.repo);
    const data = pullSchema.parse(JSON.parse(await this.api(`repos/${repo}/pulls/${ref.number}`)));
    return {
      repo: data.base.repo.full_name,
      number: data.number,
      title: data.title,
      body: data.body ?? '',
      author: data.user?.login ?? '',
      url: data.html_url,
      headSha: data.head.sha,
      baseRef: data.base.ref,
      draft: data.draft,
      open: data.state === 'open',
      labels: data.labels.map((l) => l.name),
    };
  }

  async diff(ref: PullRef): Promise<string> {
    const repo = checkRepo(ref.repo);
    try {
      return await this.run('gh', ['pr', 'diff', String(ref.number), '--repo', repo, '--color', 'never'], {
        env: this.env(),
        timeoutMs: 120_000,
      });
    } catch (error) {
      throw translate(error);
    }
  }

  async instructions(repo: string, ref: string): Promise<string> {
    checkRepo(repo);
    const parts: string[] = [];
    for (const file of INSTRUCTION_FILES) {
      try {
        const text = await this.api(`repos/${repo}/contents/${file}?ref=${encodeURIComponent(ref)}`, [
          '-H',
          'Accept: application/vnd.github.raw',
        ]);
        if (text.trim()) parts.push(`### ${file}\n\n${text.slice(0, MAX_INSTRUCTION_CHARS)}`);
      } catch {
        continue;
      }
    }
    return parts.join('\n\n');
  }

  async submit(ref: PullRef, payload: ReviewPayload): Promise<{ id: number; url: string }> {
    const repo = checkRepo(ref.repo);
    const out = await this.api(`repos/${repo}/pulls/${ref.number}/reviews`, ['--method', 'POST', '--input', '-'], JSON.stringify(payload));
    const data = z.object({ id: z.number(), html_url: z.string() }).parse(JSON.parse(out));
    return { id: data.id, url: data.html_url };
  }
}

export class GitHubError extends Error {
  constructor(
    readonly code: 'AUTH' | 'MISSING_GH' | 'RATE_LIMIT' | 'NOT_FOUND' | 'UNPROCESSABLE' | 'REMOTE',
    message: string,
  ) {
    super(message);
  }
}

function translate(error: unknown): Error {
  if (!(error instanceof CommandError)) return error instanceof Error ? error : Error(String(error));
  const detail = error.detail;
  if (error.code === 'MISSING_TOOL') return new GitHubError('MISSING_GH', 'GitHub CLI (gh) não encontrado. Instale o gh.');
  if (/auth login|not logged|401|Bad credentials|authentication/i.test(detail))
    return new GitHubError('AUTH', 'Entre no GitHub pelo terminal com: gh auth login');
  if (/rate limit|HTTP 403.*limit|HTTP 429/i.test(detail))
    return new GitHubError('RATE_LIMIT', 'Limite de uso da API do GitHub atingido. Nova tentativa em breve.');
  if (/HTTP 404|Not Found/i.test(detail)) return new GitHubError('NOT_FOUND', 'Não encontrado no GitHub.');
  if (/HTTP 422|Unprocessable/i.test(detail)) return new GitHubError('UNPROCESSABLE', firstLine(detail));
  if (error.code === 'TIMEOUT') return new GitHubError('REMOTE', 'O GitHub demorou demais para responder.');
  return new GitHubError('REMOTE', firstLine(detail) || 'Falha ao falar com o GitHub.');
}

function firstLine(text: string) {
  return text.split('\n').find((l) => l.trim())?.trim().slice(0, 300) ?? '';
}
