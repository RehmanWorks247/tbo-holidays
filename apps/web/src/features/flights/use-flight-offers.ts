import type { FlightOffer, FlightSearchRequest } from '@hotel/contracts';
import { type Query, type QueryClient, skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { flightsApi } from '@/services/api/flights.api';

// A new supplier search issues new offer IDs. Match an unchanged public itinerary
// and fare on reload, then review it using the fresh offer ID from the API.
async function withChoiceKey(offer: FlightOffer) {
  const { offerId, segments, price, isLcc, refundable } = offer;
  if (!globalThis.crypto?.subtle) return { ...offer, choiceKey: offerId };
  // Presentation-only averages must not invalidate a saved itinerary.
  const fare = { segments, price, isLcc, refundable };
  const bytes = new TextEncoder().encode(JSON.stringify(fare));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const choiceKey = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return { ...offer, choiceKey };
}

// A cancelled request can resume with the same ID. Any settled result, identity
// change, new tab or explicit refresh starts a new supplier search session.
const searchSessions = new WeakMap<Query, { updates: number; id: string }>();

function searchSessionId(criteria: FlightSearchRequest, client?: QueryClient) {
  const query = client?.getQueryCache().find({ queryKey: ['flight-search', criteria] });
  if (!query || !globalThis.crypto?.randomUUID) return;
  const updates = query.state.dataUpdateCount + query.state.errorUpdateCount;
  const previous = searchSessions.get(query);
  if (previous?.updates === updates) return previous.id;
  const id = crypto.randomUUID();
  searchSessions.set(query, { updates, id });
  return id;
}

export async function fetchFlightOffers(
  criteria: FlightSearchRequest,
  signal: AbortSignal,
  client?: QueryClient,
) {
  const result = await flightsApi.search(criteria, signal, searchSessionId(criteria, client));
  signal.throwIfAborted();
  return { ...result, offers: await Promise.all(result.offers.map(withChoiceKey)) };
}

export function useFlightOffers(criteria: FlightSearchRequest | null) {
  const query = useQuery({
    queryKey: ['flight-search', criteria],
    queryFn: criteria
      ? ({ signal, client }) => fetchFlightOffers(criteria, signal, client)
      : skipToken,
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
