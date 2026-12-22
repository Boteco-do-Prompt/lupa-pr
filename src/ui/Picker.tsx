import clsx from 'clsx';
import { Check, ChevronDown, Loader2, Minus, Plus, RefreshCw, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export type PickerOption = { value: string; label: string; hint?: string; count?: number; group?: string; unavailable?: string | null };

export type CustomEntry = { action: (text: string) => string; problem: (text: string) => string | null; normalize?: (text: string) => string };

type PickerProps = {
  label: string;
  options: PickerOption[];
  value: string[];
  onChange: (value: string[]) => void;
  multiple?: boolean;
  plainGroups?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  custom?: CustomEntry;
  loading?: string | false;
  error?: string | null;
  onRetry?: () => void;
  onOpen?: () => void;
  note?: ReactNode;
  empty?: string;
  id?: string;
  disabled?: boolean;
  trigger: { className: string; content: ReactNode; describedBy?: string; named?: boolean };
  anchor?: string;
  matchWidth?: boolean;
};

type Item = { kind: 'group'; label: string; values: string[] } | { kind: 'option'; option: PickerOption } | { kind: 'custom'; text: string; problem: string | null };

const SEARCH_FROM = 8;
const MAX_VISIBLE = 200;

export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const matches = (option: PickerOption, text: string) => [option.label, option.value, option.hint, option.group].some((part) => part && plain(part).includes(text));

function withSelected(options: PickerOption[], value: string[]) {
  const known = new Set(options.map((o) => o.value));
  return [...value.filter((v) => !known.has(v)).map((v): PickerOption => ({ value: v, label: v })), ...options];
}

function toItems(options: PickerOption[], toggleGroups: boolean): Item[] {
  const items: Item[] = [];
  let group: string | undefined;
  for (const option of options) {
    if (option.group && option.group !== group) {
      group = option.group;
      items.push({ kind: 'group', label: group, values: toggleGroups ? options.filter((o) => o.group === group && !o.unavailable).map((o) => o.value) : [] });
    }
    items.push({ kind: 'option', option });
  }
  return items;
}

function BasePicker(props: PickerProps) {
  const { options, value, onChange, multiple = false, custom, anchor } = props;
  const uid = useId();
  const popoverId = uid + 'popover';
  const listId = uid + 'list';
  const ownAnchor = '--' + uid.replace(/[^\w-]/g, '');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [first, setFirst] = useState<string[]>([]);
  const popover = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searchable = props.searchable ?? (!!custom || options.length >= SEARCH_FROM);

  const query = plain(custom?.normalize?.(text.trim()) ?? text.trim());
  const found = useMemo(() => {
    if (!open) return [];
    const all = withSelected(options, multiple ? value : []);
    const filtered = query ? all.filter((o) => matches(o, query)) : all;
    if (!multiple || filtered.some((o) => o.group)) return filtered;
    return [...filtered.filter((o) => first.includes(o.value)), ...filtered.filter((o) => !first.includes(o.value))];
  }, [open, options, query, multiple, first, multiple ? value : null]);
  const items = useMemo(() => {
    const list = toItems(found.slice(0, MAX_VISIBLE), multiple && !props.plainGroups);
    const typed = custom?.normalize?.(text.trim()) ?? text.trim();
    if (custom && typed && !found.some((o) => o.value.toLowerCase() === typed.toLowerCase())) list.push({ kind: 'custom', text: typed, problem: custom.problem(typed) });
    return list;
  }, [found, multiple, custom, text]);

  const usable = (item: Item | undefined) => !!item && (item.kind === 'option' ? !item.option.unavailable : item.kind === 'custom' ? !item.problem : item.values.length > 0);
  const step = (from: number, delta: number) => {
    for (let i = 1; i <= items.length; i++) {
      const next = (from + delta * i + items.length * i) % items.length;
      if (usable(items[next])) return next;
    }
    return from;
  };
  const move = (index: number) => {
    setActive(index);
    document.getElementById(listId + index)?.scrollIntoView({ block: 'nearest' });
  };

  useEffect(() => {
    if (!open) return;
    const chosen = multiple ? -1 : items.findIndex((i) => i.kind === 'option' && value.includes(i.option.value));
    const start = chosen >= 0 && !query ? chosen : items.findIndex((i) => i.kind === 'option' && usable(i));
    setActive(start >= 0 ? start : items.findIndex(usable));
  }, [open, query, items.length === 0]);

  const close = () => popover.current?.hidePopover();
  const choose = (item: Item | undefined) => {
    if (!item || !usable(item)) return;
    if (item.kind === 'group') {
      const complete = item.values.every((v) => value.includes(v));
      onChange(complete ? value.filter((v) => !item.values.includes(v)) : [...new Set([...value, ...item.values])]);
      return;
    }
    const chosen = item.kind === 'custom' ? item.text : item.option.value;
    if (!multiple) {
      onChange([chosen]);
      close();
      return;
    }
    onChange(value.includes(chosen) ? value.filter((v) => v !== chosen) : [...value, chosen]);
    if (item.kind === 'custom') setText('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLButtonElement && event.key !== 'Tab') return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (items.length) move(step(active, event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Home' || event.key === 'End') {
      if (searchable && text) return;
      event.preventDefault();
      if (items.length) move(event.key === 'Home' ? step(-1, 1) : step(items.length, -1));
    } else if (event.key === 'Enter' || (event.key === ' ' && !searchable)) {
      event.preventDefault();
      choose(items[active]);
    } else if (event.key === 'Tab') close();
    else if (!searchable && event.key.length === 1) {
      const index = items.findIndex((i, n) => n > active && i.kind === 'option' && plain(i.option.label).startsWith(plain(event.key)));
      if (index >= 0) move(index);
    }
  };

  const content = (
    <>
      {searchable && (
        <label className="flex shrink-0 items-center gap-2 border-b border-line px-3">
          <Search className="size-4 shrink-0 text-muted" />
          <input
            ref={input}
            role="combobox"
            aria-label={props.searchPlaceholder ?? `Buscar em ${props.label}`}
            aria-expanded
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={items[active] ? listId + active : undefined}
            className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted"
            placeholder={props.searchPlaceholder ?? (custom ? 'Buscar ou digitar' : 'Buscar')}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
      )}
      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label={props.label}
        aria-multiselectable={multiple || undefined}
        aria-activedescendant={!searchable && items[active] ? listId + active : undefined}
        tabIndex={searchable ? undefined : -1}
        className="min-h-0 flex-1 overflow-y-auto p-1 outline-none"
      >
        {items.map((item, index) => (
          <PickerItem
            key={item.kind === 'option' ? 'o' + item.option.value : item.kind === 'group' ? 'g' + item.label : 'custom'}
            id={listId + index}
            item={item}
            active={index === active}
            multiple={multiple}
            value={value}
            custom={custom}
            onHover={() => setActive(index)}
            onChoose={() => choose(item)}
          />
        ))}
        {!items.length && !props.loading && !props.error && <p className="px-2.5 py-3 text-center text-muted">{text ? `Nada com “${text.trim()}”.` : (props.empty ?? 'Nenhuma opção.')}</p>}
        {found.length > MAX_VISIBLE && <p className="px-2.5 py-2 text-xs text-muted">Mostrando {MAX_VISIBLE} de {found.length}. Digite para encontrar as outras.</p>}
      </div>
      {(props.loading || props.error || props.note) && (
        <div className="shrink-0 border-t border-line px-3 py-2 text-xs text-muted" role={props.error ? 'alert' : 'status'}>
          {props.loading ? (
            <span className="flex items-center gap-2">
              <Loader2 className="size-3.5 animate-spin" />
              {props.loading}
            </span>
          ) : props.error ? (
            <span className="flex items-start gap-2 text-bad">
              <span className="min-w-0 flex-1 wrap-break-word">{props.error}</span>
              {props.onRetry && (
                <button type="button" className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-fg hover:underline" onClick={props.onRetry}>
                  <RefreshCw className="size-3" />
                  Tentar de novo
                </button>
              )}
            </span>
          ) : (
            props.note
          )}
        </div>
      )}
    </>
  );

  return (
    <>
      <button
        type="button"
        id={props.id}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label={props.trigger.named ? undefined : props.label}
        aria-describedby={props.trigger.describedBy}
        disabled={props.disabled}
        popoverTarget={popoverId}
        style={anchor ? undefined : { anchorName: ownAnchor }}
        className={props.trigger.className}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
          e.preventDefault();
          popover.current?.showPopover();
        }}
      >
        {props.trigger.content}
      </button>
      <div
        ref={popover}
        id={popoverId}
        popover="auto"
        style={{ positionAnchor: anchor ?? ownAnchor, minWidth: props.matchWidth ? 'anchor-size(width)' : undefined }}
        className="anchored w-max max-w-[min(26rem,calc(100vw-2rem))] min-w-56 flex-col overflow-hidden rounded-lg border border-line bg-card text-sm text-fg shadow-lg open:flex"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        onBeforeToggle={(e) => {
          if (e.newState !== 'open') return;
          setText('');
          setFirst(value);
          setOpen(true);
          props.onOpen?.();
        }}
        onToggle={(e) => {
          if (e.newState === 'open') (input.current ?? list.current)?.focus();
          else setOpen(false);
        }}
      >
        {open && content}
      </div>
    </>
  );
}

