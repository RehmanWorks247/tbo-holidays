import type { HotelDestinationsResponse } from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';

import { useHydrated } from '@/lib/use-hydrated';
import { hotelsApi } from '@/services/api/hotels.api';

export function useHotelDestinations(initialData?: HotelDestinationsResponse) {
  const hydrated = useHydrated();
  const query = useQuery({
    queryKey: ['hotel-destinations'],
    initialData,
    queryFn: ({ signal }) => hotelsApi.destinations(signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  // The header can populate the cache while a streamed search form is still hydrating.
  // Its first client render must use the same directory snapshot as its server render.
  return {
    data: hydrated ? query.data : initialData,
    isPending: hydrated ? query.isPending : !initialData,
    error: hydrated ? query.error : null,
    refetch: query.refetch,
  };
}
