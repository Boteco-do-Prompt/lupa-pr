import { z } from 'zod';
import type { RemoteBlob, RemoteConversation } from './context.ts';
import type { RemoteFile } from './diff.ts';
import type { SearchHit } from './discovery.ts';
import { CommandError, type Runner } from './process.ts';
import type { CheckBucket, CheckRun, GithubDetails, GithubReview, PullRequest } from './types.ts';
import type { TreeFile } from './usages.ts';
import { isAutomaticReview, type ReviewPayload } from './review.ts';

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', '.lupa.md', '.github/copilot-instructions.md'];
const MAX_INSTRUCTION_CHARS = 16_000;

const SHA = /^[0-9a-f]{40}$/;
const SEARCH_PAGE = 100;
const MAX_SEARCH_PAGES = 3;
const MAX_REVIEWS = 1000;
export const MISSING_GH = 'GitHub CLI (gh) não encontrado. Instale o gh.';
export const OUTDATED_GH = 'O GitHub CLI (gh) desta máquina é antigo demais. Atualize o gh para a versão 2.45 ou mais nova.';

const count = z.number().int().nonnegative().nullable().optional().transform((n) => n ?? null);

const pullSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string().nullable(),
  state: z.string(),
  draft: z.boolean().optional().default(false),
  merged: z.boolean().nullable().optional(),
  merged_at: z.string().nullable().optional(),
  html_url: z.string(),
  user: z.object({ login: z.string() }).nullable(),
  head: z.object({ sha: z.string().regex(SHA), ref: z.string().optional().default('') }),
  base: z.object({ ref: z.string(), sha: z.string().optional().default(''), repo: z.object({ full_name: z.string() }) }),
  labels: z.array(z.object({ name: z.string() })).optional().default([]),
  additions: count,
  deletions: count,
  changed_files: count,
  commits: count,
  created_at: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
});

const searchSchema = z.object({
  total_count: z.number().optional(),
  incomplete_results: z.boolean().optional(),
  items: z.array(
    z.object({
      number: z.number().int().positive(),
      repository_url: z.string(),
      title: z.string().optional().default(''),
      html_url: z.string().optional().default(''),
      user: z.object({ login: z.string() }).nullable().optional(),
      labels: z.array(z.object({ name: z.string() })).optional().default([]),
      draft: z.boolean().optional().default(false),
      updated_at: z.string().nullable().optional(),
    }),
  ),
});

const receiptSchema = z.object({
  id: z.number().int().positive(),
  html_url: z.string(),
  commit_id: z.string().regex(SHA),
  submitted_at: z.string().nullable().optional(),
  state: z.string(),
  user: z.object({ login: z.string() }),
});

export type ReviewReceipt = z.infer<typeof receiptSchema>;

const reviewsSchema = z.array(
  z.object({
    id: z.number(),
    user: z.object({ login: z.string() }).nullable(),
    state: z.string(),
    body: z.string().nullable().optional(),
    commit_id: z.string().nullable().optional(),
    submitted_at: z.string().nullable().optional(),
    html_url: z.string().optional(),
  }),
);

const compareSchema = z.object({
  files: z
    .array(
      z.object({
        filename: z.string(),
        status: z.string(),
        patch: z.string().nullable().optional(),
        sha: z.string().nullable().optional(),
        previous_filename: z.string().nullable().optional(),
      }),
    )
    .optional()
    .default([]),
});

const rateSchema = z.object({
  resources: z.record(z.string(), z.object({ limit: z.number(), remaining: z.number(), reset: z.number() })),
});

const checkRunsSchema = z.array(
  z.object({
    id: z.number(),
    name: z.string(),
    status: z.string(),
    conclusion: z.string().nullable().optional(),
    html_url: z.string().nullable().optional(),
  }),
);

const statusSchema = z.object({
  statuses: z.array(z.object({ context: z.string(), state: z.string(), target_url: z.string().nullable().optional() })).default([]),
});

