'use client';

import { dateOnlySchema, type FlightOffer, type FlightSearchRequest } from '@hotel/contracts';
import { type QueryClient, useQueries } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import { parseFlightSearch } from '@/features/flights/flight-search-params';
import { flightParty } from '@/features/flights/planner-flights';
import { fetchFlightOffers } from '@/features/flights/use-flight-offers';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';

import { airportMembers, liveDepartureAirports } from './departure-airports';
import type { HolidaySearchDraft } from './holiday-results-query';
import { addNights } from './itinerary';

export type HolidayFlightOffer = FlightOffer & { choiceKey: string };
export type HolidayFlightOffers = ReturnType<typeof useHolidayFlightOffers>;

function searchBlocked(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    (error.status === 429 ||
      error.status === 503 ||
      error.code === 'INTERNAL_ERROR' ||
      error.code === 'FLIGHT_AUTHENTICATION_FAILED')
  );
}

// A regional departure can cover many airports. Limit simultaneous searches
// and stop queued work if the connection is disabled or rate-limited.
export function createFlightSearchQueue(concurrency = 3) {
  if (!Number.isInteger(concurrency) || concurrency < 1)
    throw new RangeError('Flight search concurrency must be a positive integer.');
  let active = 0;
  const waiting: (() => void)[] = [];
  let blocked: ApiError | undefined;
  return {
    async search(criteria: FlightSearchRequest, signal: AbortSignal, client?: QueryClient) {
      if (active === concurrency) await new Promise<void>((resolve) => waiting.push(resolve));
      else active++;
      try {
        signal.throwIfAborted();
        if (blocked) throw blocked;
        return await fetchFlightOffers(criteria, signal, client);
      } catch (error) {
        if (!signal.aborted && searchBlocked(error)) blocked = error;
        throw error;
      } finally {
        const next = waiting.shift();
        if (next) next();
        else active--;
      }
    },
    resume() {
      blocked = undefined;
    },
  };
}

export function useHolidayFlightOffers(
  draft: HolidaySearchDraft,
  destination: string | undefined,
  day: string,
  returnDate?: string,
  requestedCurrency?: FlightSearchRequest['currency'],
) {
  const { currency: siteCurrency } = useSitePreferences();
  const currency = requestedCurrency ?? siteCurrency;
  const eligible = liveDepartureAirports(destination);
  const selected =
    draft.airport === 'ANY'
      ? eligible
      : [draft.airport, ...(draft.additionalAirports ?? [])]
          .flatMap(airportMembers)
          .filter((code) => eligible.includes(code));
  const airportCodes = [...new Set(selected)].join(',');
  const { adults, children, infants } = flightParty(draft.rooms);
  const { nights } = draft;
  const { origins, requests, queue, validationError } = useMemo(() => {
    const origins = airportCodes ? airportCodes.split(',') : [];
    const requests: FlightSearchRequest[] = [];
    let validationError: Error | undefined;
    if (destination && day) {
      if (!origins.length)
        validationError = new Error('Choose a departure airport outside the arrival area.');
      else if (!dateOnlySchema.safeParse(day).success)
        validationError = new Error('Choose a valid departure date.');
      else {
        const parsed = parseFlightSearch(
          {
            origin: origins[0],
            destination,
            departureDate: day,
            returnDate: returnDate ?? addNights(day, nights),
            adults,
            children,
            infants,
          },
          currency,
        );
        if (parsed.success) {
          for (const origin of origins) requests.push({ ...parsed.data, origin });
        } else {
          validationError = new Error(
            parsed.error.issues[0]?.message ?? 'Check your travel dates and party.',
          );
        }
      }
    }
    return { origins, requests, queue: createFlightSearchQueue(), validationError };
  }, [airportCodes, adults, children, infants, nights, returnDate, destination, day, currency]);
  const queries = useQueries({
    queries: requests.map((criteria) => ({
      queryKey: ['flight-search', criteria],
      queryFn: ({ signal, client }: { signal: AbortSignal; client: QueryClient }) =>
        queue.search(criteria, signal, client),
      staleTime: 30_000,
      retry: false,
      refetchOnWindowFocus: false,
    })),
  });

  const [now, setNow] = useState(Date.now);
  const failures: { origin: string; error: Error }[] = [];
  const offers: HolidayFlightOffer[] = [];
  let nextExpiry = Infinity;
  let expired = false;
  for (const [index, query] of queries.entries()) {
    if (query.error) {
      failures.push({ origin: requests[index]!.origin, error: query.error });
    } else if (query.data) {
      const expiry = Date.parse(query.data.expiresAt);
      if (expiry <= now) expired = true;
      else {
        nextExpiry = Math.min(nextExpiry, expiry);
        offers.push(...query.data.offers);
      }
    }
  }
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, nextExpiry - Date.now()));
    return () => clearTimeout(timer);
  }, [nextExpiry]);

  offers.sort(
    (a, b) => a.price.totalAmount - b.price.totalAmount || a.choiceKey.localeCompare(b.choiceKey),
  );
  const searching = queries.some((query) => query.isFetching || query.isPaused);
  const blockingFailure = failures.find((failure) => searchBlocked(failure.error));
  const error =
    validationError ??
    blockingFailure?.error ??
    (!offers.length && !searching ? failures[0]?.error : undefined);
  const mismatch = failures.find(
    (failure) => failure.error instanceof ApiError && failure.error.availableCurrency,
  )?.error;
  return {
    currency,
    offers,
    staging: queries.some((query) => query.data?.environment === 'staging'),
    origins,
    searching,
    loading: searching && !offers.length,
    expired,
    failures,
    error,
    availableCurrency: mismatch instanceof ApiError ? mismatch.availableCurrency : undefined,
    refresh() {
      queue.resume();
      for (const query of queries) {
        const current = query.data && Date.parse(query.data.expiresAt) > Date.now();
        if ((failures.length || expired) && current && !query.error) continue;
        void query.refetch({ cancelRefetch: false });
      }
    },
  };
}
