import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

type Entry = { patch: object; settled: boolean };

const drafts = new Map<string, Entry>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function write(key: string, entry: Entry | undefined) {
  if (!entry || !Object.keys(entry.patch).length) drafts.delete(key);
  else drafts.set(key, entry);
  for (const listener of listeners) listener();
}

function withoutEqual<T extends object>(patch: Partial<T>, saved: T) {
  const next = { ...patch };
  for (const field of Object.keys(next) as (keyof T)[]) if (JSON.stringify(next[field]) === JSON.stringify(saved[field])) delete next[field];
  return next;
}

const unsaved = () => [...drafts].flatMap(([key, entry]) => (entry.settled ? [] : [key])).join(' ');

export function hasUnsavedRound(id: number) {
  return drafts.get('round-' + id)?.settled === false;
}

export function useUnsaved() {
  const keys = useSyncExternalStore(subscribe, unsaved);
  return (prefix: string) => keys !== '' && keys.split(' ').some((key) => key.startsWith(prefix));
}

export function useDraft<T extends object>(key: string, saved: T) {
  const entry = useSyncExternalStore(subscribe, () => drafts.get(key));
  const savedKey = JSON.stringify(saved);
  const patch = entry?.patch as Partial<T> | undefined;
  const value = useMemo(() => ({ ...saved, ...patch }), [savedKey, patch]);
  useEffect(() => {
    const current = drafts.get(key);
    if (current?.settled) write(key, undefined);
    else if (current) write(key, { patch: withoutEqual(current.patch as Partial<T>, saved), settled: false });
  }, [key, savedKey]);
  const update = useCallback(
    (changes: Partial<T>) => write(key, { patch: withoutEqual({ ...(drafts.get(key)?.patch as Partial<T> | undefined), ...changes }, saved), settled: false }),
    [key, savedKey],
  );
  const reset = useCallback(() => write(key, undefined), [key]);
  const settle = useCallback(() => {
    const current = drafts.get(key);
    if (current) write(key, { ...current, settled: true });
  }, [key]);
  return { value, patch: patch ?? ({} as Partial<T>), dirty: !!entry && !entry.settled, update, reset, settle };
}
