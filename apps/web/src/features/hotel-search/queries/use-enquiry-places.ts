import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { placesApi } from '@/services/api/places.api';

export function useEnquiryPlaces(text: string, enabled: boolean) {
  const query = text.trim().slice(0, 80);
  const [settled, setSettled] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const searchable = enabled && query.length !== 1;
  const current = query === settled && searchable;
  const result = useQuery({
    queryKey: ['enquiry-places', settled],
    queryFn: ({ signal }) => placesApi.enquiryPlaces(settled, signal),
    enabled: current,
    staleTime: 60 * 60_000,
    retry: false,
  });
  return {
    data: current ? result.data : undefined,
    error: current ? result.error : null,
    loading: searchable && (!current || result.isFetching),
  };
}
