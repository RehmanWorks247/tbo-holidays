import { useEffect, useState } from 'react';

import { placesApi, type PlaceSuggestions } from '@/services/api/places.api';

export function useGooglePlaces(query: string, enabled: boolean, sessionToken: string) {
  const [result, setResult] = useState<{
    query: string;
    token?: string;
    data?: PlaceSuggestions;
    failed?: boolean;
  }>({ query: '' });
  useEffect(() => {
    if (!enabled || !sessionToken || query.trim().length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void placesApi.suggestions(query.trim(), sessionToken, controller.signal).then(
        (data) => {
          if (!controller.signal.aborted) setResult({ query, token: sessionToken, data });
        },
        () => {
          if (!controller.signal.aborted) setResult({ query, token: sessionToken, failed: true });
        },
      );
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, enabled, sessionToken]);
  const ready = enabled && result.query === query && result.token === sessionToken;
  return {
    ...(ready ? result : { query }),
    loading: enabled && !!sessionToken && query.trim().length >= 2 && !ready,
  };
}
