import { useCallback, useEffect, useState } from 'react';

export type Route = { path: string[]; params: URLSearchParams };
export type ParamValue = string | number | string[] | undefined;

const LEGACY_PAGES: Record<string, string> = { discovery: 'automation', rules: 'automation' };
const LEGACY_PARAMS: Record<string, string> = { rules: 'tab=rules' };

function parse(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const [pathPart = '', query = ''] = raw.split('?');
  const path = pathPart.split('/').filter(Boolean).map(decodeURIComponent);
  const legacy = path[0] ? LEGACY_PAGES[path[0]] : undefined;
  if (legacy) return { path: [legacy], params: new URLSearchParams(LEGACY_PARAMS[path[0]!] ?? '') };
  return { path, params: new URLSearchParams(query) };
}

function write(params: URLSearchParams, key: string, value: ParamValue) {
  params.delete(key);
  for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined && item !== '') params.append(key, String(item));
}

export function href(path: (string | number)[], params?: Record<string, ParamValue>) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) write(search, k, v);
  const query = search.toString();
  return '#/' + path.map((p) => encodeURIComponent(String(p))).join('/') + (query ? '?' + query : '');
}

export function go(path: (string | number)[], params?: Record<string, ParamValue>) {
  window.location.hash = href(path, params);
}

export function useRoute() {
  const [route, setRoute] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const update = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return route;
}

export function useParams(prefix = '') {
  const route = useRoute();
  const get = useCallback((key: string) => route.params.get(prefix + key) ?? '', [route, prefix]);
  const getAll = useCallback((key: string) => route.params.getAll(prefix + key).filter(Boolean), [route, prefix]);
  const set = useCallback(
    (patch: Record<string, ParamValue>) => {
      const params = new URLSearchParams(route.params);
      for (const [k, v] of Object.entries(patch)) write(params, prefix + k, v);
      const query = params.toString();
      const next = '#/' + route.path.map(encodeURIComponent).join('/') + (query ? '?' + query : '');
      window.history.replaceState(null, '', next);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    },
    [route, prefix],
  );
  return { get, getAll, set };
}
