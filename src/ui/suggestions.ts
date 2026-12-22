import { useState } from 'react';
import type { Suggestion, SuggestionKind } from '../service/types.ts';
import { api } from './api.ts';
import { useAppState } from './context.ts';

const FRESH_MS = 10 * 60_000;
const cache = new Map<string, { at: number; values: string[] }>();

type Remote = { values: string[]; loading: boolean; error: string | null; connected: boolean; load: (force?: boolean) => void };

export function useRemoteValues(kind: SuggestionKind, repos: string[] = []): Remote {
  const { github, settings } = useAppState();
  const connected = github.state === 'connected' && !settings.githubDisconnected;
  const key = [kind, ...repos].join(' ');
  const [status, setStatus] = useState<{ key: string; loading: boolean; error: string | null } | null>(null);
  const current = status?.key === key ? status : null;
  const load = (force = false) => {
    const known = cache.get(key);
    if (!connected || current?.loading || (!force && known && Date.now() - known.at < FRESH_MS)) return;
    setStatus({ key, loading: true, error: null });
    api.loadSuggestions(kind, repos).then(
      (values) => {
        cache.set(key, { at: Date.now(), values });
        setStatus({ key, loading: false, error: null });
      },
      (error: Error) => setStatus({ key, loading: false, error: error.message }),
    );
  };
  return { values: cache.get(key)?.values ?? [], loading: !!current?.loading, error: current?.error ?? null, connected, load };
}

export function remoteProps(...sources: Remote[]) {
  return {
    loading: sources.some((s) => s.loading) && 'Buscando no GitHub…',
    error: sources.find((s) => s.error)?.error ?? null,
    onOpen: () => sources.forEach((s) => s.load()),
    onRetry: () => sources.filter((s) => s.error).forEach((s) => s.load(true)),
    note: sources.every((s) => s.connected) ? undefined : 'GitHub desconectado: só aparecem as opções que o app já viu.',
  };
}

export function mergeValues(known: Suggestion[] | undefined, remote: string[]) {
  const seen = new Set<string>();
  return [...(known ?? []).map((k) => k.value), ...remote].filter((value) => {
    const id = value.toLowerCase();
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
