import { cva, type VariantProps } from 'class-variance-authority';
import clsx from 'clsx';
import { Check as CheckIcon, ChevronRight, Copy, Loader2, MoreHorizontal, RefreshCw, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
import { api } from './api.ts';

const buttonStyle = cva(
  'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 cursor-pointer whitespace-nowrap',
  {
    variants: {
      variant: {
        primary: 'bg-brand text-brand-fg hover:opacity-90',
        secondary: 'border border-line bg-card hover:bg-soft',
        ghost: 'hover:bg-soft text-muted hover:text-fg',
        danger: 'border border-bad/40 text-bad hover:bg-bad/10',
        destructive: 'bg-bad text-card hover:opacity-90',
      },
      size: { sm: 'h-8 px-3 text-[13px]', md: 'h-9 px-4 text-sm' },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export function Button({ className, variant, size, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonStyle>) {
  return <button type="button" className={clsx(buttonStyle({ variant, size }), className)} {...props} />;
}

const badgeStyle = cva('inline-flex items-center gap-1 align-middle rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', {
  variants: {
    tone: {
      neutral: 'bg-soft text-muted',
      ok: 'bg-ok/15 text-ok',
      warn: 'bg-warn/15 text-warn',
      bad: 'bg-bad/15 text-bad',
      brand: 'bg-brand/15 text-brand',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export type Tone = NonNullable<VariantProps<typeof badgeStyle>['tone']>;

export function Badge({ tone, children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={clsx(badgeStyle({ tone }), className)}>{children}</span>;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={clsx('rounded-xl border border-line bg-card', className)}>{children}</section>;
}

export function Switch({ checked, onChange, label, id, disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; id?: string; disabled?: boolean }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx('relative block h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-default disabled:opacity-50', checked ? 'bg-brand' : 'bg-muted/40')}
    >
      <span className={clsx('absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform', checked && 'translate-x-5')} />
    </button>
  );
}

export const inputBase = 'h-9 rounded-lg border border-line bg-bg px-3 text-sm placeholder:text-muted focus:border-brand';
export const inputClass = inputBase + ' w-full';
const textareaBase = 'w-full rounded-lg border border-line bg-bg px-3 py-2 placeholder:text-muted focus:border-brand';
export const textareaClass = textareaBase + ' text-sm';
export const codeAreaClass = textareaBase + ' font-mono text-[13px]';

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Row({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {description && <p className="text-xs text-muted">{description}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-4">{children}</div>
    </div>
  );
}

export function Modal({ open, title, children, footer, onClose, wide }: { open: boolean; title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      className={clsx('m-auto max-h-[85vh] flex-col overflow-hidden rounded-xl border border-line bg-card p-0 text-fg backdrop:bg-black/50 open:flex', wide ? 'w-[min(760px,94vw)]' : 'w-[min(480px,92vw)]')}
    >
      {open && (
        <>
          <div className="flex shrink-0 items-center gap-3 border-b border-line py-3 pr-3 pl-6">
            <h2 id={titleId} className="min-w-0 flex-1 text-base font-semibold">
              {title}
            </h2>
            <button type="button" aria-label="Fechar" onClick={onClose} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted hover:bg-soft hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 text-sm">{children}</div>
          {footer && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-3">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

export function Section({ title, description, children, actions }: { title: string; description?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{title}</h2>
          {description && <p className="text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      {children && <div className="@container mt-4 flex flex-col gap-4">{children}</div>}
    </Card>
  );
}

const panelTone: Record<Tone, string> = {
  neutral: 'border-line bg-card',
  ok: 'border-line bg-card',
  warn: 'border-warn/40 bg-[color-mix(in_srgb,var(--warn)_6%,var(--card))]',
  bad: 'border-bad/40 bg-[color-mix(in_srgb,var(--bad)_6%,var(--card))]',
  brand: 'border-brand/40 bg-[color-mix(in_srgb,var(--brand)_6%,var(--card))]',
};

export function StatusPanel({ tone, icon, title, badge, children, note, actions }: { tone: Tone; icon?: ReactNode; title: ReactNode; badge?: ReactNode; children?: ReactNode; note?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={clsx('flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border p-5', panelTone[tone])}>
      <div className="flex min-w-64 flex-1 items-center gap-4">
        {icon}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="text-base font-semibold wrap-break-word">{title}</h2>
            {badge}
          </div>
          {children && <div className="mt-0.5 max-w-[80ch] text-sm text-muted">{children}</div>}
          {note && <div className="mt-2">{note}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <div className="min-w-64 flex-1">
        <h1 className="text-xl font-semibold">{title}</h1>
        {description && <p className="mt-0.5 max-w-[80ch] text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export type Fact = { label: string; value: ReactNode; title?: string } | false | null | undefined;

export function Facts({ items, className }: { items: Fact[]; className?: string }) {
  return (
    <dl className={clsx('grid grid-cols-[minmax(6.5rem,auto)_1fr] gap-x-4 gap-y-1.5 text-sm', className)}>
      {items
        .filter((f) => !!f)
        .map((f) => (
          <div key={f.label} className="contents">
            <dt className="text-muted">{f.label}</dt>
            <dd className="min-w-0 wrap-break-word" title={f.title}>
              {f.value}
            </dd>
          </div>
        ))}
    </dl>
  );
}

export function Disclosure({ title, summary, children, open, className }: { title: ReactNode; summary?: ReactNode; children: ReactNode; open?: boolean; className?: string }) {
  return (
    <details open={open} className={clsx('group', className)}>
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg text-sm font-medium select-none hover:text-brand [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
        <span className="shrink-0">{title}</span>
        {summary && <span className="min-w-0 flex-1 truncate font-normal text-muted">{summary}</span>}
      </summary>
      <div className="pt-3 pl-6">{children}</div>
    </details>
  );
}

export function Loading({ label = 'Carregando…' }: { label?: string }) {
  return (
    <p role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-muted">
      <Loader2 className="size-4 animate-spin" />
      {label}
    </p>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-6 text-sm">
      <p className="min-w-0 flex-1 text-bad">Não foi possível carregar: {message}</p>
      <Button size="sm" onClick={onRetry}>
        <RefreshCw className="size-4" />
        Tentar de novo
      </Button>
    </div>
  );
}

export function NumberField({
  value,
  onChange,
  min,
  max,
  unit,
  id,
  label,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  unit?: string;
  id?: string;
  label?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = (raw: string) => {
    const parsed = Math.round(Number(raw));
    const next = raw.trim() && Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : value;
    setText(String(next));
    if (next !== value) onChange(next);
  };
  return (
    <span className="inline-flex shrink-0 items-center gap-2 text-sm">
      <input
        id={id}
        type="number"
        inputMode="numeric"
        aria-label={label}
        disabled={disabled}
        min={min}
        max={max}
        className={clsx(inputBase, 'w-24 text-right tabular-nums disabled:opacity-50')}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const next = Number(e.target.value);
          if (e.target.value && Number.isInteger(next) && next >= min && next <= max) onChange(next);
        }}
        onBlur={(e) => commit(e.target.value)}
      />
      {unit && <span className="text-muted">{unit}</span>}
    </span>
  );
}

export function SaveBar({ dirty, busy, note, onSave, onReset, label = 'Alterações não salvas' }: { dirty: boolean; busy: boolean; note?: ReactNode; onSave: () => void; onReset: () => void; label?: string }) {
  if (!dirty && !note) return null;
  return (
    <div className="sticky bottom-0 z-10 -mx-6 -mb-6 flex flex-wrap items-center gap-3 border-t border-line bg-card px-6 py-3 shadow-[0_-4px_12px_rgb(0_0_0/0.08)]">
      <div className="min-w-0 flex-1 text-sm">{note ?? <span className="font-medium">{label}</span>}</div>
      {dirty && (
        <>
          <Button disabled={busy} onClick={onReset}>
            Descartar
          </Button>
          <Button variant="primary" disabled={busy} onClick={onSave}>
            Salvar
          </Button>
        </>
      )}
    </div>
  );
}

export function Select<T extends string>({ value, onChange, options, id, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; id?: string; label?: string }) {
  return (
    <select id={id} aria-label={label} className={inputClass} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Choice<T extends string>({ label, value, onChange, options, columns }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; description: ReactNode }[]; columns?: boolean }) {
  const name = useId();
  return (
    <fieldset className="@container">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className={clsx('grid gap-2', columns && '@2xl:auto-cols-fr @2xl:grid-flow-col')}>
        {options.map((o) => (
          <label
            key={o.value}
            className={clsx(
              'flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand',
              value === o.value ? 'border-brand bg-[color-mix(in_srgb,var(--brand)_6%,var(--card))]' : 'border-line bg-card hover:bg-soft',
            )}
          >
            <input type="radio" name={name} className="mt-0.5 size-4 shrink-0 accent-[var(--brand)] outline-none" checked={value === o.value} onChange={() => onChange(o.value)} />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{o.label}</span>
              <span className="block text-xs text-muted">{o.description}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const parseLines = (text: string) => [...new Set(text.split('\n').map((x) => x.trim()).filter(Boolean))];

export function LinesField({ value, onChange, id, rows = 4, placeholder }: { value: string[]; onChange: (value: string[]) => void; id?: string; rows?: number; placeholder?: string }) {
  const [text, setText] = useState(() => value.join('\n'));
  const joined = value.join('\n');
  useEffect(() => {
    if (parseLines(text).join('\n') !== joined) setText(joined);
  }, [joined]);
  return (
    <textarea
      id={id}
      className={codeAreaClass}
      rows={rows}
      spellCheck={false}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseLines(e.target.value));
      }}
    />
  );
}

export function Check({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--brand)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

const COPY_FEEDBACK_MS = 2_000;

export function CopyButton({
  text,
  children,
  copied = 'Copiado',
  size,
  variant,
  title,
  disabled,
}: {
  text: string;
  children: ReactNode;
  copied?: ReactNode;
  size?: 'sm' | 'md';
  variant?: VariantProps<typeof buttonStyle>['variant'];
  title?: string;
  disabled?: boolean;
}) {
  const [state, setState] = useState<{ kind: 'idle' | 'copied' | 'failed'; error?: string }>({ kind: 'idle' });
  useEffect(() => {
    if (state.kind === 'idle') return;
    const timer = setTimeout(() => setState({ kind: 'idle' }), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = () =>
    api.copyText(text).then(
      () => setState({ kind: 'copied' }),
      (e: Error) => setState({ kind: 'failed', error: e.message }),
    );
  const Icon = state.kind === 'copied' ? CheckIcon : state.kind === 'failed' ? X : Copy;
  return (
    <Button size={size} variant={variant} disabled={disabled} title={state.kind === 'failed' ? state.error : title} onClick={copy}>
      <Icon className={clsx('size-4', state.kind === 'copied' && 'text-ok', state.kind === 'failed' && 'text-bad')} />
      {state.kind === 'copied' ? copied : state.kind === 'failed' ? 'Não foi possível copiar' : children}
      <span className="sr-only" aria-live="polite">
        {state.kind === 'copied' ? 'Copiado para a área de transferência.' : state.kind === 'failed' ? `Não foi possível copiar: ${state.error}` : ''}
      </span>
    </Button>
  );
}

const SUCCESS_NOTE_MS = 6000;

export function useBusy() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(() => {
    if (!message || message.error) return;
    const timer = setTimeout(() => setMessage(null), SUCCESS_NOTE_MS);
    return () => clearTimeout(timer);
  }, [message]);
  const run = (action: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    setMessage(null);
    return action()
      .then(() => success && setMessage({ text: success, error: false }))
      .catch((e: Error) => setMessage({ text: e.message, error: true }))
      .finally(() => setBusy(false));
  };
  const note = message ? (
    <p role={message.error ? 'alert' : 'status'} className={clsx('text-sm', message.error ? 'text-bad' : 'text-muted')}>
      {message.text}
    </p>
  ) : null;
  return { busy, run, note, failed: !!message?.error, setMessage };
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (e: Error) => alive && setState((s) => ({ ...s, error: e.message, loading: false })),
    );
    return () => {
      alive = false;
    };
  }, [...deps, attempt]);
  return { ...state, reload: () => setAttempt((n) => n + 1) };
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
  danger,
  confirmDisabled,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  danger?: boolean;
  confirmDisabled?: boolean;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>Voltar</Button>
          <Button variant={danger ? 'destructive' : 'primary'} disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-muted">{children}</div>
    </Modal>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; count?: number; dirty?: boolean }[]; label: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (index: number) => {
    const next = (index + tabs.length) % tabs.length;
    onChange(tabs[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t, i) => {
        const selected = t.value === value;
        return (
          <button
            key={t.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            type="button"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') move(i + 1);
              if (e.key === 'ArrowLeft') move(i - 1);
              if (e.key === 'Home') move(0);
              if (e.key === 'End') move(tabs.length - 1);
            }}
            className={clsx(
              'flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors',
              selected ? 'border-brand text-fg' : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {t.label}
            {t.count !== undefined && <span className={clsx('rounded-full px-1.5 text-xs', selected ? 'bg-brand/15 text-brand' : 'bg-soft text-muted')}>{t.count}</span>}
            {t.dirty && <span role="img" aria-label="alterações não salvas" title="Alterações não salvas" className="size-2 rounded-full bg-warn" />}
          </button>
        );
      })}
    </div>
  );
}

export type MenuItem = { label: string; icon?: ComponentType<{ className?: string }>; onSelect: () => void; disabled?: boolean; danger?: boolean; hint?: string } | 'separator';

export function Menu({ label, items, trigger, className, size = 'md' }: { label: string; items: MenuItem[]; trigger?: ReactNode; className?: string; size?: 'sm' | 'md' }) {
  const id = useId();
  const anchor = '--' + id.replace(/[^\w-]/g, '');
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const entries = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not([aria-disabled])') ?? [])];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = entries();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    const targets: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 };
    const next = targets[event.key];
    if (next !== undefined) {
      event.preventDefault();
      list[(next + list.length) % list.length]?.focus();
    } else if (event.key === 'Tab') menu.current?.hidePopover();
  };

  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        popoverTarget={id}
        style={{ anchorName: anchor }}
        className={clsx(trigger ? buttonStyle({ variant: 'secondary', size }) : 'grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-soft hover:text-fg', className)}
      >
        {trigger ?? <MoreHorizontal className="size-4" />}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        style={{ positionAnchor: anchor }}
        className="anchored anchored-end w-max max-w-80 min-w-56 overflow-y-auto rounded-lg border border-line bg-card p-1 text-sm text-fg shadow-lg"
        onKeyDown={onKeyDown}
        onBeforeToggle={(e) => e.newState === 'open' && setOpen(true)}
        onToggle={(e) => {
          if (e.newState === 'open') entries()[0]?.focus({ preventScroll: true });
          else setOpen(false);
        }}
      >
        {open &&
          items.map((item, index) =>
            item === 'separator' ? (
              <div key={'sep-' + index} role="separator" className="my-1 border-t border-line" />
            ) : (
              <button
                key={item.label}
                role="menuitem"
                type="button"
                tabIndex={-1}
                aria-disabled={item.disabled || undefined}
                title={item.disabled ? undefined : item.hint}
                onClick={() => {
                  if (item.disabled) return;
                  menu.current?.hidePopover();
                  item.onSelect();
                }}
                className={clsx(
                  'flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left -outline-offset-2',
                  item.disabled ? 'cursor-default text-muted' : 'cursor-pointer hover:bg-soft focus:bg-soft',
                  item.danger && !item.disabled && 'text-bad',
                )}
              >
                {item.icon && <item.icon className={clsx('mt-0.5 size-4 shrink-0', item.disabled && 'opacity-50')} />}
                <span className="min-w-0 flex-1">
                  {item.label}
                  {item.disabled && item.hint && <span className="block text-xs">{item.hint}</span>}
                </span>
              </button>
            ),
          )}
      </div>
    </>
  );
}

export function Notice({ tone = 'neutral', icon, title, children, action }: { tone?: Tone; icon?: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const border = tone === 'bad' ? 'border-bad/40' : tone === 'warn' ? 'border-warn/40' : tone === 'ok' ? 'border-ok/40' : tone === 'brand' ? 'border-brand/40' : 'border-line';
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={clsx('flex items-start gap-3 rounded-xl border bg-card px-4 py-3', border)}>
      {icon && <div className="mt-0.5 shrink-0 text-muted">{icon}</div>}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        {children && <div className="text-sm text-muted">{children}</div>}
      </div>
      {action}
    </div>
  );
}

export function summarizeResults(results: { ok: boolean; message: string; key: string }[], verb: string) {
  const ok = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  if (!failed.length) return results.length === 1 ? results[0]!.message : `${verb}: ${ok} PRs.`;
  const reasons = failed.slice(0, 3).map((r) => `${r.key}: ${r.message}`).join('; ');
  return `${ok} de ${results.length} ${results.length === 1 ? 'PR' : 'PRs'} ${verb.toLowerCase()}. Não foi possível em ${failed.length}: ${reasons}${failed.length > 3 ? '…' : ''}`;
}
