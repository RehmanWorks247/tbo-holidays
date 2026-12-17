import type { HotelMapPricesRequest } from '@hotel/contracts';
import { useMutation } from '@tanstack/react-query';
import { useMemo } from 'react';

import { useSitePreferences } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';
import { hotelsApi } from '@/services/api/hotels.api';

import { inMapArea, type MapArea, type MapSearch, markerPlaces } from '../utils/hotel-map';
import { useLeadGuest } from './lead-guest';

// A catalogue has no rates. Only an explicit action prices the current anchors.
// Movement, resizes and switching price basis must never start supplier searches.
export function useMapPrices(request?: MapSearch, bounds?: MapArea) {
  const { locale, acceptHotelRateCurrency } = useSitePreferences();
  const { country } = useLeadGuest();
  const search = request?.search;
  const nationality = search?.nationality || country;
  const { checkIn, checkOut, rooms, currency, filters } = search ?? {};
  const scope = JSON.stringify([checkIn, checkOut, rooms, filters?.name, filters?.starRatings]);
  const lookup = useMutation({
    mutationFn: ({ body }: { body: HotelMapPricesRequest; scope: string; bounds: MapArea }) =>
      hotelsApi.mapPrices(body),
    retry: false,
    gcTime: 30_000,
  });
  const enabled = Boolean(request?.catalog && checkIn && checkOut && rooms);
  const current =
    enabled &&
    lookup.variables?.scope === scope &&
    lookup.variables.body.nationality === nationality &&
    lookup.variables.body.currency === currency;
  const availableCurrency =
    current && lookup.error instanceof ApiError ? lookup.error.availableCurrency : undefined;
  const rates = current ? lookup.data : undefined;
  const priced = useMemo(() => {
    if (!rates || !request) return [];
    return markerPlaces(rates.hotels, request, locale).filter((hotel) => inMapArea(hotel, bounds));
  }, [rates, request, locale, bounds]);

  function check(hotelIds: string[], code: string) {
    if (
      !bounds ||
      !hotelIds.length ||
      !checkIn ||
      !checkOut ||
      !rooms ||
      !currency ||
      lookup.isPending
    )
      return;
    // The action explicitly names the returned currency before accepting it.
    if (availableCurrency) acceptHotelRateCurrency(availableCurrency);
    lookup.mutate({
      scope,
      bounds,
      body: {
        hotelIds,
        checkIn,
        checkOut,
        rooms,
        currency: availableCurrency ?? currency,
        nationality: code,
        filters: { name: filters?.name, starRatings: filters?.starRatings },
      },
    });
  }
  return {
    enabled,
    nationality,
    check,
    priced,
    availableCurrency,
    checked: current && lookup.variables?.bounds === bounds && lookup.isSuccess,
    pending: lookup.isPending,
    error: current && lookup.isError,
  };
}
