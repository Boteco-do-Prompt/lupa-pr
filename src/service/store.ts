import type { SQLInputValue } from 'node:sqlite';
import { Database, filterValue, filterValues, json, marks, MAX_FACET_VALUES, orderBy, REVIEWED, searchClause, str, type Clause, type Row } from './database.ts';
import type { Coverage, Snapshot } from './diff.ts';
import type { SearchHit } from './discovery.ts';
import { isFormalReview, REVIEWED_STATUSES, type RoundFact } from './eligibility.ts';
import { Outcomes } from './outcomes.ts';
import { PromptStore } from './prompt-store.ts';
import type { PostedFinding } from './replies.ts';
import { LEGACY_SETTING_KEYS, normalizeOverrides, normalizeSettings } from './settings.ts';
import { Storage } from './storage.ts';
import {
  hiddenSituations,
  pullSituations,
  REPLACED_NOTE,
  type AgentAttempt,
  type CheckRun,
  type Decision,
  type DeliveryState,
  type DiscoverySource,
  type Eligibility,
  type EligibilityCode,
  type FindingRow,
  type GithubReview,
  type GithubReviewRow,
  type HistoryRow,
  type ListQuery,
  type ListResult,
  type LogRow,
  type Overview,
  type PreparedFinding,
  type Priority,
  type PullRequest,
  type PullResult,
  type PullRow,
  type PullSituation,
  type QueueRow,
  type RepoOverrides,
  type RepoRow,
  type RoundDetail,
  type RoundEdits,
  type RoundRow,
  type RoundScope,
  type RoundStatus,
  type RoundStep,
  type Settings,
  type Severity,
  type Suggestions,
  type ThreadReply,
} from './types.ts';

const MAX_SNAPSHOTS_PER_PULL = 10;
export const MAX_DELIVERY_RETRIES = 4;
export type Removal = { fingerprint: string; path: string; title: string; severity: Severity; focus: string | null };

const toScope = (value: unknown): RoundScope => (value === 'incremental' || value === 'replies' ? value : 'full');

export const WAITING_FOR_AGENT = 'Aguardando agente disponível.';

const PR_JOINS = `
  from prs p
  left join rounds l on l.id = (select max(id) from rounds where pr_key = p.key)
  left join rounds f on f.id = (select max(id) from rounds where pr_key = p.key and status != 'running')
  left join rounds a on a.id = (select max(id) from rounds where pr_key = p.key and status in ${REVIEWED})
  left join queue q on q.pr_key = p.key
`;

const PR_STATUS = `
    case
      when q.started_at is not null or l.status = 'running' then 'running'
      when p.open = 0 then 'closed'
      when p.ignored = 1 then 'ignored'
      when q.pr_key is not null and p.eligibility = 'waiting-checks' then 'waiting-checks'
      when q.pr_key is not null then 'queued'
      when a.status = 'pending' then 'pending'
      when p.eligibility is null or p.eligibility in ('unknown', 'closed', 'ignored') then 'unknown'
      when p.eligibility in ('eligible', 'queued', 'running', 'waiting-checks') then 'eligible'
      when p.eligibility = 'analyzed' and a.status = 'simulated' then 'simulated'
      else p.eligibility
    end as situation,
    case when f.id is null then 'none' when f.status in ('failed', 'cancelled', 'discarded') then f.status else f.decision end as result
`;

const PR_VIEW = `
  select p.*,
    (select count(*) from rounds r where r.pr_key = p.key) as rounds,
    a.id as review_round_id, a.decision as review_decision, a.head_sha as review_sha, coalesce(l.started_at, p.updated_at) as last_at,
    q.manual as q_manual, q.enqueued_at as q_enqueued_at, q.not_before as q_not_before, q.note as q_note, q.started_at as q_started_at,
    case when q.pr_key is null then null when q.started_at is not null then 'running' else 'queued' end as q_status,
    ${PR_STATUS}
  ${PR_JOINS}
`;

const PR_FACET_VIEW = `select p.repo, p.author, p.title, p.head_ref, p.number, p.priority, p.labels, p.sources, ${PR_STATUS} ${PR_JOINS}`;

const SITUATION_RANK = `case situation ${pullSituations.map((s, i) => `when '${s}' then ${i}`).join(' ')} end`;

const QUEUE_ORDER = `(q.started_at is null), q.manual desc, p.priority desc, q.enqueued_at, q.pr_key`;

export type PullFacts = {
  key: string;
  repo: string;
  number: number;
  author: string;
  labels: string[];
  draft: boolean;
  open: boolean;
  headSha: string;
  baseRef: string;
  ignored: boolean;
  disabled: boolean;
  priority: Priority;
  skipSha: string | null;
  settledSha: string | null;
  sources: DiscoverySource[];
  provisional: boolean;
  eligibility: EligibilityCode | null;
  updatedAt: string | null;
  syncedAt: string | null;
  answeredAt: string | null;
  answersCheckedAt: string | null;
};

export type BaselineRecord = { kind: 'github' | 'app'; sha: string; at: string; state: string | null; roundId: number | null };

export type Delivery = {
  token: string;
  phase: DeliveryState['phase'];
  automatic: boolean;
  fallback: boolean;
  checkedMissing?: boolean;
  retries: number;
  retryAt: string | null;
};

export type QueueEntry = {
  key: string;
  repo: string;
  number: number;
  headSha: string;
  manual: boolean;
  full: boolean;
  priority: Priority;
  enqueuedAt: string;
  notBefore: string | null;
  note: string | null;
  startedAt: string | null;
  checksSince: string | null;
  waitingAgent: boolean;
};

export function prKey(repo: string, number: number) {
  return `${repo}#${number}`;
}

export class Store extends Database {
  readonly prompts = new PromptStore(this);
  readonly storage = new Storage(this);
  readonly outcomes = new Outcomes(this);

  constructor(file: string, now?: () => Date) {
    super(file, now);
    this.run(`update rounds set status = 'cancelled', error = 'Interrompida ao fechar o aplicativo.', finished_at = ? where status = 'running'`, this.iso());
    this.run('update queue set started_at = null where started_at is not null');
    this.run(
      `update rounds set delivery = case when json_extract(delivery, '$.automatic') = 1 then json_set(delivery, '$.retryAt', ?) end
       where json_extract(delivery, '$.phase') = 'checking' and json_extract(delivery, '$.retryAt') is null`,
      this.iso(),
    );
  }

  settings(): Settings {
    const stored: Record<string, unknown> = {};
    for (const row of this.all('select key, value from settings')) stored[String(row.key)] = json(row.value, undefined);
    return normalizeSettings(stored);
  }

  saveSettings(patch: Partial<Settings>) {
    const next = normalizeSettings({ ...this.settings(), ...patch });
    const insert = this.db.prepare('insert into settings(key, value) values (?, ?) on conflict(key) do update set value = excluded.value');
    this.transaction(() => {
      for (const [key, value] of Object.entries(next)) insert.run(key, JSON.stringify(value));
      this.run(`delete from settings where key in (${LEGACY_SETTING_KEYS.map(() => '?').join(',')})`, ...LEGACY_SETTING_KEYS);
    });
    return next;
  }

