import { cva, type VariantProps } from 'class-variance-authority';
import clsx from 'clsx';
import { Check as CheckIcon, Copy, MoreHorizontal, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ComponentType, type KeyboardEvent, type ReactNode } from 'react';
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
      },
      size: { sm: 'h-8 px-3 text-[13px]', md: 'h-9 px-4 text-sm' },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export function Button({ className, variant, size, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonStyle>) {
  return <button type="button" className={clsx(buttonStyle({ variant, size }), className)} {...props} />;
}

const badgeStyle = cva('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', {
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

export function Switch({ checked, onChange, label, id }: { checked: boolean; onChange: (value: boolean) => void; label: string; id?: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={clsx('relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors', checked ? 'bg-brand' : 'bg-muted/40')}
    >
      <span className={clsx('absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform', checked && 'translate-x-5')} />
    </button>
  );
}

export const inputBase = 'h-9 rounded-lg border border-line bg-bg px-3 text-sm placeholder:text-muted focus:border-brand focus:outline-none';
export const inputClass = inputBase + ' w-full';
export const textareaClass = 'w-full rounded-lg border border-line bg-bg px-3 py-2 font-mono text-[13px] placeholder:text-muted focus:border-brand focus:outline-none';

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
      {children}
    </div>
  );
}

export function Modal({ open, title, children, footer, onClose, wide }: { open: boolean; title: string; children: ReactNode; footer?: ReactNode; onClose: () => void; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={clsx('m-auto max-h-[85vh] rounded-xl border border-line bg-card p-0 text-fg backdrop:bg-black/50', wide ? 'w-[min(760px,94vw)]' : 'w-[min(480px,92vw)]')}
    >
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <h2 className="border-b border-line px-6 py-4 text-base font-semibold">{title}</h2>
          <div className="flex-1 overflow-y-auto px-6 py-4 text-sm">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line px-6 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

export function Section({ title, description, children, actions }: { title: string; description?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{title}</h2>
          {description && <p className="text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </Card>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold">{title}</h1>
        {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, tone, onClick }: { label: string; value: ReactNode; tone?: 'ok' | 'bad' | 'warn' | 'brand'; onClick?: () => void }) {
  const color = tone === 'ok' ? 'text-ok' : tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : tone === 'brand' ? 'text-brand' : '';
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick} className={clsx('rounded-xl border border-line bg-card px-4 py-3 text-left', onClick && 'cursor-pointer hover:bg-soft')}>
      <p className="text-xs text-muted">{label}</p>
      <p className={clsx('mt-1 text-2xl font-semibold', color)}>{value}</p>
    </Tag>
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
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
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

export function useBusy() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const run = (action: () => Promise<unknown>, success?: string) => {
    setBusy(true);
    setMessage(null);
    return action()
      .then(() => success && setMessage({ text: success, error: false }))
      .catch((e: Error) => setMessage({ text: e.message, error: true }))
      .finally(() => setBusy(false));
  };
  const note = message ? <p className={clsx('text-sm', message.error ? 'text-bad' : 'text-muted')}>{message.text}</p> : null;
  return { busy, run, note, setMessage };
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
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(480px,90vw)] rounded-xl border border-line bg-card p-0 text-fg backdrop:bg-black/50"
    >
      <div className="flex flex-col gap-4 p-6">
        <h2 className="text-base font-semibold">{title}</h2>
        <div className="text-sm text-muted">{children}</div>
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>Cancelar</Button>
          <Button variant={danger ? 'danger' : 'primary'} disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; count?: number }[]; label: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (index: number) => {
    const next = (index + tabs.length) % tabs.length;
    onChange(tabs[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 border-b border-line">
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
            }}
            className={clsx(
              '-mb-px flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium transition-colors',
              selected ? 'border-brand text-fg' : 'border-transparent text-muted hover:text-fg',
            )}
          >
            {t.label}
            {t.count !== undefined && <span className={clsx('rounded-full px-1.5 text-xs', selected ? 'bg-brand/15 text-brand' : 'bg-soft text-muted')}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export type MenuItem = { label: string; icon?: ComponentType<{ className?: string }>; onSelect: () => void; disabled?: boolean; danger?: boolean; hint?: string } | 'separator';

const MENU_GAP = 4;
const VIEWPORT_MARGIN = 8;

export function Menu({ label, items, trigger, className, size = 'md' }: { label: string; items: MenuItem[]; trigger?: ReactNode; className?: string; size?: 'sm' | 'md' }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const anchor = button.current.getBoundingClientRect();
    const box = menu.current.getBoundingClientRect();
    const fitsBelow = anchor.bottom + MENU_GAP + box.height <= window.innerHeight - VIEWPORT_MARGIN;
    setPosition({
      top: fitsBelow ? anchor.bottom + MENU_GAP : Math.max(VIEWPORT_MARGIN, anchor.top - MENU_GAP - box.height),
      left: Math.max(VIEWPORT_MARGIN, Math.min(anchor.right - box.width, window.innerWidth - box.width - VIEWPORT_MARGIN)),
    });
    menu.current.querySelector<HTMLButtonElement>('[role=menuitem]:not([disabled])')?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (menu.current?.contains(target) || button.current?.contains(target)) return;
      setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener('mousedown', outside);
    document.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const entries = [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not([disabled])') ?? [])];
    const index = entries.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
      entries[(next + entries.length) % entries.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      entries[event.key === 'Home' ? 0 : entries.length - 1]?.focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      setOpen(false);
      button.current?.focus();
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setPosition(null);
          setOpen(!open);
        }}
        className={clsx(trigger ? buttonStyle({ variant: 'secondary', size }) : 'grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-soft hover:text-fg', className)}
      >
        {trigger ?? <MoreHorizontal className="size-4" />}
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
          onClick={(event) => event.stopPropagation()}
          style={{ top: position?.top ?? -9999, left: position?.left ?? -9999 }}
          className="fixed z-50 max-h-[70vh] min-w-56 overflow-y-auto rounded-lg border border-line bg-card p-1 text-sm shadow-lg"
        >
          {items.map((item, index) =>
            item === 'separator' ? (
              <div key={'sep-' + index} role="separator" className="my-1 border-t border-line" />
            ) : (
              <button
                key={item.label}
                role="menuitem"
                type="button"
                disabled={item.disabled}
                title={item.hint}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={clsx(
                  'flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-soft focus:bg-soft focus:outline-none disabled:cursor-default disabled:opacity-50',
                  item.danger && 'text-bad',
                )}
              >
                {item.icon && <item.icon className="size-4 shrink-0" />}
                <span className="flex-1">{item.label}</span>
              </button>
            ),
          )}
        </div>
      )}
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
  if (!failed.length) return results.length === 1 ? results[0]!.message : `${verb}: ${ok} PR(s).`;
  const reasons = failed.slice(0, 3).map((r) => `${r.key}: ${r.message}`).join('; ');
  return `${ok} de ${results.length} PR(s) ${verb.toLowerCase()}. Não foi possível em ${failed.length}: ${reasons}${failed.length > 3 ? '…' : ''}`;
}
