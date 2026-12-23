import type { Database, Row } from './database.ts';
import type { AgentUsageRow, FocusResultRow, OutcomeCounts, Results, ThreadReply } from './types.ts';

const COUNTS = `count(*) as total, sum(outcome = 'fixed') as fixed, sum(outcome = 'open') as open,
  sum(outcome = 'dismissed') as dismissed, sum(outcome = 'removed') as removed, sum(edited) as edited`;

const toCounts = (r: Row | undefined): OutcomeCounts => ({
  total: Number(r?.total ?? 0),
  fixed: Number(r?.fixed ?? 0),
  open: Number(r?.open ?? 0),
  dismissed: Number(r?.dismissed ?? 0),
  removed: Number(r?.removed ?? 0),
  edited: Number(r?.edited ?? 0),
});

export class Outcomes {
  constructor(private readonly base: Database) {}

  published(roundId: number) {
    this.base.run(
      `insert into outcomes(pr_key, fingerprint, path, title, severity, focus, outcome, edited, created_at)
       select r.pr_key, f.fingerprint, f.path, f.title, f.severity, f.focus, 'open', f.edited, ? from findings f join rounds r on r.id = f.round_id where r.id = ?
       on conflict(pr_key, fingerprint) do update set outcome = 'open' where outcome in ('fixed', 'removed')`,
      this.base.iso(), roundId,
    );
    this.base.run(
      `update outcomes set outcome = 'fixed' where outcome = 'open' and pr_key = (select pr_key from rounds where id = ?)
         and path in (select value from rounds r, json_each(r.scope_files) where r.id = ? and coalesce(json_extract(r.coverage, '$.invalid'), 0) = 0)
         and fingerprint not in (select fingerprint from findings where round_id = ?)
         and fingerprint not in (select json_extract(value, '$.fingerprint') from rounds r, json_each(r.replies) where r.id = ?)`,
      roundId, roundId, roundId, roundId,
    );
    this.base.run(
      `insert into outcomes(pr_key, fingerprint, path, title, severity, focus, outcome, edited, created_at)
       select r.pr_key, json_extract(m.value, '$.fingerprint'), json_extract(m.value, '$.path'), json_extract(m.value, '$.title'),
         json_extract(m.value, '$.severity'), json_extract(m.value, '$.focus'), 'removed', 0, ?
       from rounds r, json_each(r.removals) m where r.id = ?
         and not exists (select 1 from findings f where f.round_id = r.id and f.fingerprint = json_extract(m.value, '$.fingerprint'))
       on conflict(pr_key, fingerprint) do update set outcome = 'removed'`,
      this.base.iso(), roundId,
    );
  }

  stageRemoval(findingId: number, roundId: number) {
    this.base.run(
      `update rounds set removals = json_insert(removals, '$[#]', json_object(
         'fingerprint', f.fingerprint, 'path', f.path, 'title', f.title, 'severity', f.severity, 'focus', f.focus))
       from findings f where rounds.id = f.round_id and f.id = ? and rounds.id = ?`,
      findingId, roundId,
    );
  }

  answered(key: string, reply: ThreadReply) {
    if (reply.verdict === 'waiting') return;
    const outcome = reply.verdict === 'accepted' ? 'dismissed' : reply.verdict === 'fixed' ? 'fixed' : 'open';
    this.base.run('update outcomes set outcome = ? where pr_key = ? and fingerprint = ?', outcome, key, reply.fingerprint);
  }

  removedIn(key: string) {
    return this.base
      .all(`select fingerprint, path, title from outcomes where pr_key = ? and outcome = 'removed'`, key)
      .map((r) => ({ fingerprint: String(r.fingerprint), path: String(r.path), title: String(r.title) }));
  }

  results(days: number): Results {
    const since = days > 0 ? new Date(this.base.now().getTime() - days * 86_400_000).toISOString() : '';
    const focuses = this.base
      .all(
        `select o.focus as slug, coalesce(f.name, o.focus, 'Sem foco') as name, ${COUNTS}
         from outcomes o left join focuses f on f.slug = o.focus where o.created_at >= ? group by o.focus order by total desc, name`,
        since,
      )
      .map((r): FocusResultRow => ({ slug: r.slug === null ? null : String(r.slug), name: String(r.name), ...toCounts(r) }));
    const agents = this.base
      .all(
        `select json_extract(a.value, '$.agent') as agent, coalesce(json_extract(a.value, '$.model'), '') as model,
           count(*) as calls, sum(json_extract(a.value, '$.ok') = 0) as failures, count(json_extract(a.value, '$.usage')) as measured,
           sum(json_extract(a.value, '$.usage.total')) as total, sum(json_extract(a.value, '$.usage.output')) as output
         from rounds r, json_each(r.attempts) a where r.started_at >= ? group by 1, 2 order by total desc, calls desc`,
        since,
      )
      .map((r): AgentUsageRow => ({
        agent: String(r.agent),
        model: String(r.model),
        calls: Number(r.calls),
        failures: Number(r.failures ?? 0),
        measured: Number(r.measured),
        tokens: Number(r.total ?? 0),
        output: Number(r.output ?? 0),
      }));
    return { days, ...toCounts(this.base.get(`select ${COUNTS} from outcomes where created_at >= ?`, since)), focuses, agents };
  }
}
