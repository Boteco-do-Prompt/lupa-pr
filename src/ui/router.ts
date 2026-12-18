import { useCallback, useEffect, useState } from 'react';

export type Route = { path: string[]; params: URLSearchParams };

function parse(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  const [pathPart = '', query = ''] = raw.split('?');
  return { path: pathPart.split('/').filter(Boolean).map(decodeURIComponent), params: new URLSearchParams(query) };
}

export function href(path: (string | number)[], params?: Record<string, string | number | undefined>) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== '') search.set(k, String(v));
  const query = search.toString();
  return '#/' + path.map((p) => encodeURIComponent(String(p))).join('/') + (query ? '?' + query : '');
}

export function go(path: (string | number)[], params?: Record<string, string | number | undefined>) {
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
  const set = useCallback(
    (patch: Record<string, string | number | undefined>) => {
      const params = new URLSearchParams(route.params);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === '') params.delete(prefix + k);
        else params.set(prefix + k, String(v));
      }
      const query = params.toString();
      const next = '#/' + route.path.map(encodeURIComponent).join('/') + (query ? '?' + query : '');
      window.history.replaceState(null, '', next);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    },
    [route, prefix],
  );
  return { get, set };
}