  resetSettings(preserved: Partial<Settings>, includeRepos = false) {
    const insert = this.db.prepare('insert into settings(key, value) values (?, ?)');
    this.transaction(() => {
      this.run('delete from settings');
      for (const [key, value] of Object.entries(preserved)) if (value !== undefined) insert.run(key, JSON.stringify(value));
      if (includeRepos) this.run(`update repos set enabled = null, overrides = '{}'`);
    });
  }

  upsertPull(pull: PullRequest, seenUpdatedAt?: string | null) {
    const now = this.iso();
    this.run(
      `insert into prs(key, repo, number, title, author, url, head_sha, open, labels, updated_at, head_ref, base_ref, base_sha, draft, merged,
         additions, deletions, changed_files, commits, created_at, remote_updated_at, synced_at, seen_updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(key) do update set title = excluded.title, author = excluded.author, url = excluded.url, head_sha = excluded.head_sha,
         open = excluded.open, labels = excluded.labels, updated_at = excluded.updated_at, head_ref = excluded.head_ref, base_ref = excluded.base_ref,
         base_sha = excluded.base_sha, draft = excluded.draft, merged = excluded.merged, additions = excluded.additions, deletions = excluded.deletions,
         changed_files = excluded.changed_files, commits = excluded.commits, created_at = excluded.created_at, remote_updated_at = excluded.remote_updated_at,
         synced_at = excluded.synced_at, seen_updated_at = coalesce(excluded.seen_updated_at, prs.seen_updated_at)`,
      prKey(pull.repo, pull.number), pull.repo, pull.number, pull.title, pull.author, pull.url, pull.headSha, pull.open ? 1 : 0, JSON.stringify(pull.labels), now,
      pull.headRef, pull.baseRef, pull.baseSha, pull.draft ? 1 : 0, pull.merged ? 1 : 0, pull.additions, pull.deletions, pull.changedFiles, pull.commits,
      pull.createdAt, pull.updatedAt, now, seenUpdatedAt ?? pull.updatedAt ?? null,
    );
    this.seeRepo(pull.repo);
  }

  touchFromHit(hit: SearchHit) {
    this.run(
      'update prs set title = ?, labels = ?, draft = ?, author = case when ? != \'\' then ? else author end where key = ?',
      hit.title, JSON.stringify(hit.labels), hit.draft ? 1 : 0, hit.author, hit.author, prKey(hit.repo, hit.number),
    );
  }

  needsRefresh(key: string, remoteUpdatedAt: string | null, maxAgeMs: number) {
    const row = this.get('select open, synced_at, seen_updated_at from prs where key = ?', key);
    if (!row || row.open !== 1 || !row.synced_at) return true;
    if (remoteUpdatedAt && remoteUpdatedAt !== str(row.seen_updated_at)) return true;
    return this.now().getTime() - Date.parse(String(row.synced_at)) > maxAgeMs;
  }

  unmatchedSince(limit: Date) {
    return this.all(`select key from prs where open = 1 and sources = '[]' and coalesce(synced_at, '') < ? order by synced_at, key`, limit.toISOString()).map((r) => String(r.key));
  }

  setPullOpen(key: string, open: boolean, merged = false) {
    this.run('update prs set open = ?, merged = ?, synced_at = ? where key = ?', open ? 1 : 0, merged ? 1 : 0, this.iso(), key);
  }

  setSources(found: Map<string, DiscoverySource[]>, provisional = new Set<string>()) {
    const lost: string[] = [];
    const update = this.db.prepare('update prs set sources = ?, matched_at = ?, provisional = ? where key = ?');
    this.transaction(() => {
      for (const row of this.all(`select key from prs where sources != '[]'`)) {
        const key = String(row.key);
        if (!found.has(key)) {
          lost.push(key);
          update.run('[]', null, 0, key);
        }
      }
      for (const [key, sources] of found) update.run(JSON.stringify(sources), this.iso(), Number(provisional.has(key)), key);
    });
    return lost;
  }

  followUpsDue(keys: ReadonlySet<string>, limit: number) {
    const now = this.now().getTime();
    return new Set(
      this.all(`select key, follow_checked_at, idle_followups from prs where open = 1
        order by follow_checked_at, answered_at is null, priority desc, key`)
        .filter((r) => {
          if (!keys.has(String(r.key))) return false;
          const idle = Number(r.idle_followups);
          return !idle || !r.follow_checked_at || now - Date.parse(String(r.follow_checked_at)) >= Math.min(30, 2 ** idle) * 60_000;
        })
        .slice(0, limit)
        .map((r) => String(r.key)),
    );
  }

  recordFollowUp(key: string, unchanged: boolean) {
    this.run('update prs set follow_checked_at = ?, idle_followups = case when ? then min(5, idle_followups + 1) else 0 end where key = ?', this.iso(), Number(unchanged), key);
  }

  addSource(key: string, source: DiscoverySource) {
    const facts = this.facts(key);
    if (!facts || facts.sources.includes(source)) return;
    this.run('update prs set sources = ?, matched_at = ? where key = ?', JSON.stringify([...facts.sources, source]), this.iso(), key);
  }

  clearSources() {
    this.run(`update prs set sources = '[]', matched_at = null where sources != '[]'`);
  }

  private toFacts(row: Row): PullFacts {
    return {
      key: String(row.key),
      repo: String(row.repo),
      number: Number(row.number),
      author: String(row.author),
      labels: json(row.labels, []),
      draft: row.draft === 1,
      open: row.open === 1,
      headSha: String(row.head_sha),
      baseRef: String(row.base_ref ?? ''),
      ignored: row.ignored === 1,
      disabled: row.disabled === 1,
      priority: Math.max(-1, Math.min(1, Number(row.priority ?? 0))) as Priority,
      skipSha: str(row.skip_sha),
      settledSha: str(row.settled_sha),
      sources: json(row.sources, []),
      provisional: row.provisional === 1,
      eligibility: (str(row.eligibility) as EligibilityCode | null) ?? null,
      updatedAt: str(row.remote_updated_at),
      syncedAt: str(row.synced_at),
      answeredAt: str(row.answered_at),
      answersCheckedAt: str(row.answers_checked_at),
    };
  }

  facts(key: string): PullFacts | null {
    const row = this.get('select * from prs where key = ?', key);
    return row ? this.toFacts(row) : null;
  }

  evaluationKeys() {
    return this.all(`select key from prs where open = 1 or key in (select pr_key from queue) order by key`).map((r) => String(r.key));
  }

  setIgnored(key: string, ignored: boolean) {
    this.transaction(() => {
      this.run('update prs set ignored = ? where key = ?', ignored ? 1 : 0, key);
      if (ignored) this.run('delete from queue where pr_key = ? and started_at is null', key);
    });
  }

  setDisabled(key: string, disabled: boolean) {
    this.transaction(() => {
      this.run('update prs set disabled = ? where key = ?', disabled ? 1 : 0, key);
      if (disabled) this.run('delete from queue where pr_key = ? and started_at is null and manual = 0', key);
    });
  }

  setPriority(key: string, priority: Priority) {
    this.run('update prs set priority = ? where key = ?', priority, key);
  }

  setSkipSha(key: string, sha: string | null) {
    this.run('update prs set skip_sha = ? where key = ?', sha, key);
  }

  setAnswered(key: string, answeredAt: string | null, checkedAt: string | null) {
    this.run('update prs set answered_at = ?, answers_checked_at = ? where key = ?', answeredAt, checkedAt, key);
  }

