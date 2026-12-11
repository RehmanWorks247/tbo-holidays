'use client';

import { useSearchParams } from 'next/navigation';
import { useMemo, useSyncExternalStore } from 'react';

function watchShoppingQuery(refresh: () => void) {
  window.addEventListener('popstate', refresh);
  window.addEventListener('shopping-query-changed', refresh);
  return () => {
    window.removeEventListener('popstate', refresh);
    window.removeEventListener('shopping-query-changed', refresh);
  };
}

const browserQuery = () => window.location.search;

export function useShoppingParams() {
  const params = useSearchParams();
  const query = useSyncExternalStore(
    watchShoppingQuery,
    browserQuery,
    () => '?' + params.toString(),
  );
  return useMemo(() => new URLSearchParams(query), [query]);
}

export function updateShoppingUrl(href: string, replace = false) {
  window.history[replace ? 'replaceState' : 'pushState'](null, '', href);
  window.dispatchEvent(new Event('shopping-query-changed'));
}
