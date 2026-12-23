import { existsSync, statSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Snapshot } from './diff.ts';
import type { SearchHit } from './discovery.ts';
import { isFormalReview, type RoundFact } from './eligibility.ts';
import { addBuiltinFocusSql, builtinFocusSql } from './focuses.ts';
import { LANGUAGE_FOCUS } from './languages.ts';
import type { PostedFinding } from './replies.ts';
import { LEGACY_SETTING_KEYS, normalizeOverrides, normalizeSettings, slugify } from './settings.ts';
import { hiddenSituations, pullSituations, storageGroups } from './types.ts';
import type {
  AgentAttempt,
  CheckRun,
  FocusRow,
  DataStats,
  Decision,
  DiscoverySource,
  Eligibility,
  EligibilityCode,
  Facets,
  FindingRow,
  GithubReview,
  GithubReviewRow,
  HistoryRow,
  ListQuery,
  ListResult,
  LogRow,
  Overview,
  PreparedFinding,
  Priority,
  PromptKind,
  PromptRow,
  PromptVersionRow,
  PullRequest,
  PullResult,
  PullRow,
  PullSituation,
  QueueRow,
  RepoOverrides,
  RepoRow,
  RoundDetail,
  RoundEdits,
  RoundRow,
  RoundStatus,
  RoundStep,
  Settings,
  Severity,
  StorageGroup,
  Suggestions,
  ThreadReply,
} from './types.ts';

const BASE_SCHEMA = `
create table if not exists prs (
  key text primary key, repo text not null, number integer not null, title text not null, author text not null,
  url text not null, head_sha text not null, open integer not null default 1, ignored integer not null default 0, updated_at text not null
);
create table if not exists reviews (
  id integer primary key autoincrement, pr_key text not null references prs(key), head_sha text not null, status text not null,
  decision text, summary text not null default '', body text not null default '', payload text, agent text not null default '',
  error text, created_at text not null, published_at text, github_url text
);
create table if not exists findings (
  id integer primary key autoincrement, review_id integer not null references reviews(id) on delete cascade, fingerprint text not null,
  path text not null, line integer, severity text not null, title text not null, body text not null, suggestion text,
  confidence real not null, inline integer not null, repeated integer not null
);
create table if not exists settings (key text primary key, value text not null);
create table if not exists log (id integer primary key autoincrement, at text not null, level text not null, message text not null);
`;