const actor = z.object({ login: z.string(), __typename: z.string() }).nullable();
const commentFields = z.object({
  author: actor,
  authorAssociation: z.string(),
  body: z.string(),
  isMinimized: z.boolean(),
  createdAt: z.string(),
});
const threadComment = commentFields.extend({ fullDatabaseId: z.coerce.number() });
const nodes = <T extends z.ZodType>(item: T) => z.object({ nodes: z.array(item) });

const conversationSchema = z.object({
  repository: z.object({
    pullRequest: z.object({
      commits: nodes(z.object({ commit: z.object({ messageHeadline: z.string(), messageBody: z.string(), parents: z.object({ totalCount: z.number() }) }) })),
      closingIssuesReferences: nodes(z.object({ number: z.number(), title: z.string(), body: z.string(), repository: z.object({ nameWithOwner: z.string() }) })),
      comments: nodes(commentFields),
      reviews: nodes(commentFields),
      reviewThreads: nodes(
        z.object({
          id: z.string(),
          path: z.string(),
          line: z.number().nullable(),
          isResolved: z.boolean(),
          isOutdated: z.boolean(),
          opening: nodes(threadComment),
          comments: nodes(threadComment),
        }),
      ),
    }),
  }),
});

const COMMENT_FIELDS = 'author { login __typename } authorAssociation body isMinimized createdAt';
const CONVERSATION_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      commits(last: 50) { nodes { commit { messageHeadline messageBody parents { totalCount } } } }
      closingIssuesReferences(first: 5) { nodes { number title body repository { nameWithOwner } } }
      comments(last: 30) { nodes { ${COMMENT_FIELDS} } }
      reviews(last: 30) { nodes { ${COMMENT_FIELDS} } }
      reviewThreads(last: 40) { nodes { id path line isResolved isOutdated opening: comments(first: 1) { nodes { fullDatabaseId ${COMMENT_FIELDS} } } comments(last: 10) { nodes { fullDatabaseId ${COMMENT_FIELDS} } } } }
    }
  }
}`;

const RESOLVE_MUTATION = 'mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }';
const resolveSchema = z.object({ resolveReviewThread: z.object({ thread: z.object({ isResolved: z.boolean() }) }) });

const blobsSchema = z.object({
  repository: z.record(z.string(), z.object({ isBinary: z.boolean().nullable().optional(), text: z.string().nullable().optional() }).nullable()),
});

function remoteComment(c: z.infer<typeof commentFields> & { fullDatabaseId?: number }) {
  return { author: c.author?.login ?? 'conta excluída', association: c.authorAssociation, bot: c.author?.__typename === 'Bot', hidden: c.isMinimized, body: c.body, id: c.fullDatabaseId ?? 0, at: c.createdAt };
}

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

const BLOBS_PER_QUERY = 50;

export class GitHub {
  private requests = 0;

  constructor(private readonly run: Runner) {}

  get calls() {
    return this.requests;
  }

  private env() {
    return { ...process.env, GH_PROMPT_DISABLED: '1', GH_PAGER: 'cat', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' };
  }

  private async api(path: string, extra: string[] = [], input?: string, signal?: AbortSignal) {
    this.requests++;
    try {
      return await this.run('gh', ['api', ...extra, path], { env: this.env(), input, timeoutMs: 60_000, signal });
    } catch (error) {
      throw translate(error);
    }
  }

  private async graphql<T>(schema: z.ZodType<T>, query: string, variables: Record<string, string | number>, signal?: AbortSignal): Promise<T> {
    const out = await this.api('graphql', ['--method', 'POST', '--input', '-'], JSON.stringify({ query, variables }), signal);
    return z.object({ data: schema }).parse(JSON.parse(out)).data;
  }

  private async list(path: string, items = '.[]', signal?: AbortSignal): Promise<unknown[]> {
    const out = await this.api(path, ['--paginate', '--jq', items], undefined, signal);
    return out.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
  }

  async viewer(signal?: AbortSignal): Promise<string> {
    const data = z.object({ login: z.string() }).parse(JSON.parse(await this.api('user', [], undefined, signal)));
    return data.login;
  }

  async searchPulls(query: string): Promise<{ hits: SearchHit[]; truncated: boolean }> {
    const hits: SearchHit[] = [];
    let truncated = false;
    for (let page = 1; page <= MAX_SEARCH_PAGES; page++) {
      const q = encodeURIComponent(query);
      const data = searchSchema.parse(JSON.parse(await this.api(`search/issues?per_page=${SEARCH_PAGE}&page=${page}&q=${q}`)));
      for (const item of data.items) {
        const repo = item.repository_url.replace(/^https:\/\/api\.github\.com\/repos\//, '');
        if (!REPO.test(repo)) continue;
        hits.push({
          repo,
          number: item.number,
          title: item.title,
          author: item.user?.login ?? '',
          labels: item.labels.map((l) => l.name),
          draft: item.draft,
          updatedAt: item.updated_at ?? null,
          url: item.html_url,
        });
      }
      truncated ||= !!data.incomplete_results;
      const total = data.total_count ?? hits.length;
      if (data.items.length < SEARCH_PAGE || hits.length >= total) {
        truncated ||= hits.length < total;
        break;
      }
      if (page === MAX_SEARCH_PAGES) truncated = true;
    }
    return { hits, truncated };
  }

  async checks(repo: string, sha: string, signal?: AbortSignal): Promise<Omit<CheckRun, 'ignored'>[]> {
    checkRepo(repo);
    if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('INVALID_SHA');
    const [checkRuns, statusOut] = await Promise.all([
      this.list(`repos/${repo}/commits/${sha}/check-runs?per_page=100`, '.check_runs[]', signal),
      this.api(`repos/${repo}/commits/${sha}/status`, [], undefined, signal),
    ]);
    const latest = new Map<string, { id: number; name: string; status: string; conclusion?: string | null; html_url?: string | null }>();
    for (const run of checkRunsSchema.parse(checkRuns)) {
      const current = latest.get(run.name);
      if (!current || run.id > current.id) latest.set(run.name, run);
    }
    const runs = [...latest.values()].map((r) => ({ name: r.name, bucket: checkRunBucket(r.status, r.conclusion), state: r.conclusion ?? r.status, url: r.html_url ?? null }));
    const statuses = statusSchema.parse(JSON.parse(statusOut)).statuses.map((s) => ({ name: s.context, bucket: statusBucket(s.state), state: s.state, url: s.target_url ?? null }));
    return [...runs, ...statuses].sort((a, b) => a.name.localeCompare(b.name));
  }

  async reviews(ref: PullRef, login: string, signal?: AbortSignal): Promise<GithubReview[]> {
    const repo = checkRepo(ref.repo);
    const reviews = reviewsSchema.parse((await this.list(`repos/${repo}/pulls/${ref.number}/reviews?per_page=100`, '.[]', signal)).slice(-MAX_REVIEWS));
    const wanted = login.toLowerCase();
    return reviews
      .filter((r) => r.user?.login.toLowerCase() === wanted && r.state !== 'PENDING')
      .map((r) => ({
        id: r.id,
        state: r.state,
        commitId: r.commit_id && SHA.test(r.commit_id) ? r.commit_id : null,
        submittedAt: r.submitted_at ?? null,
        hasBody: !!r.body?.trim(),
        byApp: isAutomaticReview(r.body ?? ''),
      }));
  }

  async compareFiles(repo: string, base: string, head: string, signal?: AbortSignal): Promise<RemoteFile[]> {
    checkRepo(repo);
    if (!SHA.test(head)) throw Error('INVALID_SHA');
    if (!/^[\w./-]+$/.test(base) || base.includes('..')) throw Error('INVALID_REF');
    const out = await this.api(`repos/${repo}/compare/${encodeURIComponent(base)}...${head}?per_page=100`, [], undefined, signal);
    return compareSchema.parse(JSON.parse(out)).files;
  }

  async details(): Promise<GithubDetails> {
    let scopes: string[] | null = null;
    try {
      const out = await this.run('gh', ['auth', 'status', '--hostname', 'github.com'], { env: this.env(), timeoutMs: 15_000, mergeStderr: true });
      const line = /Token scopes:\s*(.*)$/im.exec(out)?.[1];
      if (line !== undefined) scopes = [...line.matchAll(/'([^']+)'/g)].map((m) => m[1]!).filter((x) => /^[\w:-]+$/.test(x));
    } catch {
      scopes = null;
    }
    let rate: GithubDetails['rate'] = [];
    try {
      const data = rateSchema.parse(JSON.parse(await this.api('rate_limit')));
      rate = ['core', 'search', 'graphql']
        .filter((k) => data.resources[k])
        .map((k) => ({ resource: k, limit: data.resources[k]!.limit, remaining: data.resources[k]!.remaining, reset: new Date(data.resources[k]!.reset * 1000).toISOString() }));
    } catch {
      rate = [];
    }
    return { scopes, rate };
  }

  async rateReset(resource: 'core' | 'search'): Promise<Date | null> {
    try {
      const data = rateSchema.parse(JSON.parse(await this.api('rate_limit')));
      const entry = data.resources[resource];
      return entry && entry.remaining === 0 ? new Date(entry.reset * 1000) : null;
    } catch {
      return null;
    }
  }

  async repositories(): Promise<string[]> {
    const items = await this.list('user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member');
    const repos = z.array(z.object({ full_name: z.string(), archived: z.boolean().optional() })).parse(items);
    return repos.filter((r) => !r.archived && REPO.test(r.full_name)).map((r) => r.full_name);
  }

  private async names(path: string, field: 'login' | 'name'): Promise<string[]> {
    const items = z.array(z.record(z.string(), z.unknown())).parse(await this.list(path));
    return items.map((item) => item[field]).filter((v): v is string => typeof v === 'string' && !!v);
  }

  organizations() {
    return this.names('user/orgs?per_page=100', 'login');
  }

  labels(repo: string) {
    return this.names(`repos/${checkRepo(repo)}/labels?per_page=100`, 'name');
  }

  people(repo: string) {
    return this.names(`repos/${checkRepo(repo)}/assignees?per_page=100`, 'login');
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

  async pull(ref: PullRef, signal?: AbortSignal): Promise<PullRequest> {
    const repo = checkRepo(ref.repo);
    const data = pullSchema.parse(JSON.parse(await this.api(`repos/${repo}/pulls/${ref.number}`, [], undefined, signal)));
    return {
      repo: data.base.repo.full_name,
      number: data.number,
      title: data.title,
      body: data.body ?? '',
      author: data.user?.login ?? '',
      url: data.html_url,
      headSha: data.head.sha,
      headRef: data.head.ref,
      baseRef: data.base.ref,
      baseSha: SHA.test(data.base.sha) ? data.base.sha : '',
      draft: data.draft,
      open: data.state === 'open',
      merged: !!data.merged || !!data.merged_at,
      labels: data.labels.map((l) => l.name),
      additions: data.additions,
      deletions: data.deletions,
      changedFiles: data.changed_files,
      commits: data.commits,
      createdAt: data.created_at ?? null,
      updatedAt: data.updated_at ?? null,
    };
  }

  async diff(ref: PullRef, signal?: AbortSignal): Promise<string> {
    const repo = checkRepo(ref.repo);
    this.requests++;
    try {
      return await this.run('gh', ['pr', 'diff', String(ref.number), '--repo', repo, '--color', 'never'], {
        env: this.env(),
        timeoutMs: 120_000,
        signal,
      });
    } catch (error) {
      throw translate(error);
    }
  }

  async conversation(ref: PullRef, signal?: AbortSignal): Promise<RemoteConversation> {
    const [owner, name] = checkRepo(ref.repo).split('/') as [string, string];
    const { pullRequest: pull } = (await this.graphql(conversationSchema, CONVERSATION_QUERY, { owner, name, number: ref.number }, signal)).repository;
    return {
      commits: pull.commits.nodes.map(({ commit }) => ({ title: commit.messageHeadline, body: commit.messageBody, merge: commit.parents.totalCount > 1 })),
      issues: pull.closingIssuesReferences.nodes.map((i) => ({ repo: i.repository.nameWithOwner, number: i.number, title: i.title, body: i.body })),
      comments: [...pull.comments.nodes, ...pull.reviews.nodes].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(remoteComment),
      threads: pull.reviewThreads.nodes.flatMap((t) => {
        const [first] = t.opening.nodes;
        if (!first) return [];
        const later = t.comments.nodes.filter((c) => c.fullDatabaseId !== first.fullDatabaseId);
        return [{ id: t.id, commentId: first.fullDatabaseId, path: t.path, line: t.line, resolved: t.isResolved, outdated: t.isOutdated, comments: [first, ...later].map(remoteComment) }];
      }),
    };
  }

  async blobs(repo: string, sha: string, paths: readonly string[], signal?: AbortSignal): Promise<RemoteBlob[]> {
    const [owner, name] = checkRepo(repo).split('/') as [string, string];
    if (!SHA.test(sha)) throw Error('INVALID_SHA');
    if (!paths.length) return [];
    const variables = Object.fromEntries(paths.map((path, i) => [`f${i}`, `${sha}:${path}`]));
    const params = paths.map((_, i) => `, $f${i}: String!`).join('');
    const fields = paths.map((_, i) => `f${i}: object(expression: $f${i}) { ... on Blob { isBinary text } }`).join('\n');
    const query = `query($owner: String!, $name: String!${params}) { repository(owner: $owner, name: $name) { ${fields} } }`;
    const { repository } = await this.graphql(blobsSchema, query, { owner, name, ...variables }, signal);
    return paths.flatMap((path, i) => {
      const blob = repository[`f${i}`];
      return blob?.text && !blob.isBinary ? [{ path, text: blob.text }] : [];
    });
  }

  async tree(repo: string, sha: string, signal?: AbortSignal): Promise<TreeFile[]> {
    if (!SHA.test(sha)) throw Error('INVALID_SHA');
    const out = await this.api(`repos/${checkRepo(repo)}/git/trees/${sha}?recursive=1`, ['--jq', '.tree[] | select(.type == "blob") | "\\(.size)\\t\\(.path)"'], undefined, signal);
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => ({ size: Number(line.slice(0, line.indexOf('\t'))), path: line.slice(line.indexOf('\t') + 1) }));
  }

  async manyBlobs(repo: string, sha: string, paths: readonly string[], signal?: AbortSignal): Promise<RemoteBlob[]> {
    const batches = Array.from({ length: Math.ceil(paths.length / BLOBS_PER_QUERY) }, (_, i) => paths.slice(i * BLOBS_PER_QUERY, (i + 1) * BLOBS_PER_QUERY));
    return (await Promise.all(batches.map((batch) => this.blobs(repo, sha, batch, signal)))).flat();
  }

  async instructions(repo: string, ref: string, signal?: AbortSignal): Promise<string> {
    checkRepo(repo);
    const parts: string[] = [];
    for (const file of INSTRUCTION_FILES) {
      try {
        const text = await this.api(`repos/${repo}/contents/${file}?ref=${encodeURIComponent(ref)}`, [
          '-H',
          'Accept: application/vnd.github.raw',
        ], undefined, signal);
        const cut = text.length > MAX_INSTRUCTION_CHARS ? `\n\n(${file} continua: só o começo foi lido.)` : '';
        if (text.trim()) parts.push(`### ${file}\n\n${text.slice(0, MAX_INSTRUCTION_CHARS)}${cut}`);
      } catch (error) {
        if (signal?.aborted) throw error;
        continue;
      }
    }
    return parts.join('\n\n');
  }

  async findSubmission(ref: PullRef, login: string, sha: string, marker: string, signal?: AbortSignal): Promise<ReviewReceipt | null> {
    const reviews = reviewsSchema.parse(await this.list(`repos/${checkRepo(ref.repo)}/pulls/${ref.number}/reviews?per_page=100`, '.[]', signal));
    const matches = reviews.filter((r) => r.body?.trimEnd().endsWith(marker));
    if (!matches.length) return null;
    const match = matches[0]!;
    if (matches.length !== 1 || match.user?.login.toLowerCase() !== login.toLowerCase() || match.commit_id !== sha)
      throw new Error('O identificador de envio não corresponde a uma única revisão desta conta e deste commit.');
    return receiptSchema.parse(match);
  }

  async submit(ref: PullRef, payload: ReviewPayload & { commit_id: string }): Promise<ReviewReceipt> {
    const repo = checkRepo(ref.repo);
    if (!SHA.test(payload.commit_id)) throw Error('INVALID_SHA');
    const out = await this.api(`repos/${repo}/pulls/${ref.number}/reviews`, ['--method', 'POST', '--input', '-'], JSON.stringify(payload));
    return receiptSchema.parse(JSON.parse(out));
  }

  async reply(ref: PullRef, commentId: number, body: string) {
    const repo = checkRepo(ref.repo);
    const out = await this.api(`repos/${repo}/pulls/${ref.number}/comments/${commentId}/replies`, ['--method', 'POST', '--input', '-'], JSON.stringify({ body }));
    return z.object({ id: z.number().int().positive() }).parse(JSON.parse(out)).id;
  }

  async resolveThread(threadId: string) {
    const data = await this.graphql(resolveSchema, RESOLVE_MUTATION, { id: threadId });
    if (!data.resolveReviewThread.thread.isResolved) throw new Error('O GitHub não confirmou a resolução da conversa.');
  }
}

