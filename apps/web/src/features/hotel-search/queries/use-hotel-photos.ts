import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { hotelsApi } from '@/services/api/hotels.api';

// Bound detail reads even when someone scrolls rapidly through the catalogue.
const waiting: (() => void)[] = [];
let active = 0;
async function loadGallery(id: string, signal: AbortSignal) {
  if (active >= 3) await new Promise<void>((resolve) => waiting.push(resolve));
  else active++;
  try {
    signal.throwIfAborted();
    return await hotelsApi.details(id, signal);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

// Stop automatic retries during an outage, retaining photos we already displayed.
export function usePhotoFallback() {
  const [failed, setFailed] = useState<string[]>([]);
  const [displayed, setDisplayed] = useState<{ url: string; failures: number }>();
  const exhausted = failed.length - (displayed?.failures ?? 0) >= 4;
  function reject(url: string) {
    setFailed((urls) => (urls.includes(url) ? urls : [...urls, url]));
  }
  function loaded(url: string) {
    setDisplayed({ url, failures: failed.length });
  }
  function usable(urls: string[]) {
    return [...new Set(urls)].filter(
      (url) => !failed.includes(url) && (!exhausted || url === displayed?.url),
    );
  }
  return { usable, loaded, reject, exhausted };
}

export function useHotelPhotos(id: string, supplied: string[], live: boolean) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [allRequested, requestAll] = useState(false);
  const { usable, loaded, reject, exhausted } = usePhotoFallback();
  const previews = usable(supplied);
  const missing = live && !previews.length && !exhausted;
  useEffect(() => {
    const target = container.current;
    if (!target || !missing) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), {
      rootMargin: '300px',
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [missing]);
  // Reuse the same verified detail response when the traveller opens the hotel.
  const details = useQuery({
    queryKey: ['hotel', id],
    queryFn: ({ signal }) => loadGallery(id, signal),
    enabled: (missing && visible) || (live && allRequested && !exhausted),
    staleTime: 300_000,
    retry: false,
  });
  const gallery = details.data?.id === id ? details.data.images : [];

  return {
    container,
    // A list may contain just one thumbnail. Keep it first and append the
    // matching property's full set only after the traveller asks for it.
    images:
      live && (!previews.length || allRequested) ? usable([...supplied, ...gallery]) : previews,
    loadAll: () => requestAll(true),
    loadingMore: allRequested && details.isFetching,
    loading: missing && details.isPending,
    reject,
    loaded,
  };
}
