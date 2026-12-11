import type { FlightOffer, FlightSearchRequest } from '@hotel/contracts';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { flightsApi } from '@/services/api/flights.api';

// A new supplier search issues new offer IDs. Match an unchanged public itinerary
// and fare on reload, then review it using the fresh offer ID from the API.
async function withChoiceKey(offer: FlightOffer) {
  const { offerId, ...fare } = offer;
  if (!globalThis.crypto?.subtle) return { ...offer, choiceKey: offerId };
  const bytes = new TextEncoder().encode(JSON.stringify(fare));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const choiceKey = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return { ...offer, choiceKey };
}

export async function fetchFlightOffers(criteria: FlightSearchRequest, signal: AbortSignal) {
  const result = await flightsApi.search(criteria, signal);
  return { ...result, offers: await Promise.all(result.offers.map(withChoiceKey)) };
}

export function useFlightOffers(criteria: FlightSearchRequest | null) {
  const query = useQuery({
    queryKey: ['flight-search', criteria],
    queryFn: criteria ? ({ signal }) => fetchFlightOffers(criteria, signal) : skipToken,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const expiresAt = query.data?.expiresAt;
  const [expiredTimestamp, setExpiredTimestamp] = useState('');
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(
      () => setExpiredTimestamp(expiresAt),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return { query, expired: Boolean(expiresAt && expiresAt === expiredTimestamp) };
}
