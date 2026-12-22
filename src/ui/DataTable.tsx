import clsx from 'clsx';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ListFilter, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import type { Facets, ListName, ListResult } from '../service/types.ts';
import { api } from './api.ts';
import { Button, inputBase, LoadError, Loading } from './components.tsx';
import { useAppState } from './context.ts';
import { Mascot } from './Mascot.tsx';
import { FilterPicker, type PickerOption } from './Picker.tsx';
import { useParams } from './router.ts';

export type Column<T> = {
  key: string;
  header: string;
  sortable?: boolean;
  sortFirst?: 'asc' | 'desc';
  className?: string;
  render: (row: T) => ReactNode;
};

export type Filter = { key: string; label: string; options?: PickerOption[]; text?: (value: string) => string; more?: boolean; empty?: string };

export type TableView = { facets: Facets | undefined; values: Record<string, string[]>; total: number; filtered: boolean; setFilter: (key: string, values: string[]) => void; clear: () => void };

type Props<T> = {
  source: ListName | { rows: T[] };
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  rowLabel?: (row: T) => string;
  prefix?: string;
  filters?: Filter[];
  fixedFilters?: Record<string, string>;
  searchPlaceholder?: string;
  defaultPageSize?: number;
  onRowClick?: (row: T) => void;
  selectable?: boolean;
  bulkActions?: (selected: T[], clear: () => void) => ReactNode;
  toolbar?: ReactNode;
  empty?: ReactNode;
  footnote?: (view: TableView) => ReactNode;
  title?: ReactNode;
};

const PAGE_SIZES = [10, 25, 50, 100];
const SEARCH_DELAY_MS = 300;
const MAX_CHIPS = 3;
const INTERACTIVE = 'a, button, input, label, select, textarea, [popover]';

