import { existsSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { builtinFocusSql } from './focuses.ts';
import { normalizeOverrides, normalizeSettings, slugify } from './settings.ts';
import type {
  AgentAttempt,
  AgentId,
  CheckRun,
  FocusRow,
  DataStats,
  Decision,
  FindingRow,
  ListQuery,
  ListResult,
  LogRow,
  Overview,
  PreparedFinding,
  PromptKind,
  PromptRow,
  PromptVersionRow,
  PullRequest,
  PullRow,
  RepoOverrides,
  RepoRow,
  RoundDetail,
  RoundRow,
  RoundStatus,
  Settings,
  Severity,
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
];

const MAX_PROMPT_VERSIONS = 50;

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

const PR_VIEW = `
  select p.key, p.repo, p.number, p.title, p.author, p.url, p.ignored, p.updated_at,
    (select count(*) from rounds r where r.pr_key = p.key) as rounds,
    l.status as last_status, l.decision as last_decision, coalesce(l.started_at, p.updated_at) as last_at,
    case
      when l.status = 'running' then 'reviewing'
      when p.open = 0 then 'closed'
      when l.status is null then 'waiting'
      when l.status = 'published' and l.decision = 'APPROVE' then 'approved'
      when l.status = 'published' and l.decision = 'REQUEST_CHANGES' then 'changes'
      when l.status = 'published' then 'commented'
      else l.status
    end as state
  from prs p left join rounds l on l.id = (select max(id) from rounds where pr_key = p.key)
`;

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
  return `${column} ${query.dir === 'asc' ? 'asc' : 'desc'}`;
}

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
    file: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.db = new DatabaseSync(file);
    this.db.exec('pragma journal_mode = wal; pragma foreign_keys = on;');
    this.migrate();
    this.db.prepare(`update rounds set status = 'failed', error = 'Interrompida ao fechar o aplicativo.', finished_at = ? where status = 'running'`).run(this.iso());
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
    this.db.exec('begin');
    for (const [key, value] of Object.entries(next)) insert.run(key, JSON.stringify(value));
    this.run(`delete from settings where key = 'publish'`);
    this.db.exec('commit');
    return next;
  }

  resetSettings() {
    this.run('delete from settings');
  }

  upsertPull(pull: PullRequest) {
    this.run(
      `insert into prs(key, repo, number, title, author, url, head_sha, open, labels, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(key) do update set title = excluded.title, author = excluded.author, url = excluded.url, head_sha = excluded.head_sha,
         open = excluded.open, labels = excluded.labels, updated_at = excluded.updated_at`,
      prKey(pull.repo, pull.number), pull.repo, pull.number, pull.title, pull.author, pull.url, pull.headSha, pull.open ? 1 : 0, JSON.stringify(pull.labels), this.iso(),
    );
    this.seeRepo(pull.repo);
  }

  setPullOpen(key: string, open: boolean) {
    this.run('update prs set open = ? where key = ?', open ? 1 : 0, key);
  }

  setIgnored(key: string, ignored: boolean) {
    this.run('update prs set ignored = ? where key = ?', ignored ? 1 : 0, key);
  }

  isIgnored(key: string) {
    return this.get('select ignored from prs where key = ?', key)?.ignored === 1;
  }

  hasRound(key: string, headSha: string) {
    return !!this.get(`select 1 from rounds where pr_key = ? and head_sha = ? and status != 'failed'`, key, headSha);
  }

  failedAttempts(key: string, headSha: string) {
    return Number(this.get(`select count(*) as n from rounds where pr_key = ? and head_sha = ? and status = 'failed'`, key, headSha)!.n);
  }

  roundsSince(since: Date) {
    return Number(this.get(`select count(*) as n from rounds where started_at >= ? and status != 'failed'`, since.toISOString())!.n);
  }

  trackedPulls(since: Date) {
    return this.all(
      `select p.repo, p.number from prs p
       where p.open = 1 and p.ignored = 0 and p.updated_at >= ?
         and coalesce((select r.decision from rounds r where r.pr_key = p.key and r.status = 'published' order by r.id desc limit 1), 'APPROVE') != 'APPROVE'`,
      since.toISOString(),
    ).map((r) => ({ repo: String(r.repo), number: Number(r.number) }));
  }

  postedFindings(key: string) {
    const map = new Map<string, { path: string; title: string; severity: string }>();
    for (const r of this.all('select fingerprint, path, title, severity from posted where pr_key = ?', key))
      map.set(String(r.fingerprint), { path: String(r.path), title: String(r.title), severity: String(r.severity) });
    return map;
  }

  private recordPosted(roundId: number) {
    this.run(
      `insert or ignore into posted(pr_key, fingerprint, path, title, severity)
       select r.pr_key, f.fingerprint, f.path, f.title, f.severity from findings f join rounds r on r.id = f.round_id where r.id = ?`,
      roundId,
    );
  }

  startRound(key: string, headSha: string) {
    return Number(this.run(`insert into rounds(pr_key, head_sha, status, started_at) values (?, ?, 'running', ?)`, key, headSha, this.iso()).lastInsertRowid);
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
      checks?: CheckRun[];
      focuses?: { slug: string; name: string }[];
      promptIds?: number[];
    },
  ) {
    const finished = this.iso();
    const started = String(this.get('select started_at from rounds where id = ?', id)?.started_at ?? finished);
    this.db.exec('begin');
    try {
      this.run(
        `update rounds set status = ?, decision = ?, summary = ?, body = ?, payload = ?, agent = ?, attempts = ?, notes = ?, error = null,
           finished_at = ?, duration_ms = ?, published_at = ?, github_url = ?, checks = ?, focuses = ?, prompt_ids = ? where id = ?`,
        data.status, data.decision, data.summary, data.body, data.payload, data.agent, JSON.stringify(data.attempts), JSON.stringify(data.notes),
        finished, Date.parse(finished) - Date.parse(started), data.status === 'published' ? finished : null, data.githubUrl ?? null,
        JSON.stringify(data.checks ?? []), JSON.stringify(data.focuses ?? []), JSON.stringify(data.promptIds ?? []), id,
      );
      const insert = this.db.prepare(
        'insert into findings(round_id, fingerprint, path, line, severity, title, body, suggestion, confidence, inline, repeated, focus) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const f of data.findings)
        insert.run(id, f.fingerprint, f.path, f.line, f.severity, f.title, f.body, f.suggestion, f.confidence, f.inline ? 1 : 0, f.repeated ? 1 : 0, f.focus);
      if (data.status === 'published') this.recordPosted(id);
      this.db.exec('commit');
    } catch (error) {
      this.db.exec('rollback');
      throw error;
    }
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

  markPublished(id: number, githubUrl: string, body: string, payload: string) {
    this.run(`update rounds set status = 'published', published_at = ?, github_url = ?, body = ?, payload = ? where id = ?`, this.iso(), githubUrl, body, payload, id);
    this.recordPosted(id);
  }

  setRoundStatus(id: number, status: RoundStatus) {
    this.run('update rounds set status = ? where id = ?', status, id);
  }

  applyEdits(id: number, edits: { summary?: string; decision?: Decision; findings?: { id: number; severity?: Severity; title?: string; body?: string; suggestion?: string | null; remove?: boolean }[] }) {
    this.db.exec('begin');
    try {
      if (edits.summary !== undefined) this.run('update rounds set summary = ? where id = ?', edits.summary.slice(0, 6000), id);
      if (edits.decision !== undefined) this.run('update rounds set decision = ? where id = ?', edits.decision, id);
      for (const f of edits.findings ?? []) {
        if (f.remove) {
          this.run('delete from findings where id = ? and round_id = ?', f.id, id);
          continue;
        }
        const current = this.get('select severity, title, body, suggestion from findings where id = ? and round_id = ?', f.id, id);
        if (!current) continue;
        this.run(
          'update findings set severity = ?, title = ?, body = ?, suggestion = ? where id = ?',
          f.severity ?? String(current.severity), (f.title ?? String(current.title)).slice(0, 300), (f.body ?? String(current.body)).slice(0, 6000),
          f.suggestion === undefined ? str(current.suggestion) : f.suggestion, f.id,
        );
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
    };
  }

  private roundSelect = `select r.*, p.repo, p.number, p.title, p.author, p.url,
      (select count(*) from rounds x where x.pr_key = r.pr_key and x.id <= r.id) as seq,
      (select count(*) from findings f where f.round_id = r.id) as finding_count
    from rounds r join prs p on p.key = r.pr_key`;

  round(id: number): RoundDetail | null {
    const row = this.get(this.roundSelect + ' where r.id = ?', id);
    if (!row) return null;
    return {
      ...this.toRound(row),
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
    };
  }

  pull(key: string): PullRow | null {
    const row = this.get(`select * from (${PR_VIEW}) where key = ?`, key);
    return row ? this.toPull(row) : null;
  }

  private toPull(row: Row): PullRow {
    return {
      key: String(row.key),
      repo: String(row.repo),
      number: Number(row.number),
      title: String(row.title),
      author: String(row.author),
      url: String(row.url),
      state: String(row.state) as PullRow['state'],
      decision: (str(row.last_decision) as Decision | null) ?? null,
      rounds: Number(row.rounds),
      updatedAt: String(row.last_at),
      ignored: row.ignored === 1,
    };
  }

  private paged<T>(base: string, where: string[], params: SQLInputValue[], order: string, query: ListQuery, map: (row: Row) => T): ListResult<T> {
    const clause = where.length ? ' where ' + where.join(' and ') : '';
    const total = Number(this.get(`select count(*) as n from (${base})${clause}`, ...params)!.n);
    const { limit, offset } = page(query);
    const rows = this.all(`select * from (${base})${clause} order by ${order} limit ? offset ?`, ...params, limit, offset);
    return { rows: rows.map(map), total };
  }

  listPulls(query: ListQuery): ListResult<PullRow> {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    const f = query.filters ?? {};
    if (query.search?.trim()) {
      where.push(`(title like ? or repo like ? or author like ? or cast(number as text) = ?)`);
      const like = '%' + query.search.trim() + '%';
      params.push(like, like, like, query.search.trim().replace(/^#/, ''));
    }
    if (f.repo) where.push('repo = ?') && params.push(f.repo);
    if (f.state) where.push('state = ?') && params.push(f.state);
    if (f.decision) where.push('last_decision = ?') && params.push(f.decision);
    const order = orderBy(query, { repo: 'repo', title: 'title', author: 'author', state: 'state', rounds: 'rounds', updatedAt: 'last_at' }, 'last_at desc');
    return this.paged(PR_VIEW, where, params, order, query, (r) => this.toPull(r));
  }

  listRounds(query: ListQuery): ListResult<RoundRow> {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    const f = query.filters ?? {};
    if (f.pr) where.push('pr_key = ?') && params.push(f.pr);
    if (f.status) where.push('status = ?') && params.push(f.status);
    if (f.decision) where.push('decision = ?') && params.push(f.decision);
    if (f.repo) where.push('repo = ?') && params.push(f.repo);
    if (f.prompt) where.push('(prompt_id = ? or exists (select 1 from json_each(prompt_ids) j where j.value = ?))') && params.push(Number(f.prompt), Number(f.prompt));
    if (query.search?.trim()) {
      const like = '%' + query.search.trim() + '%';
      where.push('(title like ? or repo like ? or agent like ?)');
      params.push(like, like, like);
    }
    const order = orderBy(query, { seq: 'id', startedAt: 'id', status: 'status', decision: 'decision', agent: 'agent', findings: 'finding_count', durationMs: 'duration_ms', title: 'title' }, 'id desc');
    return this.paged(this.roundSelect, where, params, order, query, (r) => this.toRound(r));
  }

  listFindings(roundId: number, query: ListQuery): ListResult<FindingRow> {
    const where = ['round_id = ?'];
    const params: SQLInputValue[] = [roundId];
    if (query.filters?.severity) where.push('severity = ?') && params.push(query.filters.severity);
    if (query.filters?.focus) where.push('focus = ?') && params.push(query.filters.focus);
    const severityRank = `case severity when 'blocker' then 3 when 'major' then 2 when 'minor' then 1 else 0 end`;
    const order = orderBy(query, { severity: severityRank, path: 'path', confidence: 'confidence', title: 'title', focus: 'focus' }, `${severityRank} desc, id`);
    return this.paged('select * from findings', where, params, order, query, (r) => this.toFinding(r));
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
    const base = `select r.name, r.owner, r.enabled as explicit_enabled, r.overrides, r.seen_at,
        coalesce(r.enabled, ${scope === 'all' ? 1 : 0}) as effective,
        (select count(*) from prs p where p.repo = r.name collate nocase) as pulls,
        (select count(*) from rounds x join prs p on p.key = x.pr_key where p.repo = r.name collate nocase) as round_count
      from repos r`;
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    const f = query.filters ?? {};
    if (query.search?.trim()) where.push('name like ?') && params.push('%' + query.search.trim() + '%');
    if (f.owner) where.push('owner = ? collate nocase') && params.push(f.owner);
    if (f.enabled === 'yes') where.push('effective = 1');
    if (f.enabled === 'no') where.push('effective = 0');
    if (f.custom === 'yes') where.push(`overrides != '{}'`);
    const order = orderBy(query, { name: 'name', owner: 'owner', pulls: 'pulls', rounds: 'round_count', enabled: 'effective', seenAt: 'seen_at' }, 'pulls desc, name');
    return this.paged(base, where, params, order, query, (r) => ({
      name: String(r.name),
      owner: String(r.owner),
      enabled: r.effective === 1,
      explicit: r.explicit_enabled !== null,
      overrides: normalizeOverrides(json(r.overrides, {})),
      pulls: Number(r.pulls),
      rounds: Number(r.round_count),
      seenAt: String(r.seen_at),
    }));
  }

  owners() {
    return this.all('select distinct owner from repos order by owner collate nocase').map((r) => String(r.owner));
  }

  pullRepos() {
    return this.all('select distinct repo from prs order by repo collate nocase').map((r) => String(r.repo));
  }

  agentCooldowns() {
    const map = new Map<AgentId, { until: string | null; error: string | null }>();
    for (const r of this.all('select * from agent_status')) map.set(String(r.agent) as AgentId, { until: str(r.cooldown_until), error: str(r.last_error) });
    return map;
  }

  setAgentStatus(agent: AgentId, cooldownUntil: Date | null, error: string | null) {
    this.run(
      `insert into agent_status(agent, cooldown_until, last_error) values (?, ?, ?)
       on conflict(agent) do update set cooldown_until = excluded.cooldown_until, last_error = excluded.last_error`,
      agent, cooldownUntil?.toISOString() ?? null, error,
    );
  }

  clearAgentStatus() {
    this.run('delete from agent_status');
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
      pulls: Number(this.get('select count(*) as n from prs where open = 1')!.n),
    };
  }

  log(level: 'info' | 'warn' | 'error', message: string) {
    this.run('insert into log(at, level, message) values (?, ?, ?)', this.iso(), level, message.slice(0, 2000));
    this.run('delete from log where id <= (select max(id) - 5000 from log)');
  }

  listLogs(query: ListQuery): ListResult<LogRow> {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (query.filters?.level) where.push('level = ?') && params.push(query.filters.level);
    if (query.search?.trim()) where.push('message like ?') && params.push('%' + query.search.trim() + '%');
    const order = orderBy(query, { at: 'id', level: 'level' }, 'id desc');
    return this.paged('select * from log', where, params, order, query, (r) => ({ id: Number(r.id), at: String(r.at), level: String(r.level), message: String(r.message) }));
  }

  stats(): DataStats {
    const pageCount = Number(this.get('pragma page_count')!.page_count);
    const pageSize = Number(this.get('pragma page_size')!.page_size);
    const count = (table: string) => Number(this.get(`select count(*) as n from ${table}`)!.n);
    return { bytes: pageCount * pageSize, pulls: count('prs'), rounds: count('rounds'), findings: count('findings'), logs: count('log'), repos: count('repos'), prompts: count('prompts') };
  }

  clearRoundsOlderThan(days: number) {
    const cutoff = new Date(this.now().getTime() - days * 86_400_000).toISOString();
    const removed = Number(this.run(`delete from rounds where started_at < ? and status != 'running'`, cutoff).changes);
    this.run(`delete from prs where ignored = 0 and open = 0 and not exists (select 1 from rounds r where r.pr_key = prs.key)`);
    this.vacuum();
    return removed;
  }

  clearHistory() {
    const removed = Number(this.run(`delete from rounds where status != 'running'`).changes);
    this.run(`delete from prs where ignored = 0 and not exists (select 1 from rounds r where r.pr_key = prs.key)`);
    this.vacuum();
    return removed;
  }

  clearLogs() {
    const removed = Number(this.run('delete from log').changes);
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
    const base = `select p.*, fo.name as focus_name, fo.position as focus_position,
        ((p.kind = 'review' and p.id = ${Number(defaults.review)}) or (p.kind = 'confirm' and p.id = ${Number(defaults.confirm)})) as is_default,
        (select count(*) from repos r where json_extract(r.overrides, '$.prompt') = p.id) as repo_count,
        (select count(*) from rounds r where ${used} and r.status != 'failed') as round_count,
        (select count(*) from rounds r where ${used} and r.status != 'failed' and r.decision = 'REQUEST_CHANGES') as change_count,
        (select avg(c) from (select count(f.id) as c from rounds r left join findings f on f.round_id = r.id
           and (p.kind != 'focus' or f.focus = fo.slug) where ${used} and r.status != 'failed' group by r.id)) as findings_avg
      from prompts p left join focuses fo on fo.id = p.focus_id`;
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (query.filters?.kind) where.push('kind = ?') && params.push(query.filters.kind);
    if (query.filters?.focus) where.push('focus_id = ?') && params.push(Number(query.filters.focus));
    if (query.filters?.state === 'active') where.push(`(is_default = 1 or (kind = 'focus' and enabled = 1))`);
    if (query.filters?.state === 'inactive') where.push(`(kind = 'focus' and enabled = 0)`);
    if (query.search?.trim()) {
      const like = '%' + query.search.trim() + '%';
      where.push('(name like ? or description like ?)');
      params.push(like, like);
    }
    const kindOrder = `case kind when 'review' then 0 when 'focus' then 1 else 2 end`;
    const order = orderBy(
      query,
      { name: 'name collate nocase', kind: kindOrder, rounds: 'round_count', updatedAt: 'updated_at', repos: 'repo_count' },
      `${kindOrder}, focus_position, builtin is null, name collate nocase`,
    );
    return this.paged(base, where, params, order, query, (r) => this.toPromptRow(r));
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
    if (query.filters?.enabled === 'yes') where.push('enabled = 1');
    if (query.filters?.enabled === 'no') where.push('enabled = 0');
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
