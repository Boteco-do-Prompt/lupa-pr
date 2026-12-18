import clsx from 'clsx';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Loader2, Search } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ListName, ListResult } from '../service/types.ts';
import { api } from './api.ts';
import { useAppState } from './context.ts';
import { Mascot } from './Mascot.tsx';
import { useParams } from './router.ts';

export type Column<T> = {
  key: string;
  header: string;
  sortable?: boolean;
  className?: string;
  render: (row: T) => ReactNode;
};

export type Filter = { key: string; label: string; options: { value: string; label: string }[] };

type Props<T> = {
  source: ListName | { rows: T[] };
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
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
  title?: ReactNode;
};

const PAGE_SIZES = [10, 25, 50, 100];

export function DataTable<T>(props: Props<T>) {
  const { get, set } = useParams(props.prefix ?? '');
  const { version } = useAppState();
  const page = Math.max(1, Number(get('page')) || 1);
  const pageSize = Number(get('size')) || props.defaultPageSize || 25;
  const sort = get('sort');
  const dir = get('dir') === 'asc' ? 'asc' : 'desc';
  const search = get('q');
  const [searchText, setSearchText] = useState(search);
  const filterValues = useMemo(() => Object.fromEntries((props.filters ?? []).map((f) => [f.key, get('f_' + f.key)])), [props.filters, get]);
  const [result, setResult] = useState<ListResult<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Map<string | number, T>>(new Map());

  useEffect(() => setSearchText(search), [search]);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchText !== search) set({ q: searchText, page: undefined });
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const fixedKey = JSON.stringify(props.fixedFilters ?? {});
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const filters = { ...Object.fromEntries(Object.entries(filterValues).filter(([, v]) => v)), ...props.fixedFilters };
    const query = { page, pageSize, sort: sort || undefined, dir: dir as 'asc' | 'desc', search, filters };
    const load: Promise<ListResult<T>> =
      typeof props.source === 'string' ? api.list<T>(props.source, query) : Promise.resolve(localPage(props.source.rows, page, pageSize));
    load
      .then((r) => {
        if (!alive) return;
        setResult(r);
        setError(null);
        if (r.rows.length === 0 && page > 1 && r.total > 0) set({ page: Math.ceil(r.total / pageSize) });
      })
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [props.source, page, pageSize, sort, dir, search, JSON.stringify(filterValues), fixedKey, version]);

  const total = result?.total ?? 0;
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
  const sortBy = (key: string) => set({ sort: key, dir: sort === key && dir === 'desc' ? 'asc' : 'desc', page: undefined });

  return (
    <section className="flex flex-col rounded-xl border border-line bg-card">
      {(props.title || props.searchPlaceholder || props.filters?.length || props.toolbar) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          {props.title && <h2 className="mr-2 font-semibold">{props.title}</h2>}
          {props.searchPlaceholder && (
            <label className="relative min-w-56 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted" />
              <input
                className="h-9 w-full rounded-lg border border-line bg-bg pr-3 pl-8 text-sm placeholder:text-muted focus:border-brand focus:outline-none"
                placeholder={props.searchPlaceholder}
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                aria-label={props.searchPlaceholder}
              />
            </label>
          )}
          {props.filters?.map((f) => (
            <select
              key={f.key}
              aria-label={f.label}
              className="h-9 rounded-lg border border-line bg-bg px-2 text-sm focus:border-brand focus:outline-none"
              value={filterValues[f.key] ?? ''}
              onChange={(e) => set({ ['f_' + f.key]: e.target.value, page: undefined })}
            >
              <option value="">{f.label}: todos</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ))}
          {props.toolbar && <div className="ml-auto flex flex-wrap gap-2">{props.toolbar}</div>}
        </div>
      )}
      {props.selectable && selected.size > 0 && props.bulkActions && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-soft px-4 py-2 text-sm">
          <span className="mr-2 text-muted">{selected.size} selecionado(s)</span>
          {props.bulkActions([...selected.values()], () => setSelected(new Map()))}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              {props.selectable && (
                <th className="w-10 px-4 py-2">
                  <input type="checkbox" aria-label="Selecionar página" checked={allSelected} onChange={toggleAll} />
                </th>
              )}
              {props.columns.map((c) => (
                <th key={c.key} className={clsx('px-4 py-2 font-medium whitespace-nowrap', c.className)} aria-sort={sort === c.key ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {c.sortable ? (
                    <button type="button" className="inline-flex cursor-pointer items-center gap-1 hover:text-fg" onClick={() => sortBy(c.key)}>
                      {c.header}
                      {sort === c.key && (dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={clsx(loading && result && 'opacity-60')}>
            {rows.map((row) => (
              <tr
                key={props.rowKey(row)}
                className={clsx('border-b border-line last:border-0', props.onRowClick && 'cursor-pointer hover:bg-soft')}
                onClick={props.onRowClick ? () => props.onRowClick!(row) : undefined}
              >
                {props.selectable && (
                  <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label="Selecionar linha" checked={selected.has(props.rowKey(row))} onChange={() => toggle(row)} />
                  </td>
                )}
                {props.columns.map((c) => (
                  <td key={c.key} className={clsx('px-4 py-2.5 align-middle', c.className)}>
                    {c.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {!result && loading && (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" />
            Carregando…
          </div>
        )}
        {error && <p className="px-4 py-6 text-sm text-bad">Não foi possível carregar: {error}</p>}
        {result && !error && rows.length === 0 && <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm text-muted">
            <Mascot mood="looking" className="size-12 opacity-90" />
            {props.empty ?? 'Nada para mostrar.'}
          </div>}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2 text-xs text-muted">
        <span>
          {from}–{to} de {total}
        </span>
        <label className="flex items-center gap-1">
          Por página
          <select className="h-7 rounded border border-line bg-bg px-1" value={pageSize} onChange={(e) => set({ size: e.target.value, page: undefined })}>
            {PAGE_SIZES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto flex items-center gap-1">
          <PageButton label="Primeira página" disabled={page <= 1} onClick={() => set({ page: undefined })} icon={<ChevronsLeft className="size-4" />} />
          <PageButton label="Página anterior" disabled={page <= 1} onClick={() => set({ page: page - 1 > 1 ? page - 1 : undefined })} icon={<ChevronLeft className="size-4" />} />
          <span className="px-2">
            Página {page} de {pages}
          </span>
          <PageButton label="Próxima página" disabled={page >= pages} onClick={() => set({ page: page + 1 })} icon={<ChevronRight className="size-4" />} />
          <PageButton label="Última página" disabled={page >= pages} onClick={() => set({ page: pages })} icon={<ChevronsRight className="size-4" />} />
        </div>
      </div>
    </section>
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