  evaluatedAnswers(key: string) {
    return new Set(
      this.all(
        `select json_extract(a.value, '$.answerId') as id from rounds r, json_each(r.replies) a where r.pr_key = ? and r.status in ${REVIEWED}
         and not exists (select 1 from json_each(r.notes) n where n.value = ?)`, key, REPLACED_NOTE,
      ).map((r) => Number(r.id)),
    );
  }

  setEligibility(key: string, value: Eligibility, baseline: BaselineRecord | null) {
    this.run(
      'update prs set eligibility = ?, eligibility_ok = ?, eligibility_note = ?, evaluated_at = ?, baseline = ? where key = ?',
      value.code, value.eligible ? 1 : 0, value.message.slice(0, 1000), value.checkedAt, baseline ? JSON.stringify(baseline) : null, key,
    );
  }

  roundsSince(since: Date) {
    return Number(this.get(`select count(*) as n from rounds where started_at >= ? and status not in ('failed', 'cancelled')`, since.toISOString())!.n);
  }

  oldestRoundSince(since: Date) {
    return str(this.get(`select min(started_at) as at from rounds where started_at >= ? and status not in ('failed', 'cancelled')`, since.toISOString())?.at);
  }

  roundFacts(key: string): RoundFact[] {
    return this.all(
      `select r.id, r.head_sha, r.status, r.decision, r.trigger, r.scope, r.started_at, r.finished_at, r.published_at, r.github_review_id,
         (select count(*) from rounds x where x.pr_key = r.pr_key and x.id <= r.id) as seq
       from rounds r where r.pr_key = ? order by r.id`,
      key,
    ).map((r) => ({
      id: Number(r.id),
      seq: Number(r.seq),
      headSha: String(r.head_sha),
      status: String(r.status) as RoundStatus,
      decision: (str(r.decision) as Decision | null) ?? null,
      startedAt: String(r.started_at),
      finishedAt: str(r.finished_at),
      publishedAt: str(r.published_at),
      githubReviewId: r.github_review_id === null || r.github_review_id === undefined ? null : Number(r.github_review_id),
      trigger: r.trigger === 'manual' ? 'manual' : 'auto',
      scope: toScope(r.scope),
    }));
  }

  draft(key: string): RoundDetail | null {
    const last = this.roundFacts(key).findLast((r) => REVIEWED_STATUSES.includes(r.status));
    if (last?.status !== 'pending' && last?.status !== 'simulated') return null;
    const round = this.round(last.id)!;
    return round.delivery && round.delivery.phase !== 'checking' ? null : round;
  }

  removals(id: number) {
    return json<Removal[]>(this.get('select removals from rounds where id = ?', id)?.removals, []);
  }

  inheritEdits(id: number, removals: readonly Removal[], edited: boolean) {
    this.run('update rounds set removals = ?, edited = ? where id = ?', JSON.stringify(removals), Number(edited), id);
  }

  moveRound(id: number, headSha: string, findings: readonly FindingRow[]) {
    this.run('update rounds set head_sha = ? where id = ?', headSha, id);
    for (const f of findings) this.run('update findings set line = ?, inline = ? where id = ?', f.line, Number(f.inline), f.id);
  }

  replaceGithubReviews(key: string, reviews: GithubReview[]) {
    this.transaction(() => {
      this.run('delete from github_reviews where pr_key = ?', key);
      for (const review of reviews) this.addGithubReview(key, review);
    });
  }

  githubReviews(key: string): GithubReview[] {
    return this.all('select * from github_reviews where pr_key = ? order by submitted_at, id', key).map((r) => ({
      id: Number(r.id),
      state: String(r.state),
      commitId: str(r.commit_id),
      submittedAt: str(r.submitted_at),
      hasBody: r.has_body === 1,
      byApp: r.by_app === 1,
    }));
  }

  listHistory(query: ListQuery): ListResult<HistoryRow> {
    const base = `
      select 'round' as kind, id, coalesce(finished_at, started_at) as at, pr_key, github_review_id from rounds
      union all
      select 'github', g.id, g.submitted_at, g.pr_key, null from github_reviews g where not exists (select 1 from rounds x where x.github_review_id = g.id)`;
    return this.paged(base, ['pr_key = ?'], [filterValue(query, 'pr') ?? ''], 'at desc, id desc', query, (r): HistoryRow => {
      const at = str(r.at) ?? '';
      if (r.kind === 'round') {
        const dismissed = !!this.get(`select 1 from github_reviews where id = ? and state = 'DISMISSED'`, r.github_review_id as SQLInputValue);
        return { key: 'round-' + r.id, at, kind: 'round', round: this.toRound(this.get(this.roundSelect + ' where r.id = ?', Number(r.id))!), dismissed };
      }
      const g = this.get('select * from github_reviews where id = ?', Number(r.id))!;
      const review: GithubReviewRow = { id: Number(g.id), prKey: String(g.pr_key), state: String(g.state), commitId: str(g.commit_id), submittedAt: str(g.submitted_at), hasBody: g.has_body === 1 };
      return { key: 'github-' + r.id, at, kind: 'github', review, counts: isFormalReview(review) };
    });
  }

  saveSnapshot(key: string, sha: string, snapshot: Snapshot) {
    this.transaction(() => {
      this.run(
        'insert into snapshots(pr_key, sha, files, created_at) values (?, ?, ?, ?) on conflict(pr_key, sha) do update set files = excluded.files, created_at = excluded.created_at',
        key, sha, JSON.stringify(snapshot), this.iso(),
      );
      this.run(
        'delete from snapshots where pr_key = ? and sha not in (select sha from snapshots where pr_key = ? order by created_at desc limit ?)',
        key, key, MAX_SNAPSHOTS_PER_PULL,
      );
    });
  }

  snapshot(key: string, sha: string): Snapshot | null {
    const row = this.get('select files from snapshots where pr_key = ? and sha = ?', key, sha);
    return row ? json<Snapshot | null>(row.files, null) : null;
  }

  enqueue(key: string, headSha: string, options: { manual?: boolean; full?: boolean; notBefore?: string | null; note?: string | null; waitingAgent?: boolean } = {}) {
    this.run(
      `insert into queue(pr_key, head_sha, manual, full, enqueued_at, not_before, note, waiting_agent) values (?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(pr_key) do update set
         waiting_agent = excluded.waiting_agent,
         checks_since = case when queue.started_at is null and queue.head_sha != excluded.head_sha then null else queue.checks_since end,
         note = case when queue.started_at is not null then queue.note when queue.head_sha = excluded.head_sha and queue.waiting_agent = excluded.waiting_agent then coalesce(excluded.note, queue.note) else excluded.note end,
         head_sha = case when queue.started_at is null then excluded.head_sha else queue.head_sha end,
         manual = max(queue.manual, excluded.manual),
         full = max(queue.full, excluded.full),
         not_before = case when queue.started_at is null then excluded.not_before else queue.not_before end`,
      key, headSha, options.manual ? 1 : 0, options.full ? 1 : 0, this.iso(), options.notBefore ?? null, options.note ?? null, Number(!!options.waitingAgent),
    );
  }

  addGithubReview(key: string, review: GithubReview) {
    this.run(
      'insert or replace into github_reviews(id, pr_key, state, commit_id, submitted_at, has_body, by_app) values (?, ?, ?, ?, ?, ?, ?)',
      review.id, key, review.state, review.commitId, review.submittedAt, review.hasBody ? 1 : 0, review.byApp ? 1 : 0,
    );
  }

