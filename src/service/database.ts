import { existsSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { BASE_SCHEMA, MIGRATIONS } from './schema.ts';
import type { Facets, ListQuery, ListResult } from './types.ts';

export const REVIEWED = `('pending','simulated','published','discarded')`;

export type Row = Record<string, unknown>;

export const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export const json = <T>(v: unknown, fallback: T): T => {
  try {
    return v ? (JSON.parse(String(v)) as T) : fallback;
  } catch {
    return fallback;
  }
};

type Sortable = Record<string, string>;

export function page(query: ListQuery) {
  const size = Math.min(100, Math.max(1, Math.round(query.pageSize || 25)));
  const number = Math.max(1, Math.round(query.page || 1));
  return { limit: size, offset: (number - 1) * size };
}

export function orderBy(query: ListQuery, columns: Sortable, fallback: string) {
  const column = query.sort && Object.hasOwn(columns, query.sort) ? columns[query.sort] : undefined;
  if (!column) return fallback;
  return `${column} ${query.dir === 'asc' ? 'asc' : 'desc'}, ${fallback}`;
}

export type Clause = { sql: string; params: SQLInputValue[] };

type FacetSpec = { column: string; list?: boolean; numeric?: boolean };

export const MAX_FACET_VALUES = 500;

export function filterValues(query: ListQuery, key: string): string[] {
  return [query.filters?.[key] ?? []].flat().map(String).filter(Boolean);
}

export const filterValue = (query: ListQuery, key: string) => filterValues(query, key)[0];

export const marks = (list: readonly unknown[]) => list.map(() => '?').join(', ');

function filterClause(spec: FacetSpec, values: string[]): Clause {
  if (spec.list) return { sql: `exists (select 1 from json_each(${spec.column}) x where x.value in (${marks(values)}))`, params: values };
  return { sql: `${spec.column} in (${marks(values)})`, params: spec.numeric ? values.map(Number) : values };
}

export function searchClause(query: ListQuery, columns: string[], number?: string): Clause[] {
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

export class Database {
  readonly db: DatabaseSync;

  constructor(
    readonly file: string,
    readonly now: () => Date = () => new Date(),
  ) {
    this.db = new DatabaseSync(file);
    this.db.exec('pragma journal_mode = wal; pragma foreign_keys = on;');
    this.migrate();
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

  iso() {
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

  all(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).all(...params) as Row[];
  }

  get(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).get(...params) as Row | undefined;
  }

  run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params);
  }

  paged<T>(base: string, where: string[], params: SQLInputValue[], order: string, query: ListQuery, map: (row: Row) => T): ListResult<T> {
    const clause = where.length ? ' where ' + where.join(' and ') : '';
    const total = Number(this.get(`select count(*) as n from (${base})${clause}`, ...params)!.n);
    const { limit, offset } = page(query);
    const rows = this.all(`select * from (${base})${clause} order by ${order} limit ? offset ?`, ...params, limit, offset);
    return { rows: rows.map(map), total };
  }

  faceted<T>(input: {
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

  vacuum() {
    this.db.exec('pragma wal_checkpoint(truncate); vacuum;');
  }
}