function PickerItem({
  id,
  item,
  active,
  multiple,
  value,
  custom,
  onHover,
  onChoose,
}: {
  id: string;
  item: Item;
  active: boolean;
  multiple: boolean;
  value: string[];
  custom?: CustomEntry;
  onHover: () => void;
  onChoose: () => void;
}) {
  if (item.kind === 'group' && !item.values.length)
    return (
      <p role="presentation" className="px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted">
        {item.label}
      </p>
    );
  const chosen = item.kind === 'group' ? item.values.filter((v) => value.includes(v)).length : item.kind === 'option' && value.includes(item.option.value) ? 1 : 0;
  const all = item.kind === 'group' ? chosen === item.values.length : chosen > 0;
  const problem = item.kind === 'option' ? item.option.unavailable : item.kind === 'custom' ? item.problem : null;
  const hint = problem ?? (item.kind === 'option' ? item.option.hint : undefined);
  return (
    <div
      id={id}
      role="option"
      aria-selected={all}
      aria-disabled={!!problem || undefined}
      aria-label={item.kind === 'group' ? `Todas em ${item.label}` : undefined}
      onMouseMove={active ? undefined : onHover}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onChoose}
      className={clsx('flex items-start gap-2 rounded-md px-2.5 py-1.5', item.kind === 'group' && 'mt-1 text-xs font-medium text-muted', problem ? 'cursor-default opacity-60' : 'cursor-pointer', active && !problem && 'bg-soft')}
    >
      {item.kind === 'custom' ? (
        <Plus className="mt-0.5 size-4 shrink-0 text-muted" />
      ) : multiple ? (
        <span className={clsx('mt-0.5 grid size-4 shrink-0 place-items-center rounded border', chosen ? 'border-brand bg-brand text-brand-fg' : 'border-muted/60')}>
          {all ? <Check className="size-3" strokeWidth={3} /> : chosen > 0 && <Minus className="size-3" strokeWidth={3} />}
        </span>
      ) : (
        <Check className={clsx('mt-0.5 size-4 shrink-0 text-brand', !chosen && 'invisible')} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block wrap-break-word">{item.kind === 'option' ? item.option.label : item.kind === 'custom' ? custom?.action(item.text) : item.label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      {item.kind === 'option' && item.option.count !== undefined && <span className={clsx('shrink-0 text-xs tabular-nums', item.option.count ? 'text-muted' : 'text-muted/50')}>{item.option.count}</span>}
    </div>
  );
}

const fieldTrigger =
  'flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg border border-line bg-bg px-3 text-left text-sm hover:border-muted/60 focus-visible:border-brand disabled:cursor-default disabled:opacity-60';

type Shared = Omit<PickerProps, 'value' | 'onChange' | 'multiple' | 'trigger' | 'anchor' | 'matchWidth'>;

export function Picker({ value, onChange, placeholder = 'Escolher', shown, ...props }: Shared & { value: string; onChange: (value: string) => void; placeholder?: string; shown?: ReactNode }) {
  const current = props.options.find((o) => o.value === value);
  const text = shown ?? current?.label ?? value;
  return (
    <BasePicker
      {...props}
      value={value || current ? [value] : []}
      onChange={(next) => onChange(next[0] ?? '')}
      matchWidth
      trigger={{
        named: !!props.id,
        className: fieldTrigger,
        content: (
          <>
            <span className={clsx('min-w-0 flex-1 truncate', !text && 'text-muted')}>{text || placeholder}</span>
            <ChevronDown className="size-4 shrink-0 text-muted" />
          </>
        ),
      }}
    />
  );
}

export function TokenPicker({ value, onChange, placeholder, tone, ...props }: Shared & { value: string[]; onChange: (value: string[]) => void; placeholder: string; tone?: 'exclude' }) {
  const anchor = '--' + useId().replace(/[^\w-]/g, '');
  const labelOf = (v: string) => props.options.find((o) => o.value === v)?.label ?? v;
  return (
    <div style={{ anchorName: anchor }} className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-line bg-bg p-1 focus-within:border-brand">
      {value.map((v) => (
        <span key={v} className={clsx('inline-flex max-w-full items-center gap-1 rounded-md py-0.5 pr-0.5 pl-2 text-[13px]', tone === 'exclude' ? 'bg-bad/10 text-bad' : 'bg-soft')}>
          <span className="truncate">{labelOf(v)}</span>
          <button type="button" aria-label={`Remover ${labelOf(v)}`} disabled={props.disabled} onClick={() => onChange(value.filter((x) => x !== v))} className="grid size-5 shrink-0 cursor-pointer place-items-center rounded hover:bg-line">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <BasePicker
        {...props}
        value={value}
        onChange={onChange}
        multiple
        matchWidth
        anchor={anchor}
        trigger={{
          named: !!props.id,
          className: 'flex h-7 min-w-24 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13px] text-muted hover:text-fg disabled:cursor-default',
          content: (
            <>
              <span className="min-w-0 flex-1 truncate">{value.length ? 'Adicionar' : placeholder}</span>
              <ChevronDown className="size-4 shrink-0" />
            </>
          ),
        }}
      />
    </div>
  );
}

export function FilterPicker({ value, onChange, ...props }: Shared & { value: string[]; onChange: (value: string[]) => void }) {
  return (
    <BasePicker
      {...props}
      value={value}
      onChange={onChange}
      multiple
      trigger={{
        named: true,
        className: clsx(
          'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-sm whitespace-nowrap hover:bg-soft',
          value.length ? 'border-brand/50 bg-brand/10 font-medium' : 'border-line bg-bg',
        ),
        content: (
          <>
            {props.label}
            {value.length > 0 && <span className="rounded-full bg-brand px-1.5 text-[11px] font-semibold text-brand-fg">{value.length}</span>}
            <ChevronDown className="size-4 text-muted" />
          </>
        ),
      }}
    />
  );
}