  dequeue(key: string, includeRunning = false) {
    return Number(this.run(`delete from queue where pr_key = ?${includeRunning ? '' : ' and started_at is null'}`, key).changes);
  }

  private toQueueEntry(r: Row): QueueEntry {
    return {
      key: String(r.pr_key),
      repo: String(r.repo),
      number: Number(r.number),
      headSha: String(r.head_sha),
      manual: r.manual === 1,
      full: r.full === 1,
      priority: Number(r.priority ?? 0) as Priority,
      enqueuedAt: String(r.enqueued_at),
      notBefore: str(r.not_before),
      note: str(r.note),
      startedAt: str(r.started_at),
      checksSince: str(r.checks_since),
      waitingAgent: r.waiting_agent === 1,
    };
  }

  queueEntries(): QueueEntry[] {
    return this.all(`select q.*, p.priority, p.repo, p.number from queue q join prs p on p.key = q.pr_key order by ${QUEUE_ORDER}`).map((r) => this.toQueueEntry(r));
  }

  queueEntry(key: string): QueueEntry | null {
    const row = this.get('select q.*, p.priority, p.repo, p.number from queue q join prs p on p.key = q.pr_key where q.pr_key = ?', key);
    return row ? this.toQueueEntry(row) : null;
  }

  hasManualReady(now: Date) {
    return !!this.get('select 1 from queue where manual = 1 and started_at is null and (not_before is null or not_before <= ?)', now.toISOString());
  }

  markQueueStarted(key: string, started: boolean) {
    this.run('update queue set started_at = ? where pr_key = ?', started ? this.iso() : null, key);
  }

  waitForAgent(key: string, until: Date, reason: string) {
    this.run(
      'update queue set started_at = null, waiting_agent = 1, not_before = ?, note = ? where pr_key = ?',
      until.toISOString(), `${WAITING_FOR_AGENT} ${reason}`, key,
    );
  }

  hasWaitingAgents() {
    return !!this.get('select 1 from queue where waiting_agent = 1 and started_at is null limit 1');
  }

  wakeAgents() {
    return this.run('update queue set waiting_agent = 0, not_before = null, note = null where waiting_agent = 1 and started_at is null').changes;
  }

  setQueueWait(key: string, notBefore: string | null, note: string | null, checksSince?: string | null) {
    this.run(
      'update queue set not_before = ?, note = ?, checks_since = coalesce(?, checks_since) where pr_key = ? and started_at is null',
      notBefore, note, checksSince ?? null, key,
    );
  }

  private queuePositions() {
    const positions = new Map<string, number>();
    let n = 0;
    for (const entry of this.queueEntries()) if (!entry.startedAt) positions.set(entry.key, ++n);
    return positions;
  }

  listQueue(query: ListQuery): ListResult<QueueRow> {
    const positions = this.queuePositions();
    const base = `select q.*, p.priority, p.repo, p.number, p.title, p.author, p.eligibility, p.eligibility_ok, p.eligibility_note, p.evaluated_at,
        (select r.started_at from rounds r where r.pr_key = q.pr_key and r.status = 'running' order by r.id desc limit 1) as round_started
      from queue q join prs p on p.key = q.pr_key`;
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (query.search?.trim()) {
      const like = '%' + query.search.trim() + '%';
      where.push('(title like ? or repo like ? or author like ?)');
      params.push(like, like, like);
    }
    const order = `(started_at is null), manual desc, priority desc, enqueued_at, pr_key`;
    return this.paged(base, where, params, order, { ...query, sort: undefined }, (r) => ({
      key: String(r.pr_key),
      repo: String(r.repo),
      number: Number(r.number),
      title: String(r.title),
      author: String(r.author),
      headSha: String(r.head_sha),
      priority: Number(r.priority ?? 0) as Priority,
      status: r.started_at ? 'running' : 'queued',
      position: positions.get(String(r.pr_key)) ?? null,
      manual: r.manual === 1,
      enqueuedAt: String(r.enqueued_at),
      notBefore: str(r.not_before),
      note: str(r.note),
      startedAt: str(r.round_started) ?? str(r.started_at),
      eligibility: this.eligibilityOf(r),
    }));
  }

  private eligibilityOf(r: Row): Eligibility {
    const code = (str(r.eligibility) as EligibilityCode | null) ?? 'unknown';
    return {
      code,
      eligible: r.eligibility_ok === 1,
      message: str(r.eligibility_note) ?? 'Ainda não avaliada: a avaliação acontece na próxima verificação.',
      checkedAt: str(r.evaluated_at),
    };
  }

  postedFindings(key: string) {
    const map = new Map<string, PostedFinding>();
    for (const r of this.all('select fingerprint, path, title, severity, dismissed from posted where pr_key = ?', key))
      map.set(String(r.fingerprint), { path: String(r.path), title: String(r.title), severity: String(r.severity), dismissed: str(r.dismissed) });
    return map;
  }

  publishedFinding(key: string, fingerprint: string): FindingRow | null {
    const row = this.get(
      `select f.* from findings f join rounds r on r.id = f.round_id where r.pr_key = ? and r.status = 'published' and f.fingerprint = ? order by f.id desc limit 1`,
      key, fingerprint,
    );
    return row ? this.toFinding(row) : null;
  }

  recordReplies(roundId: number, replies: ThreadReply[]) {
    this.transaction(() => {
      const row = this.get('select pr_key, replies from rounds where id = ?', roundId)!;
      const key = String(row.pr_key);
      const confirmed = new Set(json<ThreadReply[]>(row.replies, []).filter((r) => r.outcome === 'sent' || r.outcome === 'unresolved').map((r) => r.threadId));
      this.run('update rounds set replies = ? where id = ?', JSON.stringify(replies), roundId);
      for (const r of replies) {
        if (!r.outcome || r.outcome === 'failed' || confirmed.has(r.threadId)) continue;
        this.outcomes.answered(key, r);
        if (r.verdict === 'fixed') this.run('delete from posted where pr_key = ? and fingerprint = ?', key, r.fingerprint);
        if (r.verdict === 'insisted') this.run('update posted set dismissed = null where pr_key = ? and fingerprint = ?', key, r.fingerprint);
        if (r.verdict === 'accepted')
          this.run(
            `insert into posted(pr_key, fingerprint, path, title, severity, dismissed) values (?, ?, ?, ?, ?, ?)
             on conflict(pr_key, fingerprint) do update set dismissed = excluded.dismissed`,
            key, r.fingerprint, r.path, r.title, r.severity, r.message || r.answer,
          );
      }
    });
  }

  private recordPosted(roundId: number) {
    this.run(
      `insert or ignore into posted(pr_key, fingerprint, path, title, severity)
       select r.pr_key, f.fingerprint, f.path, f.title, f.severity from findings f join rounds r on r.id = f.round_id where r.id = ?`,
      roundId,
    );
    this.outcomes.published(roundId);
  }