const MIGRATIONS: string[] = [
  `
  alter table reviews rename to rounds;
  alter table rounds rename column created_at to started_at;
  alter table rounds add column finished_at text;
  alter table rounds add column duration_ms integer;
  alter table rounds add column attempts text not null default '[]';
  alter table rounds add column notes text not null default '[]';
  alter table rounds add column edited integer not null default 0;
  alter table findings rename column review_id to round_id;
  drop index if exists reviews_pr;
  create index if not exists rounds_pr on rounds(pr_key, id);
  create index if not exists rounds_status on rounds(status);
  create index if not exists findings_round on findings(round_id);
  create table if not exists repos (
    name text primary key collate nocase, owner text not null, enabled integer, overrides text not null default '{}', seen_at text not null
  );
  create table if not exists posted (
    pr_key text not null, fingerprint text not null, path text not null, title text not null, severity text not null,
    primary key (pr_key, fingerprint)
  );
  create table if not exists agent_status (
    agent text primary key, cooldown_until text, last_error text
  );
  insert or ignore into posted(pr_key, fingerprint, path, title, severity)
    select r.pr_key, f.fingerprint, f.path, f.title, f.severity from findings f join rounds r on r.id = f.round_id where r.status = 'published';
  insert or ignore into repos(name, owner, enabled, seen_at) select distinct repo, substr(repo, 1, instr(repo, '/') - 1), null, max(updated_at) from prs group by repo;
  `,
  `
  alter table prs add column labels text not null default '[]';
  `,
  `
  create table if not exists prompts (
    id integer primary key autoincrement, builtin text unique, name text not null unique collate nocase, kind text not null,
    description text not null default '', body text, created_at text not null, updated_at text not null
  );
  create table if not exists prompt_versions (
    id integer primary key autoincrement, prompt_id integer not null references prompts(id) on delete cascade, body text not null, saved_at text not null
  );
  create index if not exists prompt_versions_prompt on prompt_versions(prompt_id, id);
  insert or ignore into prompts(id, builtin, name, kind, description, body, created_at, updated_at) values
    (1, 'review', 'Revisão padrão', 'review', 'Diretrizes originais do aplicativo para revisar PRs.', null, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (2, 'confirm', 'Segunda opinião padrão', 'confirm', 'Diretrizes originais para confirmar apontamentos bloqueantes.', null, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
  alter table rounds add column prompt_id integer;
  alter table rounds add column prompt_name text;
  alter table rounds add column prompt_hash text;
  create index if not exists rounds_prompt on rounds(prompt_id);
  `,
  `
  create table if not exists focuses (
    id integer primary key autoincrement, slug text not null unique, name text not null, description text not null default '',
    builtin integer not null default 0, enabled integer not null default 1, position integer not null, created_at text not null, updated_at text not null
  );
  alter table prompts add column focus_id integer references focuses(id) on delete cascade;
  alter table prompts add column enabled integer not null default 1;
  create index if not exists prompts_focus on prompts(focus_id);
  alter table findings add column focus text;
  alter table rounds add column checks text not null default '[]';
  alter table rounds add column focuses text not null default '[]';
  alter table rounds add column prompt_ids text not null default '[]';
  update rounds set prompt_ids = json_array(prompt_id) where prompt_id is not null;
  ` + builtinFocusSql(),
  `
  alter table prs add column disabled integer not null default 0;
  alter table prs add column priority integer not null default 0;
  alter table prs add column head_ref text not null default '';
  alter table prs add column base_ref text not null default '';
  alter table prs add column base_sha text not null default '';
  alter table prs add column draft integer not null default 0;
  alter table prs add column merged integer not null default 0;
  alter table prs add column additions integer;
  alter table prs add column deletions integer;
  alter table prs add column changed_files integer;
  alter table prs add column commits integer;
  alter table prs add column created_at text;
  alter table prs add column remote_updated_at text;
  alter table prs add column seen_updated_at text;
  alter table prs add column synced_at text;
  alter table prs add column sources text not null default '[]';
  alter table prs add column matched_at text;
  alter table prs add column eligibility text;
  alter table prs add column eligibility_ok integer not null default 0;
  alter table prs add column eligibility_note text;
  alter table prs add column evaluated_at text;
  alter table prs add column skip_sha text;
  alter table prs add column settled_sha text;
  alter table prs add column baseline text;
  alter table rounds add column trigger text not null default 'auto';
  alter table rounds add column scope text not null default 'full';
  alter table rounds add column base_sha text;
  alter table rounds add column scope_files text not null default '[]';
  alter table rounds add column steps text not null default '[]';
  alter table rounds add column github_review_id integer;
  create table if not exists queue (
    pr_key text primary key references prs(key) on delete cascade, head_sha text not null, manual integer not null default 0,
    enqueued_at text not null, not_before text, note text, started_at text, checks_since text, full integer not null default 0
  );
  create table if not exists github_reviews (
    id integer primary key, pr_key text not null references prs(key) on delete cascade, state text not null, commit_id text,
    submitted_at text, has_body integer not null default 0
  );
  create index if not exists github_reviews_pr on github_reviews(pr_key, submitted_at);
  create table if not exists snapshots (
    pr_key text not null references prs(key) on delete cascade, sha text not null, files text not null, created_at text not null,
    primary key (pr_key, sha)
  );
  update prs set sources = '["direct"]' where open = 1 and ignored = 0;
  delete from settings where key = 'triggers' and exists (select 1 from settings where key = 'discovery');
  `,
  `
  update rounds set agent = case agent when 'claude' then 'Claude Code' when 'codex' then 'Codex' else 'Ollama' end where agent in ('claude', 'codex', 'ollama');
  update rounds set attempts = replace(replace(replace(attempts, '"agent":"claude"', '"agent":"Claude Code"'), '"agent":"codex"', '"agent":"Codex"'), '"agent":"ollama"', '"agent":"Ollama"')
    where attempts != '[]';
  create index if not exists rounds_github_review on rounds(github_review_id);
  update prompts set description = (select f.description from focuses f where f.id = prompts.focus_id)
    where builtin like 'focus:%' and description like 'Verificações padrão do foco %' and focus_id in (select id from focuses);
  `,
  addBuiltinFocusSql(LANGUAGE_FOCUS),
  `
  alter table findings add column missing text;
  alter table rounds add column replies text not null default '[]';
  alter table posted add column dismissed text;
  `,
];

const RESEED_SQL = `
  insert or ignore into prompts(id, builtin, name, kind, description, body, created_at, updated_at) values
    (1, 'review', 'Revisão padrão', 'review', 'Diretrizes originais do aplicativo para revisar PRs.', null, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (2, 'confirm', 'Segunda opinião padrão', 'confirm', 'Diretrizes originais para confirmar apontamentos bloqueantes.', null, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
` + builtinFocusSql();

export const PRESERVED_ON_RESET: (keyof Settings)[] = ['paused', 'githubDisconnected', 'autostart'];

const MAX_PROMPT_VERSIONS = 50;
const MAX_SNAPSHOTS_PER_PULL = 10;

export type PromptRecord = {
  id: number;
  builtin: string | null;
  name: string;
  kind: PromptKind;
  description: string;
  body: string | null;
  focusId: number | null;
  enabled: boolean;
  updatedAt: string;
};

export type FocusRecord = { id: number; slug: string; name: string; description: string; builtin: boolean; enabled: boolean; position: number };

const REVIEWED = `('pending','simulated','published','discarded')`;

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
  eligibility: EligibilityCode | null;
};

export type BaselineRecord = { kind: 'github' | 'app'; sha: string; at: string; state: string | null; roundId: number | null };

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
};

type Row = Record<string, unknown>;

export function prKey(repo: string, number: number) {
  return `${repo}#${number}`;
}

const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const json = <T>(v: unknown, fallback: T): T => {
  try {
    return v ? (JSON.parse(String(v)) as T) : fallback;
  } catch {
    return fallback;
  }
};

type Sortable = Record<string, string>;

function page(query: ListQuery) {
  const size = Math.min(100, Math.max(1, Math.round(query.pageSize || 25)));
  const number = Math.max(1, Math.round(query.page || 1));
  return { limit: size, offset: (number - 1) * size };
}

