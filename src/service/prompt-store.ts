import type { SQLInputValue } from 'node:sqlite';
import { filterValues, marks, orderBy, searchClause, str, type Database, type Row } from './database.ts';
import { slugify } from './settings.ts';
import type { FocusRow, ListQuery, ListResult, PromptKind, PromptRow, PromptVersionRow } from './types.ts';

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

type FocusRecord = { id: number; slug: string; name: string; description: string; builtin: boolean; enabled: boolean; position: number };

export class PromptStore {
  constructor(private readonly base: Database) {}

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
    const row = this.base.get('select * from prompts where id = ?', id);
    return row ? this.toPromptRecord(row) : null;
  }

  builtinPrompt(kind: 'review' | 'confirm'): PromptRecord {
    return this.toPromptRecord(this.base.get('select * from prompts where builtin = ?', kind)!);
  }

  promptsOf(kind?: PromptKind) {
    const order = `order by case kind when 'review' then 0 when 'focus' then 1 else 2 end, builtin is null, name collate nocase`;
    const rows = kind ? this.base.all(`select * from prompts where kind = ? ${order}`, kind) : this.base.all(`select * from prompts ${order}`);
    return rows.map((r) => this.toPromptRecord(r));
  }

  focusPrompts(focusIds: number[]) {
    if (!focusIds.length) return [];
    return this.base.all(`select * from prompts where kind = 'focus' and enabled = 1 and focus_id in (${focusIds.map(() => '?').join(',')}) order by builtin is null, id`, ...focusIds).map((r) =>
      this.toPromptRecord(r),
    );
  }

  promptNameTaken(name: string, exceptId = 0) {
    const wanted = name.trim().toLocaleLowerCase('pt-BR');
    return this.base.all('select name from prompts where id != ?', exceptId).some((r) => String(r.name).toLocaleLowerCase('pt-BR') === wanted);
  }

  createPrompt(data: { name: string; kind: PromptKind; description: string; body: string; focusId?: number | null }) {
    const now = this.base.iso();
    return Number(
      this.base.run(
        'insert into prompts(name, kind, description, body, focus_id, enabled, created_at, updated_at) values (?, ?, ?, ?, ?, 1, ?, ?)',
        data.name.trim(), data.kind, data.description, data.body, data.kind === 'focus' ? (data.focusId ?? null) : null, now, now,
      ).lastInsertRowid,
    );
  }

  setPromptFocus(id: number, focusId: number | null, enabled: boolean) {
    this.base.run(`update prompts set focus_id = ?, enabled = ?, updated_at = ? where id = ? and kind = 'focus'`, focusId, enabled ? 1 : 0, this.base.iso(), id);
  }

  updatePrompt(id: number, patch: { name?: string; description?: string; body?: string | null }, previousBody?: string) {
    const current = this.prompt(id);
    if (!current) return;
    this.base.db.exec('begin');
    try {
      if (previousBody !== undefined) {
        this.base.run('insert into prompt_versions(prompt_id, body, saved_at) values (?, ?, ?)', id, previousBody, current.updatedAt);
        this.base.run(
          'delete from prompt_versions where prompt_id = ? and id not in (select id from prompt_versions where prompt_id = ? order by id desc limit ?)',
          id, id, MAX_PROMPT_VERSIONS,
        );
      }
      this.base.run(
        'update prompts set name = ?, description = ?, body = ?, updated_at = ? where id = ?',
        (patch.name ?? current.name).trim(),
        patch.description ?? current.description,
        patch.body === undefined ? current.body : patch.body,
        this.base.iso(),
        id,
      );
      this.base.db.exec('commit');
    } catch (error) {
      this.base.db.exec('rollback');
      throw error;
    }
  }

  deletePrompt(id: number) {
    this.base.db.exec('begin');
    try {
      this.base.run(`update repos set overrides = json_remove(overrides, '$.prompt') where json_extract(overrides, '$.prompt') = ?`, id);
      this.base.run('delete from prompts where id = ? and builtin is null', id);
      this.base.db.exec('commit');
    } catch (error) {
      this.base.db.exec('rollback');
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
    return this.base.faceted({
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
    return this.base.paged('select * from prompt_versions', ['prompt_id = ?'], [promptId], order, query, (r) => ({
      id: Number(r.id),
      promptId: Number(r.prompt_id),
      savedAt: String(r.saved_at),
      length: String(r.body).length,
      preview: String(r.body).split('\n').find((l) => l.trim())?.slice(0, 140) ?? '',
    }));
  }

  promptVersion(id: number) {
    const row = this.base.get('select * from prompt_versions where id = ?', id);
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
    return this.base.all('select * from focuses order by position, id').map((r) => this.toFocus(r));
  }

  focus(id: number): FocusRecord | null {
    const row = this.base.get('select * from focuses where id = ?', id);
    return row ? this.toFocus(row) : null;
  }

  focusBySlug(slug: string): FocusRecord | null {
    const row = this.base.get('select * from focuses where slug = ?', slug);
    return row ? this.toFocus(row) : null;
  }

  createFocus(data: { name: string; description: string; enabled: boolean }) {
    const base = slugify(data.name);
    let slug = base;
    for (let n = 2; this.base.get('select 1 from focuses where slug = ?', slug); n++) slug = `${base}-${n}`;
    const position = Number(this.base.get('select coalesce(max(position), 0) + 1 as p from focuses')!.p);
    const now = this.base.iso();
    return Number(
      this.base.run(
        'insert into focuses(slug, name, description, builtin, enabled, position, created_at, updated_at) values (?, ?, ?, 0, ?, ?, ?, ?)',
        slug, data.name.trim(), data.description, data.enabled ? 1 : 0, position, now, now,
      ).lastInsertRowid,
    );
  }

  updateFocus(id: number, patch: { name?: string; description?: string; enabled?: boolean }) {
    const current = this.focus(id);
    if (!current) return;
    this.base.run(
      'update focuses set name = ?, description = ?, enabled = ?, updated_at = ? where id = ?',
      (patch.name ?? current.name).trim(), patch.description ?? current.description, (patch.enabled ?? current.enabled) ? 1 : 0, this.base.iso(), id,
    );
  }

  moveFocus(id: number, delta: number) {
    const list = this.focuses();
    const index = list.findIndex((f) => f.id === id);
    const target = index + Math.sign(delta);
    if (index < 0 || target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(target, 0, item!);
    const update = this.base.db.prepare('update focuses set position = ? where id = ?');
    this.base.db.exec('begin');
    list.forEach((f, i) => update.run(i + 1, f.id));
    this.base.db.exec('commit');
  }

  deleteFocus(id: number) {
    const focus = this.focus(id);
    if (!focus || focus.builtin) return;
    this.base.db.exec('begin');
    try {
      this.base.run(`update repos set overrides = json_remove(overrides, '$.focus."' || ? || '"') where json_extract(overrides, '$.focus."' || ? || '"') is not null`, focus.slug, focus.slug);
      this.base.run('delete from prompts where focus_id = ?', id);
      this.base.run('delete from focuses where id = ?', id);
      this.base.db.exec('commit');
    } catch (error) {
      this.base.db.exec('rollback');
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
    return this.base.paged(base, where, params, order, query, (r) => ({
      ...this.toFocus(r),
      prompts: Number(r.prompt_count),
      activePrompts: Number(r.active_count),
      findings: Number(r.finding_count),
    }));
  }
}