export class GitHubError extends Error {
  constructor(
    readonly code: 'AUTH' | 'MISSING_GH' | 'OUTDATED_GH' | 'RATE_LIMIT' | 'NOT_FOUND' | 'UNPROCESSABLE' | 'REJECTED' | 'REMOTE',
    message: string,
  ) {
    super(message);
  }
}

export function isOutdatedGh(output: string) {
  return /^unknown (shorthand )?(flag|command)/m.test(output);
}

function translate(error: unknown): Error {
  if (!(error instanceof CommandError)) return error instanceof Error ? error : Error(String(error));
  const detail = error.detail;
  if (error.code === 'MISSING_TOOL') return new GitHubError('MISSING_GH', MISSING_GH);
  if (isOutdatedGh(detail)) return new GitHubError('OUTDATED_GH', OUTDATED_GH);
  if (/auth login|not logged|401|Bad credentials|authentication/i.test(detail))
    return new GitHubError('AUTH', 'GitHub sem login. Conecte a sua conta em Conta GitHub.');
  if (/rate limit|HTTP 403.*limit|HTTP 429/i.test(detail))
    return new GitHubError('RATE_LIMIT', 'Limite de uso da API do GitHub atingido. Nova tentativa em breve.');
  if (/HTTP 404|Not Found/i.test(detail)) return new GitHubError('NOT_FOUND', 'Não encontrado no GitHub.');
  if (/HTTP 422|Unprocessable/i.test(detail)) return new GitHubError('UNPROCESSABLE', firstLine(detail));
  if (/HTTP (400|403|405|409)\b/i.test(detail)) return new GitHubError('REJECTED', firstLine(detail));
  if (error.code === 'TIMEOUT') return new GitHubError('REMOTE', 'O GitHub demorou demais para responder.');
  return new GitHubError('REMOTE', firstLine(detail) || 'Falha ao falar com o GitHub.');
}

function firstLine(text: string) {
  return text.split('\n').find((l) => l.trim())?.trim().slice(0, 300) ?? '';
}

export function isFatal(error: unknown) {
  return error instanceof GitHubError && ['AUTH', 'RATE_LIMIT', 'MISSING_GH', 'OUTDATED_GH'].includes(error.code);
}