function orderBy(query: ListQuery, columns: Sortable, fallback: string) {
  const column = query.sort && Object.hasOwn(columns, query.sort) ? columns[query.sort] : undefined;
  if (!column) return fallback;
  return `${column} ${query.dir === 'asc' ? 'asc' : 'desc'}, ${fallback}`;
}

type Clause = { sql: string; params: SQLInputValue[] };

type FacetSpec = { column: string; list?: boolean; numeric?: boolean };

const MAX_FACET_VALUES = 500;

export function filterValues(query: ListQuery, key: string): string[] {
  return [query.filters?.[key] ?? []].flat().map(String).filter(Boolean);
}

const filterValue = (query: ListQuery, key: string) => filterValues(query, key)[0];

const marks = (list: readonly unknown[]) => list.map(() => '?').join(', ');

function filterClause(spec: FacetSpec, values: string[]): Clause {
  if (spec.list) return { sql: `exists (select 1 from json_each(${spec.column}) x where x.value in (${marks(values)}))`, params: values };
  return { sql: `${spec.column} in (${marks(values)})`, params: spec.numeric ? values.map(Number) : values };
}

function searchClause(query: ListQuery, columns: string[], number?: string): Clause[] {
  const text = query.search?.trim();
  if (!text) return [];
  const like = '%' + text + '%';
  const parts = columns.map((c) => `${c} like ?`);
  const params: SQLInputValue[] = columns.map(() => like);
  if (number) {
    parts.push(`cast(${number} as text) = ?`);
    params.push(text.replace(/^#/, ''));
  }
  return [{ sql: `(${parts.join(' or ')})`, params }];
}

const whereOf = (clauses: Clause[]): Clause => ({
  sql: clauses.length ? ' where ' + clauses.map((c) => c.sql).join(' and ') : '',
  params: clauses.flatMap((c) => c.params),
});

export function copyLegacyDatabase(legacyFile: string, file: string) {
  if (existsSync(file) || !existsSync(legacyFile)) return false;
  const legacy = new DatabaseSync(legacyFile, { readOnly: true });
  try {
    legacy.exec(`vacuum into '${file.replaceAll("'", "''")}'`);
  } finally {
    legacy.close();
  }
  return true;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(
    readonly file: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = new DatabaseSync(file);
    this.db.exec('pragma journal_mode = wal; pragma foreign_keys = on;');
    this.migrate();
    this.db.prepare(`update rounds set status = 'cancelled', error = 'Interrompida ao fechar o aplicativo.', finished_at = ? where status = 'running'`).run(this.iso());
    this.db.exec('update queue set started_at = null where started_at is not null');
  }

  transaction<T>(work: () => T): T {
    this.db.exec('begin');
    try {
      const result = work();
      this.db.exec('commit');
      return result;
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
  }

  private iso() {
    return this.now().toISOString();
  }

  private migrate() {
    const version = Number((this.db.prepare('pragma user_version').get() as Row).user_version);
    if (version === 0) this.db.exec(BASE_SCHEMA);
    for (let v = Math.max(version, 0); v < MIGRATIONS.length; v++) {
      this.db.exec('begin');
      try {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`pragma user_version = ${v + 1}`);
        this.db.exec('commit');
      } catch (error) {
        this.db.exec('rollback');
        throw error;
      }
    }
  }

  close() {
    this.db.close();
  }

  private all(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).all(...params) as Row[];
  }

  private get(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).get(...params) as Row | undefined;
  }

  private run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params);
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

  setSources(found: Map<string, DiscoverySource[]>) {
    const lost: string[] = [];
    const update = this.db.prepare('update prs set sources = ?, matched_at = ? where key = ?');
    this.transaction(() => {
      for (const row of this.all(`select key from prs where sources != '[]'`)) {
        const key = String(row.key);
        if (!found.has(key)) {
          lost.push(key);
          update.run('[]', null, key);
        }
      }
      for (const [key, sources] of found) update.run(JSON.stringify(sources), this.iso(), key);
    });
    return lost;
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
      eligibility: (str(row.eligibility) as EligibilityCode | null) ?? null,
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
      `select r.id, r.head_sha, r.status, r.decision, r.started_at, r.finished_at, r.published_at, r.github_review_id,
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
    }));
  }

  replaceGithubReviews(key: string, reviews: GithubReview[]) {
    const insert = this.db.prepare('insert or replace into github_reviews(id, pr_key, state, commit_id, submitted_at, has_body) values (?, ?, ?, ?, ?, ?)');
    this.transaction(() => {
      this.run('delete from github_reviews where pr_key = ?', key);
      for (const r of reviews) insert.run(r.id, key, r.state, r.commitId, r.submittedAt, r.hasBody ? 1 : 0);
    });
  }

  githubReviews(key: string): GithubReview[] {
    return this.all('select * from github_reviews where pr_key = ? order by submitted_at, id', key).map((r) => ({
      id: Number(r.id),
      state: String(r.state),
      commitId: str(r.commit_id),
      submittedAt: str(r.submitted_at),
      hasBody: r.has_body === 1,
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

  enqueue(key: string, headSha: string, options: { manual?: boolean; full?: boolean; notBefore?: string | null; note?: string | null } = {}) {
    this.run(
      `insert into queue(pr_key, head_sha, manual, full, enqueued_at, not_before, note) values (?, ?, ?, ?, ?, ?, ?)
       on conflict(pr_key) do update set
         checks_since = case when queue.started_at is null and queue.head_sha != excluded.head_sha then null else queue.checks_since end,
         note = case when queue.started_at is not null then queue.note when queue.head_sha = excluded.head_sha then coalesce(excluded.note, queue.note) else excluded.note end,
         head_sha = case when queue.started_at is null then excluded.head_sha else queue.head_sha end,
         manual = max(queue.manual, excluded.manual),
         full = max(queue.full, excluded.full),
         not_before = case when queue.started_at is null then excluded.not_before else queue.not_before end`,
      key, headSha, options.manual ? 1 : 0, options.full ? 1 : 0, this.iso(), options.notBefore ?? null, options.note ?? null,
    );
  }

  addGithubReview(key: string, review: GithubReview) {
    this.run(
      'insert or replace into github_reviews(id, pr_key, state, commit_id, submitted_at, has_body) values (?, ?, ?, ?, ?, ?)',
      review.id, key, review.state, review.commitId, review.submittedAt, review.hasBody ? 1 : 0,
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
    const key = String(this.get('select pr_key from rounds where id = ?', roundId)!.pr_key);
    this.transaction(() => {
      this.run('update rounds set replies = ? where id = ?', JSON.stringify(replies), roundId);
      for (const r of replies) {
        if (!r.outcome || r.outcome === 'failed') continue;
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
  }

  startRound(key: string, headSha: string, trigger: 'auto' | 'manual' = 'auto') {
    const at = this.iso();
    return Number(
      this.run(
        `insert into rounds(pr_key, head_sha, status, started_at, trigger, steps) values (?, ?, 'running', ?, ?, ?)`,
        key, headSha, at, trigger, JSON.stringify([{ at, label: trigger === 'manual' ? 'Pedido manual iniciado' : 'Revisão iniciada' }]),
      ).lastInsertRowid,
    );
  }

  addStep(id: number, label: string) {
    this.run(`update rounds set steps = json_insert(steps, '$[#]', json_object('at', ?, 'label', ?)) where id = ?`, this.iso(), label.slice(0, 300), id);
  }

  setRoundScope(id: number, scope: 'full' | 'incremental', baseSha: string | null, files: string[]) {
    this.run('update rounds set scope = ?, base_sha = ?, scope_files = ? where id = ?', scope, baseSha, JSON.stringify(files.slice(0, 500)), id);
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
      if (current)
        this.run(
          `update rounds set status = 'discarded', notes = json_insert(notes, '$[#]', ?) where pr_key = ? and id < ? and status = 'pending'`,
          'Descartada automaticamente: uma rodada mais nova desta PR terminou.', String(current.pr_key), id,
        );
      this.addFindings(id, data.findings);
      if (data.status === 'published') this.recordPosted(id);
      this.db.exec('commit');
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
  }

  addFindings(roundId: number, findings: readonly PreparedFinding[]) {
    const insert = this.db.prepare(
      'insert into findings(round_id, fingerprint, path, line, severity, title, body, suggestion, confidence, inline, repeated, focus, missing) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const f of findings)
      insert.run(roundId, f.fingerprint, f.path, f.line, f.severity, f.title, f.body, f.suggestion, f.confidence, f.inline ? 1 : 0, f.repeated ? 1 : 0, f.focus, f.missing);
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

  markPublished(id: number, githubUrl: string, body: string, payload: string, reviewId: number | null = null) {
    this.run(
      `update rounds set status = 'published', published_at = ?, github_url = ?, github_review_id = ?, body = ?, payload = ? where id = ?`,
      this.iso(), githubUrl, reviewId, body, payload, id,
    );
    this.addStep(id, 'Publicada no GitHub');
    this.recordPosted(id);
  }

  setRoundStatus(id: number, status: RoundStatus) {
    this.run('update rounds set status = ? where id = ?', status, id);
  }

  applyEdits(id: number, edits: RoundEdits) {
    this.db.exec('begin');
    try {
      if (edits.summary !== undefined) this.run('update rounds set summary = ? where id = ?', edits.summary.slice(0, 6000), id);
      if (edits.decision !== undefined) this.run('update rounds set decision = ? where id = ?', edits.decision, id);
      for (const f of edits.findings ?? []) {
        if (f.remove) {
          this.run('delete from findings where id = ? and round_id = ?', f.id, id);
          continue;
        }
        const current = this.get('select severity, title, body, suggestion, missing from findings where id = ? and round_id = ?', f.id, id);
        if (!current) continue;
        this.run(
          'update findings set severity = ?, title = ?, body = ?, suggestion = ?, missing = ? where id = ?',
          f.severity ?? String(current.severity), (f.title ?? String(current.title)).slice(0, 300), (f.body ?? String(current.body)).slice(0, 6000),
          f.suggestion === undefined ? str(current.suggestion) : f.suggestion, f.missing === undefined ? str(current.missing) : f.missing?.trim().slice(0, 400) || null, f.id,
        );
      }
      if (edits.replies?.length) {
        const changes = new Map(edits.replies.map((r) => [r.threadId, r]));
        const replies = json<ThreadReply[]>(this.get('select replies from rounds where id = ?', id)?.replies, []).map((r): ThreadReply => {
          const { verdict = r.verdict, message = r.message } = changes.get(r.threadId) ?? {};
          return { ...r, verdict, message: verdict === 'waiting' ? '' : message.trim().slice(0, 3000) };
        });
        this.run('update rounds set replies = ? where id = ?', JSON.stringify(replies), id);
      }
      this.run('update rounds set edited = 1 where id = ?', id);
      this.db.exec('commit');
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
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
      scope: row.scope === 'incremental' ? 'incremental' : 'full',
      outdated: (row.status === 'pending' || row.status === 'simulated') && String(row.head_sha) !== String(row.current_sha),
      closed: row.pr_open === 0,
    };
  }

  private roundSelect = `select r.*, p.repo, p.number, p.title, p.author, p.url, p.head_sha as current_sha, p.open as pr_open, p.eligibility_note,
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

  private paged<T>(base: string, where: string[], params: SQLInputValue[], order: string, query: ListQuery, map: (row: Row) => T): ListResult<T> {
    const clause = where.length ? ' where ' + where.join(' and ') : '';
    const total = Number(this.get(`select count(*) as n from (${base})${clause}`, ...params)!.n);
    const { limit, offset } = page(query);
    const rows = this.all(`select * from (${base})${clause} order by ${order} limit ? offset ?`, ...params, limit, offset);
    return { rows: rows.map(map), total };
  }

  private faceted<T>(input: {
    view: string;
    facetView: string;
    specs: Record<string, FacetSpec>;
    always: Clause[];
    fallback?: Record<string, Clause>;
    order: string;
    query: ListQuery;
    map: (row: Row) => T;
  }): ListResult<T> {
    const active = new Map<string, Clause>();
    for (const [key, spec] of Object.entries(input.specs)) {
      const values = filterValues(input.query, key);
      const clause = values.length ? filterClause(spec, values) : input.fallback?.[key];
      if (clause) active.set(key, clause);
    }
    const without = (skipped?: string) => whereOf([...input.always, ...[...active].filter(([key]) => key !== skipped).map(([, clause]) => clause)]);
    const all = without();
    const parts: Clause[] = [{ sql: `select '' as facet, null as value, count(*) as n from v${all.sql}`, params: all.params }];
    for (const [key, spec] of Object.entries(input.specs)) {
      const where = without(key);
      parts.push({
        sql: spec.list
          ? `select '${key}', j.value, count(*) from v, json_each(v.${spec.column}) j${where.sql} group by j.value`
          : `select '${key}', ${spec.column}, count(*) from v${where.sql} group by ${spec.column}`,
        params: where.params,
      });
    }
    const counted = this.all(`with v as materialized (${input.facetView}) ${parts.map((p) => p.sql).join(' union all ')}`, ...parts.flatMap((p) => p.params));
    const facets: Facets = Object.fromEntries(Object.keys(input.specs).map((key) => [key, []]));
    let total = 0;
    for (const row of counted) {
      if (row.facet === '') total = Number(row.n);
      else if (row.value !== null && row.value !== '') facets[String(row.facet)]!.push({ value: String(row.value), count: Number(row.n) });
    }
    for (const key of Object.keys(facets)) facets[key] = facets[key]!.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)).slice(0, MAX_FACET_VALUES);
    const { limit, offset } = page(input.query);
    const rows = this.all(`select * from (${input.view})${all.sql} order by ${input.order} limit ? offset ?`, ...all.params, limit, offset);
    return { rows: rows.map(input.map), total, facets };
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

  private groupBytes(): Record<StorageGroup, number> | null {
    const groups: Record<StorageGroup, string[]> = {
      history: ['rounds', 'findings', 'posted'],
      pulls: ['prs', 'github_reviews', 'repos', 'queue'],
      snapshots: ['snapshots'],
      log: ['log'],
      prompts: ['prompts', 'prompt_versions', 'focuses'],
      settings: ['settings', 'agent_status'],
    };
    try {
      const sizes = new Map(
        this.all(`select m.tbl_name as name, sum(s.pgsize) as bytes from dbstat s join sqlite_master m on m.name = s.name where s.aggregate = true group by m.tbl_name`).map((r) => [String(r.name), Number(r.bytes)]),
      );
      return Object.fromEntries(storageGroups.map((g) => [g, groups[g].reduce((sum, table) => sum + (sizes.get(table) ?? 0), 0)])) as Record<StorageGroup, number>;
    } catch {
      return null;
    }
  }

  stats(): DataStats {
    const pageCount = Number(this.get('pragma page_count')!.page_count);
    const pageSize = Number(this.get('pragma page_size')!.page_size);
    const count = (table: string, where = '') => Number(this.get(`select count(*) as n from ${table}${where ? ' where ' + where : ''}`)!.n);
    let walBytes = 0;
    try {
      walBytes = statSync(this.file + '-wal').size;
    } catch {
      walBytes = 0;
    }
    return {
      bytes: pageCount * pageSize,
      walBytes,
      freeBytes: Number(this.get('pragma freelist_count')!.freelist_count) * pageSize,
      groupBytes: this.groupBytes(),
      pulls: count('prs'),
      rounds: count('rounds'),
      findings: count('findings'),
      logs: count('log'),
      repos: count('repos'),
      prompts: count('prompts'),
      customPrompts: count('prompts', 'builtin is null or body is not null'),
      promptVersions: count('prompt_versions'),
      focuses: count('focuses', 'builtin = 0'),
      queue: count('queue'),
      githubReviews: count('github_reviews'),
      snapshots: count('snapshots'),
      posted: count('posted'),
      agentStatus: count('agent_status'),
      settings: count('settings'),
      preferences: count('prs', 'ignored = 1 or disabled = 1 or priority != 0'),
    };
  }

  private settleAnalyzedHeads() {
    this.run(
      `update prs set settled_sha = head_sha where exists (select 1 from rounds r where r.pr_key = prs.key and r.head_sha = prs.head_sha and r.status in ${REVIEWED})`,
    );
  }

  private dropOrphanPulls(closedOnly: boolean) {
    return Number(
      this.run(
        `delete from prs where ignored = 0 and disabled = 0 and priority = 0 and settled_sha is null ${closedOnly ? 'and open = 0' : ''}
           and not exists (select 1 from rounds r where r.pr_key = prs.key)
           and not exists (select 1 from queue q where q.pr_key = prs.key and q.started_at is not null)`,
      ).changes,
    );
  }

  clearCache() {
    const removed = this.transaction(() => {
      const agents = Number(this.run('delete from agent_status').changes);
      const snapshots = Number(this.run('delete from snapshots').changes);
      this.run('update prs set seen_updated_at = null, synced_at = null');
      return agents + snapshots;
    });
    this.vacuum();
    return removed;
  }

  private cutoff(days: number) {
    return new Date(this.now().getTime() - days * 86_400_000).toISOString();
  }

  countRoundsOlderThan(days: number) {
    return Number(this.get(`select count(*) as n from rounds where started_at < ? and status != 'running'`, this.cutoff(days))!.n);
  }

  clearRoundsOlderThan(days: number) {
    const cutoff = this.cutoff(days);
    const removed = this.transaction(() => {
      this.run(
        `update prs set settled_sha = head_sha where exists (select 1 from rounds r where r.pr_key = prs.key and r.head_sha = prs.head_sha and r.status in ${REVIEWED} and r.started_at < ?)`,
        cutoff,
      );
      const n = Number(this.run(`delete from rounds where started_at < ? and status != 'running'`, cutoff).changes);
      this.dropOrphanPulls(true);
      return n;
    });
    this.vacuum();
    return removed;
  }

  clearHistory(forgetPosted: boolean) {
    const removed = this.transaction(() => {
      this.settleAnalyzedHeads();
      const n = Number(this.run(`delete from rounds where status != 'running'`).changes);
      this.run('delete from queue where started_at is null');
      if (forgetPosted) this.run('delete from posted');
      return n;
    });
    this.vacuum();
    return removed;
  }

  clearLogs() {
    const removed = Number(this.run('delete from log').changes);
    this.vacuum();
    return removed;
  }

  clearQueue() {
    return this.transaction(() => {
      this.run(`update prs set skip_sha = head_sha where key in (select pr_key from queue where started_at is null and manual = 0)`);
      return Number(this.run('delete from queue where started_at is null').changes);
    });
  }

  clearSynced() {
    const removed = this.transaction(() => {
      this.run('delete from github_reviews');
      this.run('delete from snapshots');
      const pulls = this.dropOrphanPulls(false);
      this.run(`update prs set seen_updated_at = null, synced_at = null, sources = '[]', matched_at = null`);
      const repos = Number(
        this.run(`delete from repos where enabled is null and overrides = '{}' and not exists (select 1 from prs p where p.repo = repos.name collate nocase)`).changes,
      );
      return pulls + repos;
    });
    this.vacuum();
    return removed;
  }

  factoryReset(preserved: Partial<Settings>) {
    const insert = this.db.prepare('insert into settings(key, value) values (?, ?)');
    const removed = this.transaction(() => {
      const before = Number(this.get('select count(*) as n from rounds')!.n) + Number(this.get('select count(*) as n from prs')!.n);
      for (const table of ['findings', 'rounds', 'queue', 'github_reviews', 'snapshots', 'prs', 'posted', 'repos', 'agent_status', 'log', 'prompt_versions', 'prompts', 'focuses', 'settings'])
        this.run(`delete from ${table}`);
      this.run('delete from sqlite_sequence');
      this.db.exec(RESEED_SQL);
      for (const [key, value] of Object.entries(preserved)) if (value !== undefined) insert.run(key, JSON.stringify(value));
      return before;
    });
    this.vacuum();
    return removed;
  }

  private toPromptRecord(row: Row): PromptRecord {
    return {
      id: Number(row.id),
      builtin: str(row.builtin),
      name: String(row.name),
      kind: String(row.kind) as PromptKind,
      description: String(row.description),
      body: str(row.body),
      focusId: row.focus_id === null || row.focus_id === undefined ? null : Number(row.focus_id),
      enabled: row.enabled !== 0,
      updatedAt: String(row.updated_at),
    };
  }

  prompt(id: number): PromptRecord | null {
    const row = this.get('select * from prompts where id = ?', id);
    return row ? this.toPromptRecord(row) : null;
  }

  builtinPrompt(kind: 'review' | 'confirm'): PromptRecord {
    return this.toPromptRecord(this.get('select * from prompts where builtin = ?', kind)!);
  }

  promptsOf(kind?: PromptKind) {
    const order = `order by case kind when 'review' then 0 when 'focus' then 1 else 2 end, builtin is null, name collate nocase`;
    const rows = kind ? this.all(`select * from prompts where kind = ? ${order}`, kind) : this.all(`select * from prompts ${order}`);
    return rows.map((r) => this.toPromptRecord(r));
  }

  focusPrompts(focusIds: number[]) {
    if (!focusIds.length) return [];
    return this.all(`select * from prompts where kind = 'focus' and enabled = 1 and focus_id in (${focusIds.map(() => '?').join(',')}) order by builtin is null, id`, ...focusIds).map((r) =>
      this.toPromptRecord(r),
    );
  }

  promptNameTaken(name: string, exceptId = 0) {
    const wanted = name.trim().toLocaleLowerCase('pt-BR');
    return this.all('select name from prompts where id != ?', exceptId).some((r) => String(r.name).toLocaleLowerCase('pt-BR') === wanted);
  }

  createPrompt(data: { name: string; kind: PromptKind; description: string; body: string; focusId?: number | null }) {
    const now = this.iso();
    return Number(
      this.run(
        'insert into prompts(name, kind, description, body, focus_id, enabled, created_at, updated_at) values (?, ?, ?, ?, ?, 1, ?, ?)',
        data.name.trim(), data.kind, data.description, data.body, data.kind === 'focus' ? (data.focusId ?? null) : null, now, now,
      ).lastInsertRowid,
    );
  }

  setPromptFocus(id: number, focusId: number | null, enabled: boolean) {
    this.run(`update prompts set focus_id = ?, enabled = ?, updated_at = ? where id = ? and kind = 'focus'`, focusId, enabled ? 1 : 0, this.iso(), id);
  }

  updatePrompt(id: number, patch: { name?: string; description?: string; body?: string | null }, previousBody?: string) {
    const current = this.prompt(id);
    if (!current) return;
    this.db.exec('begin');
    try {
      if (previousBody !== undefined) {
        this.run('insert into prompt_versions(prompt_id, body, saved_at) values (?, ?, ?)', id, previousBody, current.updatedAt);
        this.run(
          'delete from prompt_versions where prompt_id = ? and id not in (select id from prompt_versions where prompt_id = ? order by id desc limit ?)',
          id, id, MAX_PROMPT_VERSIONS,
        );
      }
      this.run(
        'update prompts set name = ?, description = ?, body = ?, updated_at = ? where id = ?',
        (patch.name ?? current.name).trim(),
        patch.description ?? current.description,
        patch.body === undefined ? current.body : patch.body,
        this.iso(),
        id,
      );
      this.db.exec('commit');
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
  }

  deletePrompt(id: number) {
    this.db.exec('begin');
    try {
      this.run(`update repos set overrides = json_remove(overrides, '$.prompt') where json_extract(overrides, '$.prompt') = ?`, id);
      this.run('delete from prompts where id = ? and builtin is null', id);
      this.db.exec('commit');
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
  }

  listPrompts(query: ListQuery, defaults: { review: number; confirm: number }): ListResult<PromptRow> {
    const used = `exists (select 1 from json_each(r.prompt_ids) j where j.value = p.id)`;
    const isDefault = `((p.kind = 'review' and p.id = ${Number(defaults.review)}) or (p.kind = 'confirm' and p.id = ${Number(defaults.confirm)}))`;
    const usage = `case when ${isDefault} or (p.kind = 'focus' and p.enabled = 1)
        or exists (select 1 from repos u where json_extract(u.overrides, '$.prompt') = p.id) then 'active' else 'inactive' end as usage`;
    const base = `select p.*, ${usage}, fo.name as focus_name, fo.position as focus_position,
        ${isDefault} as is_default,
        (select count(*) from repos r where json_extract(r.overrides, '$.prompt') = p.id) as repo_count,
        (select count(*) from rounds r where ${used} and r.status != 'failed') as round_count,
        (select count(*) from rounds r where ${used} and r.status != 'failed' and r.decision = 'REQUEST_CHANGES') as change_count,
        (select avg(c) from (select count(f.id) as c from rounds r left join findings f on f.round_id = r.id
           and (p.kind != 'focus' or f.focus = fo.slug) where ${used} and r.status != 'failed' group by r.id)) as findings_avg
      from prompts p left join focuses fo on fo.id = p.focus_id`;
    const kindOrder = `case kind when 'review' then 0 when 'focus' then 1 else 2 end`;
    const order = orderBy(
      query,
      { name: 'name collate nocase', kind: kindOrder, rounds: 'round_count', updatedAt: 'updated_at', repos: 'repo_count' },
      `${kindOrder}, focus_position, builtin is null, name collate nocase`,
    );
    return this.faceted({
      view: base,
      facetView: `select p.name, p.description, p.kind, p.focus_id, ${usage} from prompts p`,
      specs: { kind: { column: 'kind' }, focus: { column: 'focus_id', numeric: true }, state: { column: 'usage' } },
      always: searchClause(query, ['name', 'description']),
      order,
      query,
      map: (r) => this.toPromptRow(r),
    });
  }

  promptRow(id: number, defaults: { review: number; confirm: number }) {
    return this.listPrompts({ page: 1, pageSize: 100 }, defaults).rows.find((p) => p.id === id) ?? null;
  }

  private toPromptRow(r: Row): PromptRow {
    return {
      id: Number(r.id),
      name: String(r.name),
      kind: String(r.kind) as PromptKind,
      focusId: r.focus_id === null ? null : Number(r.focus_id),
      focusName: str(r.focus_name),
      enabled: r.enabled !== 0,
      description: String(r.description),
      builtin: r.builtin !== null,
      customized: r.builtin === null || r.body !== null,
      isDefault: r.is_default === 1,
      repos: Number(r.repo_count),
      rounds: Number(r.round_count),
      changes: Number(r.change_count),
      findingsAvg: r.findings_avg === null ? null : Number(r.findings_avg),
      updatedAt: String(r.updated_at),
    };
  }

  listPromptVersions(promptId: number, query: ListQuery): ListResult<PromptVersionRow> {
    const order = orderBy(query, { savedAt: 'id' }, 'id desc');
    return this.paged('select * from prompt_versions', ['prompt_id = ?'], [promptId], order, query, (r) => ({
      id: Number(r.id),
      promptId: Number(r.prompt_id),
      savedAt: String(r.saved_at),
      length: String(r.body).length,
      preview: String(r.body).split('\n').find((l) => l.trim())?.slice(0, 140) ?? '',
    }));
  }

  promptVersion(id: number) {
    const row = this.get('select * from prompt_versions where id = ?', id);
    return row ? { id: Number(row.id), promptId: Number(row.prompt_id), body: String(row.body), savedAt: String(row.saved_at) } : null;
  }

  private toFocus(r: Row): FocusRecord {
    return {
      id: Number(r.id),
      slug: String(r.slug),
      name: String(r.name),
      description: String(r.description),
      builtin: r.builtin === 1,
      enabled: r.enabled === 1,
      position: Number(r.position),
    };
  }

  focuses(): FocusRecord[] {
    return this.all('select * from focuses order by position, id').map((r) => this.toFocus(r));
  }

  focus(id: number): FocusRecord | null {
    const row = this.get('select * from focuses where id = ?', id);
    return row ? this.toFocus(row) : null;
  }

  focusBySlug(slug: string): FocusRecord | null {
    const row = this.get('select * from focuses where slug = ?', slug);
    return row ? this.toFocus(row) : null;
  }

  createFocus(data: { name: string; description: string; enabled: boolean }) {
    const base = slugify(data.name);
    let slug = base;
    for (let n = 2; this.get('select 1 from focuses where slug = ?', slug); n++) slug = `${base}-${n}`;
    const position = Number(this.get('select coalesce(max(position), 0) + 1 as p from focuses')!.p);
    const now = this.iso();
    return Number(
      this.run(
        'insert into focuses(slug, name, description, builtin, enabled, position, created_at, updated_at) values (?, ?, ?, 0, ?, ?, ?, ?)',
        slug, data.name.trim(), data.description, data.enabled ? 1 : 0, position, now, now,
      ).lastInsertRowid,
    );
  }

  updateFocus(id: number, patch: { name?: string; description?: string; enabled?: boolean }) {
    const current = this.focus(id);
    if (!current) return;
    this.run(
      'update focuses set name = ?, description = ?, enabled = ?, updated_at = ? where id = ?',
      (patch.name ?? current.name).trim(), patch.description ?? current.description, (patch.enabled ?? current.enabled) ? 1 : 0, this.iso(), id,
    );
  }

  moveFocus(id: number, delta: number) {
    const list = this.focuses();
    const index = list.findIndex((f) => f.id === id);
    const target = index + Math.sign(delta);
    if (index < 0 || target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(target, 0, item!);
    const update = this.db.prepare('update focuses set position = ? where id = ?');
    this.db.exec('begin');
    list.forEach((f, i) => update.run(i + 1, f.id));
    this.db.exec('commit');
  }

  deleteFocus(id: number) {
    const focus = this.focus(id);
    if (!focus || focus.builtin) return;
    this.db.exec('begin');
    try {
      this.run(`update repos set overrides = json_remove(overrides, '$.focus."' || ? || '"') where json_extract(overrides, '$.focus."' || ? || '"') is not null`, focus.slug, focus.slug);
      this.run('delete from prompts where focus_id = ?', id);
      this.run('delete from focuses where id = ?', id);
      this.db.exec('commit');
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
  }

  listFocuses(query: ListQuery): ListResult<FocusRow> {
    const base = `select f.*,
        (select count(*) from prompts p where p.focus_id = f.id) as prompt_count,
        (select count(*) from prompts p where p.focus_id = f.id and p.enabled = 1) as active_count,
        (select count(*) from findings x where x.focus = f.slug) as finding_count
      from focuses f`;
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (query.search?.trim()) {
      const like = '%' + query.search.trim() + '%';
      where.push('(name like ? or description like ? or slug like ?)');
      params.push(like, like, like);
    }
    const enabled = filterValues(query, 'enabled');
    if (enabled.length) where.push(`enabled in (${marks(enabled)})`) && params.push(...enabled.map((v) => (v === 'yes' ? 1 : 0)));
    const order = orderBy(query, { position: 'position', name: 'name collate nocase', findings: 'finding_count', prompts: 'prompt_count' }, 'position, id');
    return this.paged(base, where, params, order, query, (r) => ({
      ...this.toFocus(r),
      prompts: Number(r.prompt_count),
      activePrompts: Number(r.active_count),
      findings: Number(r.finding_count),
    }));
  }

  private vacuum() {
    this.db.exec('pragma wal_checkpoint(truncate); vacuum;');
  }
}
