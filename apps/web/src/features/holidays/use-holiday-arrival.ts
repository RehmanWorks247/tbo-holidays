'use client';

import type { Hotel } from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { loadAirports } from '@/features/flights/flight-airports';

import { resolveHolidayArrival } from './holiday-arrival-airport';

export function useHolidayArrival(hotel: Hotel | undefined) {
  const directory = useQuery({
    queryKey: ['flight-airports'],
    queryFn: loadAirports,
    enabled: Boolean(hotel),
    staleTime: Infinity,
    retry: false,
  });
  const code = useMemo(
    () => hotel && resolveHolidayArrival(hotel, directory.data ?? []),
    [hotel, directory.data],
  );
  const airportNames = useMemo(
    () => new Map(directory.data?.map((airport) => [airport.code, airport.name] as const)),
    [directory.data],
  );
  return {
    code,
    airportNames,
    loading: directory.isPending,
    error: directory.isError,
    retry: directory.refetch,
  };
}