  startRound(key: string, headSha: string, trigger: 'auto' | 'manual' = 'auto', login: string | null = null) {
    const at = this.iso();
    const label = trigger === 'manual' ? 'Pedido manual iniciado' : 'Revisão iniciada';
    const waiting = this.get(
      `select id from rounds where id = (select max(id) from rounds where pr_key = ?) and head_sha = ? and status = 'cancelled' and error = ?`,
      key, headSha, WAITING_FOR_AGENT,
    );
    if (waiting) {
      const id = Number(waiting.id);
      this.run(
        `update rounds set status = 'running', error = null, started_at = ?, finished_at = null, duration_ms = null, trigger = ?, reviewer_login = ? where id = ?`,
        at, trigger, login, id,
      );
      this.addStep(id, label);
      return id;
    }
    return Number(
      this.run(
        `insert into rounds(pr_key, head_sha, status, started_at, trigger, reviewer_login, steps) values (?, ?, 'running', ?, ?, ?, ?)`,
        key, headSha, at, trigger, login, JSON.stringify([{ at, label }]),
      ).lastInsertRowid,
    );
  }

  addStep(id: number, label: string) {
    this.run(`update rounds set steps = json_insert(steps, '$[#]', json_object('at', ?, 'label', ?)) where id = ?`, this.iso(), label.slice(0, 300), id);
  }

  setRoundScope(id: number, scope: RoundScope, baseSha: string | null, files: string[], coverage?: Coverage | null) {
    this.run('update rounds set scope = ?, base_sha = ?, scope_files = ?, coverage = ? where id = ?', scope, baseSha, JSON.stringify(files), coverage ? JSON.stringify(coverage) : null, id);
  }

  coverage(id: number) {
    return json<Coverage | null>(this.get('select coverage from rounds where id = ?', id)?.coverage, null);
  }

  cancelRound(id: number, reason: string, attempts: AgentAttempt[] = [], agent = '') {
    const finished = this.iso();
    const started = String(this.get('select started_at from rounds where id = ?', id)?.started_at ?? finished);
    this.addStep(id, reason);
    this.run(
      `update rounds set status = 'cancelled', error = ?, attempts = ?, agent = ?, finished_at = ?, duration_ms = ? where id = ? and status = 'running'`,
      reason.slice(0, 1000), JSON.stringify(attempts), agent, finished, Date.parse(finished) - Date.parse(started), id,
    );
  }

  runningRound(key: string) {
    const row = this.get(`select id from rounds where pr_key = ? and status = 'running' order by id desc limit 1`, key);
    return row ? Number(row.id) : null;
  }