export function DataTable<T>(props: Props<T>) {
  const { get, getAll, set } = useParams(props.prefix ?? '');
  const { version } = useAppState();
  const page = Math.max(1, Number(get('page')) || 1);
  const pageSize = Number(get('size')) || props.defaultPageSize || 25;
  const sort = get('sort');
  const dir = get('dir') === 'asc' ? 'asc' : 'desc';
  const search = get('q');
  const [searchText, setSearchText] = useState(search);
  const values = useMemo(() => Object.fromEntries((props.filters ?? []).map((f) => [f.key, getAll('f_' + f.key)])), [props.filters, getAll]);
  const [result, setResult] = useState<ListResult<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<Map<string | number, T>>(new Map());

  useEffect(() => setSearchText(search), [search]);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchText !== search) set({ q: searchText, page: undefined });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  const valuesKey = JSON.stringify(values);
  const fixedKey = JSON.stringify(props.fixedFilters ?? {});
  useEffect(() => setSelected(new Map()), [valuesKey, search]);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const filters = { ...Object.fromEntries(Object.entries(values).filter(([, v]) => v.length)), ...props.fixedFilters };
    const query = { page, pageSize, sort: sort || undefined, dir: dir as 'asc' | 'desc', search, filters };
    const load: Promise<ListResult<T>> =
      typeof props.source === 'string' ? api.list<T>(props.source, query) : Promise.resolve(localPage(props.source.rows, page, pageSize));
    load
      .then((r) => {
        if (!alive) return;
        setResult(r);
        setError(null);
        setSelected((current) => {
          if (!current.size) return current;
          const next = new Map(current);
          for (const row of r.rows) if (next.has(props.rowKey(row))) next.set(props.rowKey(row), row);
          return next;
        });
        if (r.rows.length === 0 && page > 1 && r.total > 0) set({ page: Math.ceil(r.total / pageSize) });
      })
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [props.source, page, pageSize, sort, dir, search, valuesKey, fixedKey, version, attempt]);

  const setFilter = (key: string, next: string[]) => set({ ['f_' + key]: next, page: undefined });
  const clear = () => {
    setSearchText('');
    set({ ...Object.fromEntries((props.filters ?? []).map((f) => ['f_' + f.key, undefined])), q: undefined, page: undefined });
  };
  const total = result?.total ?? 0;
  const filtered = !!search || Object.values(values).some((v) => v.length);
  const view: TableView = { facets: result?.facets, values, total, filtered, setFilter, clear };
  const footnote = props.footnote?.(view);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  const rows = result?.rows ?? [];
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(props.rowKey(r)));
  const toggleAll = () => {
    const next = new Map(selected);
    for (const r of rows) allSelected ? next.delete(props.rowKey(r)) : next.set(props.rowKey(r), r);
    setSelected(next);
  };
  const toggle = (row: T) => {
    const next = new Map(selected);
    const key = props.rowKey(row);
    next.has(key) ? next.delete(key) : next.set(key, row);
    setSelected(next);
  };
  const sortBy = (column: Column<T>) => {
    const first = column.sortFirst ?? 'desc';
    const second = first === 'desc' ? 'asc' : 'desc';
    if (sort !== column.key) set({ sort: column.key, dir: first, page: undefined });
    else if (dir === first) set({ dir: second, page: undefined });
    else set({ sort: undefined, dir: undefined, page: undefined });
  };
  const openRow = (event: MouseEvent, row: T) => {
    if ((event.target as Element).closest(INTERACTIVE) || window.getSelection()?.toString()) return;
    props.onRowClick!(row);
  };
  const hasControls = props.title || props.searchPlaceholder || props.filters?.length || props.toolbar;

  return (
    <section className="@container flex flex-col rounded-xl border border-line bg-card">
      {hasControls && (
        <div className="flex flex-col gap-2 border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {props.title && <h2 className="mr-2 font-semibold">{props.title}</h2>}
            {props.searchPlaceholder && (
              <label className="relative min-w-52 flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted" />
                <input
                  className={clsx(inputBase, 'w-full pr-8 pl-8 text-ellipsis')}
                  placeholder={props.searchPlaceholder}
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  aria-label={props.searchPlaceholder}
                />
                {searchText && (
                  <button type="button" aria-label="Limpar busca" className="absolute top-1.5 right-1.5 grid size-6 cursor-pointer place-items-center rounded text-muted hover:bg-soft hover:text-fg" onClick={() => setSearchText('')}>
                    <X className="size-3.5" />
                  </button>
                )}
              </label>
            )}
            {!!props.filters?.length && <Filters filters={props.filters} values={values} facets={result?.facets} setFilter={setFilter} />}
            {props.toolbar && <div className="ml-auto flex flex-wrap gap-2">{props.toolbar}</div>}
          </div>
          {Object.values(values).some((v) => v.length) && <ActiveFilters filters={props.filters ?? []} values={values} setFilter={setFilter} clear={clear} />}
        </div>
      )}
      {props.selectable && selected.size > 0 && props.bulkActions && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-soft px-4 py-2 text-sm">
          <span className="mr-2 text-muted" role="status">
            {selected.size === 1 ? '1 selecionado' : `${selected.size} selecionados`}
          </span>
          {props.bulkActions([...selected.values()], () => setSelected(new Map()))}
        </div>
      )}
      <div className="overflow-x-auto" aria-busy={loading}>
        {error ? (
          <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />
        ) : !result ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyTable view={view} empty={props.empty} compact={!props.searchPlaceholder} />
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                {props.selectable && (
                  <th className="w-10 py-2 pl-4">
                    <input type="checkbox" className="size-4 align-middle accent-[var(--brand)]" aria-label="Selecionar todas desta página" checked={allSelected} onChange={toggleAll} />
                  </th>
                )}
                {props.columns.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className={clsx('px-3 py-2 font-medium whitespace-nowrap first:pl-4 last:pr-4', c.className)}
                    aria-sort={sort === c.key ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    {c.sortable ? (
                      <button type="button" className="inline-flex cursor-pointer items-center gap-1 rounded hover:text-fg" onClick={() => sortBy(c)}>
                        {c.header}
                        {sort === c.key && (dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                      </button>
                    ) : (
                      c.header || <span className="sr-only">Ações</span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={clsx('transition-opacity', loading && 'opacity-60')}>
              {rows.map((row) => (
                <tr
                  key={props.rowKey(row)}
                  className={clsx('border-b border-line last:border-0', props.onRowClick && 'cursor-pointer hover:bg-soft/60', selected.has(props.rowKey(row)) && 'bg-brand/5')}
                  onClick={props.onRowClick ? (e) => openRow(e, row) : undefined}
                >
                  {props.selectable && (
                    <td className="py-2.5 pl-4">
                      <input
                        type="checkbox"
                        className="size-4 align-middle accent-[var(--brand)]"
                        aria-label={props.rowLabel ? `Selecionar ${props.rowLabel(row)}` : 'Selecionar linha'}
                        checked={selected.has(props.rowKey(row))}
                        onChange={() => toggle(row)}
                      />
                    </td>
                  )}
                  {props.columns.map((c) => (
                    <td key={c.key} className={clsx('px-3 py-2.5 align-middle first:pl-4 last:pr-4', c.className)}>
                      {c.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {result && !error && (total > PAGE_SIZES[0]! || pages > 1 || (total > 0 && props.searchPlaceholder) || footnote) && (
        <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-xs text-muted">
          <span className="tabular-nums" role="status">
            {total === 0 ? 'Nenhum item' : pages === 1 && page === 1 ? `${total} ${total === 1 ? 'item' : 'itens'}` : `${from}–${to} de ${total}`}
          </span>
          {footnote}
          {total > PAGE_SIZES[0]! && (
            <label className="ml-auto flex items-center gap-1.5">
              Por página
              <select className="h-7 rounded border border-line bg-bg px-1" value={pageSize} onChange={(e) => set({ size: e.target.value, page: undefined })}>
                {PAGE_SIZES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          )}
          {pages > 1 && (
            <div className="flex items-center gap-1">
              <PageButton label="Primeira página" disabled={page <= 1} onClick={() => set({ page: undefined })} icon={<ChevronsLeft className="size-4" />} />
              <PageButton label="Página anterior" disabled={page <= 1} onClick={() => set({ page: page - 1 > 1 ? page - 1 : undefined })} icon={<ChevronLeft className="size-4" />} />
              <span className="px-1 whitespace-nowrap tabular-nums">
                {page} de {pages}
              </span>
              <PageButton label="Próxima página" disabled={page >= pages} onClick={() => set({ page: page + 1 })} icon={<ChevronRight className="size-4" />} />
              <PageButton label="Última página" disabled={page >= pages} onClick={() => set({ page: pages })} icon={<ChevronsRight className="size-4" />} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function optionsOf(filter: Filter, facets: Facets | undefined): PickerOption[] {
  const counts = facets?.[filter.key];
  if (!filter.options) return (counts ?? []).map((f) => ({ value: f.value, label: filter.text?.(f.value) ?? f.value, count: f.count }));
  if (!counts) return filter.options;
  const byValue = new Map(counts.map((f) => [f.value, f.count]));
  return filter.options.map((o) => ({ ...o, count: byValue.get(o.value) ?? 0 }));
}

function valueLabel(filter: Filter, value: string) {
  return filter.options?.find((o) => o.value === value)?.label ?? filter.text?.(value) ?? value;
}

function Filters({ filters, values, facets, setFilter }: { filters: Filter[]; values: Record<string, string[]>; facets: Facets | undefined; setFilter: (key: string, values: string[]) => void }) {
  const extra = filters.filter((f) => f.more);
  const active = extra.some((f) => values[f.key]?.length);
  const [open, setOpen] = useState(active);
  const shown = open || active ? filters : filters.filter((f) => !f.more);
  return (
    <>
      {shown.map((f) => (
        <FilterPicker key={f.key} label={f.label} options={optionsOf(f, facets)} value={values[f.key] ?? []} onChange={(next) => setFilter(f.key, next)} empty={f.empty ?? 'Nada para filtrar ainda.'} />
      ))}
      {extra.length > 0 && !active && (
        <Button variant="ghost" className="px-3" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ListFilter className="size-4" />
          {open ? 'Menos filtros' : 'Mais filtros'}
        </Button>
      )}
    </>
  );
}

function ActiveFilters({
  filters,
  values,
  setFilter,
  clear,
}: {
  filters: Filter[];
  values: Record<string, string[]>;
  setFilter: (key: string, values: string[]) => void;
  clear: () => void;
}) {
  return (
    <div role="group" className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Filtros ativos">
      {filters.flatMap((f) => {
        const list = values[f.key] ?? [];
        if (list.length > MAX_CHIPS) return [<FilterChip key={f.key} label={f.label} value={`${list.length} escolhidos`} onRemove={() => setFilter(f.key, [])} />];
        return list.map((v) => <FilterChip key={f.key + v} label={f.label} value={valueLabel(f, v)} onRemove={() => setFilter(f.key, list.filter((x) => x !== v))} />);
      })}
      <button type="button" onClick={clear} className="cursor-pointer rounded-md px-2 py-1 font-medium text-brand hover:bg-soft">
        Limpar filtros
      </button>
    </div>
  );
}

function FilterChip({ label, value, onRemove }: { label: string; value: string; onRemove: () => void }) {
  return (
    <span className="inline-flex max-w-72 items-center gap-1 rounded-md bg-soft py-0.5 pr-0.5 pl-2">
      <span className="truncate">
        <span className="text-muted">{label}:</span> {value}
      </span>
      <button type="button" aria-label={`Remover filtro ${label}: ${value}`} onClick={onRemove} className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted hover:bg-line hover:text-fg">
        <X className="size-3" />
      </button>
    </span>
  );
}

function EmptyTable({ view, empty, compact }: { view: TableView; empty: ReactNode; compact: boolean }) {
  return (
    <div className={clsx('flex flex-col gap-3 px-4 text-sm text-muted', compact ? 'items-start py-5' : 'items-center py-10 text-center')}>
      {!compact && <Mascot mood="looking" className="size-12 opacity-90" />}
      {view.filtered ? <p>Nada encontrado com a busca e os filtros atuais.</p> : (empty ?? 'Nada para mostrar.')}
      {view.filtered && (
        <Button size="sm" onClick={view.clear}>
          Limpar busca e filtros
        </Button>
      )}
    </div>
  );
}

function PageButton({ label, disabled, onClick, icon }: { label: string; disabled: boolean; onClick: () => void; icon: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="grid size-7 cursor-pointer place-items-center rounded hover:bg-soft disabled:cursor-default disabled:opacity-40">
      {icon}
    </button>
  );
}

function localPage<T>(rows: T[], page: number, pageSize: number): ListResult<T> {
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length };
}
