import { createContext, useContext, useEffect } from 'react';
import type { AppState } from '../service/types.ts';

export const AppContext = createContext<AppState | null>(null);

export function useAppState() {
  const state = useContext(AppContext);
  if (!state) throw Error('AppContext ausente');
  return state;
}

export type Crumb = { label: string; href?: string };
export const CrumbContext = createContext<(crumbs: Crumb[]) => void>(() => undefined);

export function useCrumbs(crumbs: Crumb[]) {
  const set = useContext(CrumbContext);
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    set(crumbs);
    return () => set([]);
  }, [key]);
}