  finishRound(
    id: number,
    data: {
      status: 'simulated' | 'pending' | 'published';
      decision: Decision;
      summary: string;
      body: string;
      payload: string;
      agent: string;
      attempts: AgentAttempt[];
      notes: string[];
      findings: PreparedFinding[];
      githubUrl?: string;
      githubReviewId?: number;
      checks?: CheckRun[];
      focuses?: { slug: string; name: string }[];
      promptIds?: number[];
      replies?: ThreadReply[];
    },
  ) {
    const finished = this.iso();
    const current = this.get('select started_at, pr_key from rounds where id = ?', id);
    const started = String(current?.started_at ?? finished);
    this.db.exec('begin');
    try {
      this.run(
        `update rounds set status = ?, decision = ?, summary = ?, body = ?, payload = ?, agent = ?, attempts = ?, notes = ?, error = null,
           finished_at = ?, duration_ms = ?, published_at = ?, github_url = ?, github_review_id = ?, checks = ?, focuses = ?, prompt_ids = ?, replies = ? where id = ?`,
        data.status, data.decision, data.summary, data.body, data.payload, data.agent, JSON.stringify(data.attempts), JSON.stringify(data.notes),
        finished, Date.parse(finished) - Date.parse(started), data.status === 'published' ? finished : null, data.githubUrl ?? null, data.githubReviewId ?? null,
        JSON.stringify(data.checks ?? []), JSON.stringify(data.focuses ?? []), JSON.stringify(data.promptIds ?? []), JSON.stringify(data.replies ?? []), id,
      );
      if (current) {
        this.run(
          `update rounds set status = 'discarded', delivery = null, notes = json_insert(notes, '$[#]', ?)
           where pr_key = ? and id < ? and status = 'pending' and (delivery is null or json_extract(delivery, '$.phase') = 'checking')`,
          REPLACED_NOTE, String(current.pr_key), id,
        );
        this.run(
          `update rounds set status = 'published', delivery = null, steps = json_insert(steps, '$[#]', json_object('at', ?, 'label', ?))
           where pr_key = ? and id < ? and json_extract(delivery, '$.phase') = 'replies'`,
          this.iso(), 'As ações restantes foram interrompidas porque uma rodada mais recente terminou.', String(current.pr_key), id,
        );
        this.run('update prs set answered_at = null where key = ?', String(current.pr_key));
      }
      this.addFindings(id, data.findings);
      if (data.status === 'published') this.recordPosted(id);
      this.db.exec('commit');
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
  }

  dropFindings(ids: readonly number[]) {
    for (const id of ids) this.run('delete from findings where id = ?', id);
  }

  addFindings(roundId: number, findings: readonly PreparedFinding[]) {
    const insert = this.db.prepare(
      'insert into findings(round_id, fingerprint, path, line, severity, title, body, suggestion, confidence, inline, repeated, focus, missing, edited) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const f of findings)
      insert.run(roundId, f.fingerprint, f.path, f.line, f.severity, f.title, f.body, f.suggestion, f.confidence, f.inline ? 1 : 0, f.repeated ? 1 : 0, f.focus, f.missing, f.edited ? 1 : 0);
  }

  setRoundPrompt(id: number, prompt: { id: number; name: string; hash: string }) {
    this.run('update rounds set prompt_id = ?, prompt_name = ?, prompt_hash = ? where id = ?', prompt.id, prompt.name, prompt.hash, id);
  }

  failRound(id: number, error: string, attempts: AgentAttempt[] = [], agent = '', checks: CheckRun[] = []) {
    const finished = this.iso();
    const started = String(this.get('select started_at from rounds where id = ?', id)?.started_at ?? finished);
    this.run(
      `update rounds set status = 'failed', error = ?, attempts = ?, agent = ?, finished_at = ?, duration_ms = ?, checks = ? where id = ?`,
      error.slice(0, 1000), JSON.stringify(attempts), agent, finished, Date.parse(finished) - Date.parse(started), JSON.stringify(checks), id,
    );
  }

  publication(id: number) {
    const row = this.get('select reviewer_login, delivery, decision_manual from rounds where id = ?', id);
    return { login: str(row?.reviewer_login), delivery: json<Delivery | null>(row?.delivery, null), manualDecision: row?.decision_manual === 1 };
  }

  reserve(id: number, delivery: Delivery) {
    return !!this.run(
      `update rounds set delivery = ? where id = ? and status in ('pending', 'simulated') and delivery is null
       and not exists (select 1 from rounds x where x.pr_key = rounds.pr_key and x.head_sha = rounds.head_sha and x.id != rounds.id and x.delivery is not null)`,
      JSON.stringify(delivery), id,
    ).changes;
  }

  setDelivery(id: number, delivery: Delivery | null) {
    this.run('update rounds set delivery = ? where id = ?', delivery ? JSON.stringify(delivery) : null, id);
  }

  requireApproval(applies: (key: string) => boolean = () => true) {
    const pending = this.all(`select id, pr_key from rounds where delivery is not null and json_extract(delivery, '$.automatic') = 1`);
    this.transaction(() => {
      for (const row of pending) {
        if (!applies(String(row.pr_key))) continue;
        this.run(
          `update rounds set delivery = case when json_extract(delivery, '$.phase') != 'checking' then json_set(delivery, '$.automatic', json('false')) end,
             status = case when json_extract(delivery, '$.phase') = 'replies' then 'pending' else status end where id = ?`,
          Number(row.id),
        );
        this.addStep(Number(row.id), 'A autorização mudou. Confira a rodada antes de concluir os envios.');
      }
    });
  }

  deliveriesDue() {
    return this.all(
      `select id from rounds where delivery is not null
        and (json_extract(delivery, '$.phase') != 'checking' or json_extract(delivery, '$.retryAt') is not null)
        and coalesce(json_extract(delivery, '$.retryAt'), '') <= ? and json_extract(delivery, '$.retries') < ?
        and (json_extract(delivery, '$.phase') = 'posting' or json_extract(delivery, '$.automatic') = 1)
        order by coalesce(json_extract(delivery, '$.retryAt'), ''), id limit 10`, this.iso(), MAX_DELIVERY_RETRIES,
    ).map((r) => Number(r.id));
  }

  superseded(id: number) {
    return !!this.get(
      `select 1 from rounds newer join rounds r on newer.pr_key = r.pr_key
       where r.id = ? and newer.id > r.id and newer.status not in ('cancelled', 'failed', 'discarded')`, id,
    );
  }

  markPublished(id: number, githubUrl: string, body: string, payload: string, reviewId: number | null = null, submittedAt = this.iso()) {
    this.run(
      `update rounds set status = 'published', published_at = ?, github_url = ?, github_review_id = ?, body = ?, payload = ? where id = ?`,
      submittedAt, githubUrl, reviewId, body, payload, id,
    );
    this.addStep(id, 'Publicada no GitHub');
    this.recordPosted(id);
  }

  setRoundStatus(id: number, status: RoundStatus) {
    this.run('update rounds set status = ? where id = ?', status, id);
  }

  applyEdits(id: number, edits: RoundEdits) {
    if (edits.summary !== undefined) this.run('update rounds set summary = ? where id = ?', edits.summary.slice(0, 6000), id);
    if (edits.decision !== undefined) this.run('update rounds set decision = ?, decision_manual = 1 where id = ?', edits.decision, id);
    for (const f of edits.findings ?? []) {
      if (f.remove) {
        this.outcomes.stageRemoval(f.id, id);
        this.run('delete from findings where id = ? and round_id = ?', f.id, id);
        continue;
      }
      const current = this.get('select severity, title, body, suggestion, missing from findings where id = ? and round_id = ?', f.id, id);
      if (!current) continue;
      this.run(
        'update findings set severity = ?, title = ?, body = ?, suggestion = ?, missing = ?, edited = 1 where id = ?',
        f.severity ?? String(current.severity), (f.title ?? String(current.title)).slice(0, 300), (f.body ?? String(current.body)).slice(0, 6000),
        f.suggestion === undefined ? str(current.suggestion) : f.suggestion, f.missing === undefined ? str(current.missing) : f.missing?.trim().slice(0, 400) || null, f.id,
      );
    }
    if (edits.replies?.length) {
      const changes = new Map(edits.replies.map((r) => [r.threadId, r]));
      const replies = json<ThreadReply[]>(this.get('select replies from rounds where id = ?', id)?.replies, []).map((r): ThreadReply => {
        const change = changes.get(r.threadId);
        if (!change) return r;
        const { verdict = r.verdict, message = r.message } = change;
        return { ...r, edited: true, verdict, message: verdict === 'waiting' ? '' : message.trim().slice(0, 3000) };
      });
      this.run('update rounds set replies = ? where id = ?', JSON.stringify(replies), id);
    }
    this.run('update rounds set edited = 1 where id = ?', id);
  }

  suggestDecision(id: number, decision: Decision) {
    this.run('update rounds set decision = ? where id = ? and decision_manual = 0', decision, id);
  }

  setRoundChecks(id: number, checks: CheckRun[]) {
    this.run('update rounds set checks = ? where id = ?', JSON.stringify(checks), id);
  }

  setRoundContent(id: number, body: string, payload: string) {
    this.run('update rounds set body = ?, payload = ? where id = ?', body, payload, id);
  }

  payload(id: number) {
    return str(this.get('select payload from rounds where id = ?', id)?.payload);
  }

  private toRound(row: Row): RoundRow {
    return {
      id: Number(row.id),
      prKey: String(row.pr_key),
      repo: String(row.repo),
      number: Number(row.number),
      title: String(row.title),
      seq: Number(row.seq),
      headSha: String(row.head_sha),
      status: String(row.status) as RoundStatus,
      decision: (str(row.decision) as Decision | null) ?? null,
      agent: String(row.agent ?? ''),
      findings: Number(row.finding_count),
      durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
      startedAt: String(row.started_at),
      publishedAt: str(row.published_at),
      error: str(row.error),
      promptId: row.prompt_id === null || row.prompt_id === undefined ? null : Number(row.prompt_id),
      promptName: str(row.prompt_name),
      trigger: row.trigger === 'manual' ? 'manual' : 'auto',
      scope: toScope(row.scope),
      outdated: (row.status === 'pending' || row.status === 'simulated') && String(row.head_sha) !== String(row.current_sha),
      closed: row.pr_open === 0,
      updating: (row.status !== 'pending' && row.status !== 'simulated') || row.queue_running === null ? null : row.queue_running ? 'running' : 'queued',
      delivery: this.deliveryState(json<Delivery | null>(row.delivery, null)),
    };
  }

  private deliveryState(delivery: Delivery | null): DeliveryState | null {
    if (!delivery) return null;
    const { phase, automatic, retryAt, checkedMissing = false } = delivery;
    return { phase, automatic, retryAt, checkedMissing };
  }

  private roundSelect = `select r.*, p.repo, p.number, p.title, p.author, p.url, p.head_sha as current_sha, p.open as pr_open, p.eligibility_note,
      (select q.started_at is not null from queue q where q.pr_key = r.pr_key) as queue_running,
      (select count(*) from rounds x where x.pr_key = r.pr_key and x.id <= r.id) as seq,
      (select count(*) from findings f where f.round_id = r.id) as finding_count
    from rounds r join prs p on p.key = r.pr_key`;

  round(id: number): RoundDetail | null {
    const row = this.get(this.roundSelect + ' where r.id = ?', id);
    if (!row) return null;
    const newer = this.get(this.roundSelect + ' where r.pr_key = ? and r.id > ? order by r.id desc limit 1', String(row.pr_key), id);
    return {
      ...this.toRound(row),
      newer: newer ? { id: Number(newer.id), seq: Number(newer.seq) } : null,
      pullReason: str(row.eligibility_note),
      author: String(row.author),
      url: String(row.url),
      summary: String(row.summary),
      body: String(row.body),
      githubUrl: str(row.github_url),
      attempts: json(row.attempts, []),
      notes: json(row.notes, []),
      edited: row.edited === 1,
      checks: json(row.checks, []),
      focuses: json(row.focuses, []),
      baseSha: str(row.base_sha),
      scopeFiles: json(row.scope_files, []),
      steps: json<RoundStep[]>(row.steps, []),
      finishedAt: str(row.finished_at),
      replies: json(row.replies, []),
    };
  }

  findings(roundId: number): FindingRow[] {
    return this.all('select * from findings where round_id = ? order by id', roundId).map((f) => this.toFinding(f));
  }

  private toFinding(f: Row): FindingRow {
    return {
      id: Number(f.id),
      fingerprint: String(f.fingerprint),
      path: String(f.path),
      line: f.line === null ? null : Number(f.line),
      severity: String(f.severity) as Severity,
      title: String(f.title),
      body: String(f.body),
      suggestion: str(f.suggestion),
      confidence: Number(f.confidence),
      inline: f.inline === 1,
      repeated: f.repeated === 1,
      edited: f.edited === 1,
      focus: str(f.focus),
      missing: str(f.missing),
    };
  }

  pull(key: string): PullRow | null {
    const row = this.get(`select * from (${PR_VIEW}) where key = ?`, key);
    return row ? this.toPull(row) : null;
  }

  private toPull(row: Row, positions?: Map<string, number>): PullRow {
    const baseline = json<BaselineRecord | null>(row.baseline, null);
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    const key = String(row.key);
    return {
      key,
      repo: String(row.repo),
      number: Number(row.number),
      title: String(row.title),
      author: String(row.author),
      url: String(row.url),
      branch: String(row.head_ref ?? ''),
      baseRef: String(row.base_ref ?? ''),
      headSha: String(row.head_sha),
      draft: row.draft === 1,
      open: row.open === 1,
      merged: row.merged === 1,
      labels: json(row.labels, []),
      additions: num(row.additions),
      deletions: num(row.deletions),
      changedFiles: num(row.changed_files),
      commits: num(row.commits),
      createdAt: str(row.created_at),
      remoteUpdatedAt: str(row.remote_updated_at),
      syncedAt: str(row.synced_at),
      situation: String(row.situation) as PullSituation,
      result: String(row.result) as PullResult,
      decision: (str(row.review_decision) as Decision | null) ?? null,
      rounds: Number(row.rounds),
      reviewRoundId: num(row.review_round_id),
      reviewOutdated: row.review_sha !== null && String(row.review_sha) !== String(row.head_sha),
      updatedAt: String(row.last_at),
      reviewedSha: baseline?.sha ?? null,
      reviewedAt: baseline?.at ?? null,
      reviewedState: baseline?.state ?? null,
      reviewedBy: baseline ? (baseline.kind === 'github' && baseline.roundId === null ? 'github' : 'app') : null,
      newCommits: !!baseline && baseline.sha !== String(row.head_sha),
      ignored: row.ignored === 1,
      disabled: row.disabled === 1,
      priority: Math.max(-1, Math.min(1, Number(row.priority ?? 0))) as Priority,
      sources: json(row.sources, []),
      eligibility: this.eligibilityOf(row),
      queue: row.q_status
        ? {
            status: row.q_status === 'running' ? 'running' : 'queued',
            position: (positions ?? this.queuePositions()).get(key) ?? null,
            manual: row.q_manual === 1,
            enqueuedAt: String(row.q_enqueued_at),
            notBefore: str(row.q_not_before),
            note: str(row.q_note),
          }
        : null,
    };
  }

  listPulls(query: ListQuery): ListResult<PullRow> {
    const recent = 'coalesce(remote_updated_at, updated_at)';
    const order = orderBy(
      query,
      {
        title: 'title collate nocase',
        author: 'author collate nocase',
        repo: 'repo collate nocase',
        situation: SITUATION_RANK,
        size: 'coalesce(additions, 0) + coalesce(deletions, 0)',
        review: `json_extract(baseline, '$.at')`,
        remoteUpdatedAt: recent,
      },
      `${SITUATION_RANK}, priority desc, ${recent} desc, key`,
    );
    const positions = this.queuePositions();
    return this.faceted({
      view: PR_VIEW,
      facetView: PR_FACET_VIEW,
      specs: {
        situation: { column: 'situation' },
        repo: { column: 'repo' },
        author: { column: 'author' },
        result: { column: 'result' },
        label: { column: 'labels', list: true },
        source: { column: 'sources', list: true },
        priority: { column: 'priority', numeric: true },
      },
      always: searchClause(query, ['title', 'repo', 'author', 'head_ref'], 'number'),
      fallback: { situation: { sql: `situation not in (${marks(hiddenSituations)})`, params: [...hiddenSituations] } },
      order,
      query,
      map: (r) => this.toPull(r, positions),
    });
  }

  listRounds(query: ListQuery): ListResult<RoundRow> {
    const always: Clause[] = searchClause(query, ['title', 'repo', 'agent'], 'number');
    const pr = filterValue(query, 'pr');
    if (pr) always.push({ sql: 'pr_key = ?', params: [pr] });
    const prompt = Number(filterValue(query, 'prompt'));
    if (prompt) always.push({ sql: '(prompt_id = ? or exists (select 1 from json_each(prompt_ids) x where x.value = ?))', params: [prompt, prompt] });
    return this.faceted({
      view: this.roundSelect,
      facetView: `select r.pr_key, r.status, r.decision, r.trigger, r.scope, r.agent, r.prompt_id, r.prompt_ids, p.repo, p.title, p.number from rounds r join prs p on p.key = r.pr_key`,
      specs: {
        status: { column: 'status' },
        decision: { column: 'decision' },
        repo: { column: 'repo' },
        trigger: { column: 'trigger' },
        scope: { column: 'scope' },
        agent: { column: 'agent' },
      },
      always,
      order: orderBy(
        query,
        { seq: 'seq', startedAt: 'id', status: 'status', decision: 'decision', agent: 'agent collate nocase', findings: 'finding_count', durationMs: 'duration_ms', title: 'title collate nocase' },
        'id desc',
      ),
      query,
      map: (r) => this.toRound(r),
    });
  }

  listFindings(roundId: number, query: ListQuery): ListResult<FindingRow> {
    const view = `select * from findings where round_id = ${Number(roundId) || 0}`;
    const severityRank = `case severity when 'blocker' then 3 when 'major' then 2 when 'minor' then 1 else 0 end`;
    return this.faceted({
      view,
      facetView: view,
      specs: { severity: { column: 'severity' }, focus: { column: 'focus' } },
      always: searchClause(query, ['title', 'body', 'path']),
      order: orderBy(query, { severity: severityRank, path: 'path', confidence: 'confidence', title: 'title', focus: 'focus' }, `${severityRank} desc, id`),
      query,
      map: (r) => this.toFinding(r),
    });
  }

  seeRepo(name: string) {
    this.run(
      `insert into repos(name, owner, enabled, seen_at) values (?, ?, null, ?) on conflict(name) do update set seen_at = excluded.seen_at`,
      name, name.split('/')[0]!, this.iso(),
    );
  }

  seeRepos(names: string[]) {
    const insert = this.db.prepare(`insert into repos(name, owner, enabled, seen_at) values (?, ?, null, ?) on conflict(name) do nothing`);
    this.db.exec('begin');
    for (const name of names) insert.run(name, name.split('/')[0]!, this.iso());
    this.db.exec('commit');
  }

  repoEnabled(name: string, scope: Settings['repoScope']) {
    const row = this.get('select enabled from repos where name = ?', name);
    if (!row || row.enabled === null) return scope === 'all';
    return row.enabled === 1;
  }

  setReposEnabled(names: string[], enabled: boolean) {
    const update = this.db.prepare('update repos set enabled = ? where name = ?');
    this.db.exec('begin');
    for (const name of names) {
      this.seeRepo(name);
      update.run(enabled ? 1 : 0, name);
    }
    this.db.exec('commit');
  }

  setOwnerEnabled(owner: string, enabled: boolean) {
    this.run('update repos set enabled = ? where owner = ? collate nocase', enabled ? 1 : 0, owner);
  }

  repoOverrides(name: string): RepoOverrides {
    return normalizeOverrides(json(this.get('select overrides from repos where name = ?', name)?.overrides, {}));
  }

  setRepoOverrides(name: string, overrides: RepoOverrides) {
    this.seeRepo(name);
    this.run('update repos set overrides = ? where name = ?', JSON.stringify(normalizeOverrides(overrides)), name);
  }

  listRepos(query: ListQuery, scope: Settings['repoScope']): ListResult<RepoRow> {
    const view = `select r.name, r.owner, r.enabled as explicit_enabled, r.overrides, r.seen_at,
        case when coalesce(r.enabled, ${scope === 'all' ? 1 : 0}) = 1 then 'yes' else 'no' end as enabled,
        case when r.overrides != '{}' then 'yes' else 'no' end as custom,
        coalesce(c.pulls, 0) as pulls, coalesce(c.rounds, 0) as round_count
      from repos r
      left join (
        select lower(p.repo) as name, count(*) as pulls, sum((select count(*) from rounds x where x.pr_key = p.key)) as rounds from prs p group by lower(p.repo)
      ) c on c.name = lower(r.name)`;
    return this.faceted({
      view,
      facetView: view,
      specs: { owner: { column: 'owner' }, enabled: { column: 'enabled' }, custom: { column: 'custom' } },
      always: searchClause(query, ['name']),
      order: orderBy(query, { name: 'name', owner: 'owner', pulls: 'pulls', rounds: 'round_count', enabled: 'enabled', seenAt: 'seen_at' }, 'pulls desc, name'),
      query,
      map: (r) => ({
        name: String(r.name),
        owner: String(r.owner),
        enabled: r.enabled === 'yes',
        explicit: r.explicit_enabled !== null,
        overrides: normalizeOverrides(json(r.overrides, {})),
        pulls: Number(r.pulls),
        rounds: Number(r.round_count),
        seenAt: String(r.seen_at),
      }),
    });
  }

  suggestions(scope: Settings['repoScope']): Suggestions {
    const list = (sql: string) => this.all(sql).map((r) => ({ value: String(r.value), count: Number(r.n), ...(r.enabled === undefined ? {} : { enabled: r.enabled === 1 }) }));
    const repos = `select r.name as value, r.owner, coalesce(c.n, 0) as n, coalesce(r.enabled, ${scope === 'all' ? 1 : 0}) as enabled
      from repos r left join (select lower(repo) as name, count(*) as n from prs where open = 1 group by lower(repo)) c on c.name = lower(r.name)`;
    return {
      orgs: list(`select owner as value, sum(n) as n from (${repos}) group by owner collate nocase order by n desc, owner collate nocase`),
      repos: list(`select value, n, enabled from (${repos}) order by n desc, value collate nocase`),
      labels: list(`select j.value as value, count(*) as n from prs p, json_each(p.labels) j group by j.value order by n desc, j.value collate nocase limit ${MAX_FACET_VALUES}`),
      authors: list(`select author as value, count(*) as n from prs where author != '' group by author collate nocase order by n desc, author collate nocase limit ${MAX_FACET_VALUES}`),
      checks: list(
        `select json_extract(j.value, '$.name') as value, count(distinct r.pr_key) as n from rounds r, json_each(r.checks) j group by 1 order by n desc, 1 collate nocase limit ${MAX_FACET_VALUES}`,
      ),
    };
  }

  owners() {
    return this.all('select distinct owner from repos order by owner collate nocase').map((r) => String(r.owner));
  }

  pullRepos() {
    return this.all('select distinct repo from prs order by repo collate nocase').map((r) => String(r.repo));
  }

  agentCooldowns() {
    const map = new Map<string, { until: string | null; error: string | null }>();
    for (const r of this.all('select * from agent_status')) map.set(String(r.agent), { until: str(r.cooldown_until), error: str(r.last_error) });
    return map;
  }

  setAgentStatus(key: string, cooldownUntil: Date | null, error: string | null) {
    this.run(
      `insert into agent_status(agent, cooldown_until, last_error) values (?, ?, ?)
       on conflict(agent) do update set cooldown_until = excluded.cooldown_until, last_error = excluded.last_error`,
      key, cooldownUntil?.toISOString() ?? null, error,
    );
  }

  clearAgentStatus(...keys: string[]) {
    this.run(`delete from agent_status where agent in (${marks(keys)})`, ...keys);
  }

  agentPreferences() {
    return new Map(
      this.all(`select json_extract(overrides, '$.agent') as agent, count(*) as n from repos where json_extract(overrides, '$.agent') is not null group by 1`).map((r) => [String(r.agent), Number(r.n)]),
    );
  }

  forgetAgent(id: string) {
    this.clearAgentStatus(id);
    return Number(this.run(`update repos set overrides = json_remove(overrides, '$.agent', '$.model') where json_extract(overrides, '$.agent') = ?`, id).changes);
  }

  overview(): Overview {
    const start = new Date(this.now());
    start.setHours(0, 0, 0, 0);
    const today = this.get(
      `select count(*) as reviewed,
         sum(case when decision = 'APPROVE' and status in ('published','pending','simulated') then 1 else 0 end) as approved,
         sum(case when decision = 'REQUEST_CHANGES' and status in ('published','pending','simulated') then 1 else 0 end) as changes,
         sum(case when status = 'failed' then 1 else 0 end) as failed
       from rounds where started_at >= ?`,
      start.toISOString(),
    )!;
    return {
      today: { reviewed: Number(today.reviewed ?? 0), approved: Number(today.approved ?? 0), changes: Number(today.changes ?? 0), failed: Number(today.failed ?? 0) },
      pending: Number(this.get(`select count(*) as n from rounds where status = 'pending'`)!.n),
      failing: Number(
        this.get(
          `select count(*) as n from prs where open = 1 and ignored = 0 and eligibility = 'failed'
             and key not in (select pr_key from queue) and key not in (select pr_key from rounds where status = 'pending')`,
        )!.n,
      ),
      pulls: Number(this.get('select count(*) as n from prs where open = 1 and ignored = 0')!.n),
      queued: Number(this.get('select count(*) as n from queue')!.n),
      lastHour: this.roundsSince(new Date(this.now().getTime() - 3_600_000)),
    };
  }

  log(level: 'info' | 'warn' | 'error', message: string) {
    this.run('insert into log(at, level, message) values (?, ?, ?)', this.iso(), level, message.slice(0, 2000));
    this.run('delete from log where id <= (select max(id) - 5000 from log)');
  }

  listLogs(query: ListQuery): ListResult<LogRow> {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    const levels = filterValues(query, 'level');
    if (levels.length) where.push(`level in (${marks(levels)})`) && params.push(...levels);
    if (query.search?.trim()) where.push('message like ?') && params.push('%' + query.search.trim() + '%');
    const order = orderBy(query, { at: 'id', level: 'level' }, 'id desc');
    return this.paged('select * from log', where, params, order, query, (r) => ({ id: Number(r.id), at: String(r.at), level: String(r.level), message: String(r.message) }));
  }
}
