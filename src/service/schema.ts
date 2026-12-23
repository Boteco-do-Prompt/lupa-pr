import { addBuiltinFocusSql, builtinFocusSql } from './focuses.ts';
import { LANGUAGE_FOCUS } from './languages.ts';

export const BASE_SCHEMA = `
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

export const MIGRATIONS: string[] = [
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
  `
  alter table findings add column edited integer not null default 0;
  create table outcomes (
    pr_key text not null, fingerprint text not null, path text not null, title text not null, severity text not null, focus text,
    outcome text not null, edited integer not null default 0, created_at text not null, primary key (pr_key, fingerprint)
  );
  create index outcomes_created on outcomes(created_at);
  insert or ignore into outcomes(pr_key, fingerprint, path, title, severity, focus, outcome, created_at)
    select r.pr_key, f.fingerprint, f.path, f.title, f.severity, f.focus, 'open', coalesce(r.published_at, r.started_at)
    from findings f join rounds r on r.id = f.round_id where r.status = 'published' order by r.id;
  `,
  `
  alter table prs add column answered_at text;
  alter table prs add column answers_checked_at text;
  `,
  `
  alter table queue add column waiting_agent integer not null default 0;
  alter table prs add column provisional integer not null default 0;
  alter table prs add column follow_checked_at text;
  alter table prs add column idle_followups integer not null default 0;
  alter table rounds add column reviewer_login text;
  alter table rounds add column coverage text;
  alter table rounds add column delivery text;
  alter table rounds add column decision_manual integer not null default 0;
  alter table rounds add column removals text not null default '[]';
  `,
  `
  alter table github_reviews add column by_app integer not null default 0;
  `,
];

export const RESEED_SQL = `
  insert or ignore into prompts(id, builtin, name, kind, description, body, created_at, updated_at) values
    (1, 'review', 'Revisão padrão', 'review', 'Diretrizes originais do aplicativo para revisar PRs.', null, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    (2, 'confirm', 'Segunda opinião padrão', 'confirm', 'Diretrizes originais para confirmar apontamentos bloqueantes.', null, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
` + builtinFocusSql();
