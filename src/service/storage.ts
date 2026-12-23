import { statSync } from 'node:fs';
import { REVIEWED, type Database } from './database.ts';
import { RESEED_SQL } from './schema.ts';
import { storageGroups, type DataStats, type Settings, type StorageGroup } from './types.ts';

export const PRESERVED_ON_RESET: (keyof Settings)[] = ['paused', 'githubDisconnected', 'autostart'];

export class Storage {
  constructor(private readonly base: Database) {}

  private groupBytes(): Record<StorageGroup, number> | null {
    const groups: Record<StorageGroup, string[]> = {
      history: ['rounds', 'findings', 'posted', 'outcomes'],
      pulls: ['prs', 'github_reviews', 'repos', 'queue'],
      snapshots: ['snapshots'],
      log: ['log'],
      prompts: ['prompts', 'prompt_versions', 'focuses'],
      settings: ['settings', 'agent_status'],
    };
    try {
      const sizes = new Map(
        this.base.all(`select m.tbl_name as name, sum(s.pgsize) as bytes from dbstat s join sqlite_master m on m.name = s.name where s.aggregate = true group by m.tbl_name`).map((r) => [String(r.name), Number(r.bytes)]),
      );
      return Object.fromEntries(storageGroups.map((g) => [g, groups[g].reduce((sum, table) => sum + (sizes.get(table) ?? 0), 0)])) as Record<StorageGroup, number>;
    } catch {
      return null;
    }
  }

  stats(): DataStats {
    const pageCount = Number(this.base.get('pragma page_count')!.page_count);
    const pageSize = Number(this.base.get('pragma page_size')!.page_size);
    const count = (table: string, where = '') => Number(this.base.get(`select count(*) as n from ${table}${where ? ' where ' + where : ''}`)!.n);
    let walBytes = 0;
    try {
      walBytes = statSync(this.base.file + '-wal').size;
    } catch {
      walBytes = 0;
    }
    return {
      bytes: pageCount * pageSize,
      walBytes,
      freeBytes: Number(this.base.get('pragma freelist_count')!.freelist_count) * pageSize,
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
    this.base.run(
      `update prs set settled_sha = head_sha where exists (select 1 from rounds r where r.pr_key = prs.key and r.head_sha = prs.head_sha and r.status in ${REVIEWED})`,
    );
  }

  private dropOrphanPulls(closedOnly: boolean) {
    return Number(
      this.base.run(
        `delete from prs where ignored = 0 and disabled = 0 and priority = 0 and settled_sha is null ${closedOnly ? 'and open = 0' : ''}
           and not exists (select 1 from rounds r where r.pr_key = prs.key)
           and not exists (select 1 from queue q where q.pr_key = prs.key and q.started_at is not null)`,
      ).changes,
    );
  }

  clearCache() {
    const removed = this.base.transaction(() => {
      const agents = Number(this.base.run('delete from agent_status').changes);
      const snapshots = Number(this.base.run('delete from snapshots').changes);
      this.base.run('update prs set seen_updated_at = null, synced_at = null');
      return agents + snapshots;
    });
    this.base.vacuum();
    return removed;
  }

  private cutoff(days: number) {
    return new Date(this.base.now().getTime() - days * 86_400_000).toISOString();
  }

  countRoundsOlderThan(days: number) {
    return Number(this.base.get(`select count(*) as n from rounds where started_at < ? and status != 'running'`, this.cutoff(days))!.n);
  }

  clearRoundsOlderThan(days: number) {
    const cutoff = this.cutoff(days);
    const removed = this.base.transaction(() => {
      this.base.run(
        `update prs set settled_sha = head_sha where exists (select 1 from rounds r where r.pr_key = prs.key and r.head_sha = prs.head_sha and r.status in ${REVIEWED} and r.started_at < ?)`,
        cutoff,
      );
      const n = Number(this.base.run(`delete from rounds where started_at < ? and status != 'running'`, cutoff).changes);
      this.dropOrphanPulls(true);
      return n;
    });
    this.base.vacuum();
    return removed;
  }

  clearHistory(forgetPosted: boolean) {
    const removed = this.base.transaction(() => {
      this.settleAnalyzedHeads();
      const n = Number(this.base.run(`delete from rounds where status != 'running'`).changes);
      this.base.run('delete from queue where started_at is null');
      if (forgetPosted) {
        this.base.run('delete from posted');
        this.base.run('delete from outcomes');
      }
      return n;
    });
    this.base.vacuum();
    return removed;
  }

  clearLogs() {
    const removed = Number(this.base.run('delete from log').changes);
    this.base.vacuum();
    return removed;
  }

  clearQueue() {
    return this.base.transaction(() => {
      this.base.run(`update prs set skip_sha = head_sha where key in (select pr_key from queue where started_at is null and manual = 0)`);
      return Number(this.base.run('delete from queue where started_at is null').changes);
    });
  }

  clearSynced() {
    const removed = this.base.transaction(() => {
      this.base.run('delete from github_reviews');
      this.base.run('delete from snapshots');
      const pulls = this.dropOrphanPulls(false);
      this.base.run(`update prs set seen_updated_at = null, synced_at = null, sources = '[]', matched_at = null, provisional = 0, follow_checked_at = null, idle_followups = 0`);
      const repos = Number(
        this.base.run(`delete from repos where enabled is null and overrides = '{}' and not exists (select 1 from prs p where p.repo = repos.name collate nocase)`).changes,
      );
      return pulls + repos;
    });
    this.base.vacuum();
    return removed;
  }

  factoryReset(preserved: Partial<Settings>) {
    const insert = this.base.db.prepare('insert into settings(key, value) values (?, ?)');
    const removed = this.base.transaction(() => {
      const before = Number(this.base.get('select count(*) as n from rounds')!.n) + Number(this.base.get('select count(*) as n from prs')!.n);
      for (const table of ['findings', 'rounds', 'queue', 'github_reviews', 'snapshots', 'prs', 'posted', 'outcomes', 'repos', 'agent_status', 'log', 'prompt_versions', 'prompts', 'focuses', 'settings'])
        this.base.run(`delete from ${table}`);
      this.base.run('delete from sqlite_sequence');
      this.base.db.exec(RESEED_SQL);
      for (const [key, value] of Object.entries(preserved)) if (value !== undefined) insert.run(key, JSON.stringify(value));
      return before;
    });
    this.base.vacuum();
    return removed;
  }
}
