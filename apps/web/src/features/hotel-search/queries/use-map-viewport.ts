import type { HotelCatalogMapQuery } from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { hotelsApi } from '@/services/api/hotels.api';

import type { MapArea } from '../utils/hotel-map';

// Match the exact settled viewport. Padding a query would inflate its counts,
// and rounding it to tile boundaries can include hotels beyond the screen.
export function useMapViewport(catalog?: HotelCatalogMapQuery, bounds?: MapArea) {
  const [settled, setSettled] = useState<MapArea>();
  useEffect(() => {
    if (!bounds) return;
    const timer = window.setTimeout(() => setSettled(bounds), 230);
    return () => window.clearTimeout(timer);
  }, [bounds]);
  const active = Boolean(catalog && bounds);
  const filterKey = JSON.stringify(catalog);
  const query = useQuery({
    queryKey: ['hotel-map-area', filterKey, active ? settled : undefined],
    enabled: active && Boolean(settled) && settled === bounds,
    queryFn: ({ signal }) => hotelsApi.catalogMap({ ...catalog!, ...settled }, signal),
    staleTime: 30_000,
    gcTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    placeholderData: (previous, query) => (query?.queryKey[1] === filterKey ? previous : undefined),
  });
  return {
    data: active ? query.data : undefined,
    loading: active && (bounds !== settled || query.isFetching || query.isPlaceholderData),
    failed: active && settled === bounds && query.isError,
    retry: query.refetch,
  };
}
