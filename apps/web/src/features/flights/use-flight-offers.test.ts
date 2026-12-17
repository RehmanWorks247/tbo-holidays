import { flightSearchQuerySchema, type FlightSearchRequest } from '@hotel/contracts';
import { QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';

import { flightsApi } from '@/services/api/flights.api';

import { fetchFlightOffers } from './use-flight-offers';

const criteria: FlightSearchRequest = {
  origin: 'LGW',
  destination: 'HRG',
  departureDate: '2100-02-04',
  adults: 2,
  children: 1,
  infants: 0,
  cabinClass: 'economy',
  currency: 'GBP',
};
const result = { environment: 'staging' as const, offers: [], expiresAt: '2100-02-04T00:00:00Z' };

it('resumes a cancelled search but rotates the session on refresh and in other query clients', async ({
  onTestFinished,
}) => {
  const search = vi.spyOn(flightsApi, 'search').mockResolvedValue(result);
  onTestFinished(() => search.mockRestore());
  const queryKey = ['flight-search', criteria];
  const client = new QueryClient();
  const run = (cache = client) =>
    cache.fetchQuery({
      queryKey,
      queryFn: ({ signal, client }) => fetchFlightOffers(criteria, signal, client),
    });
  const interrupted = Promise.withResolvers<typeof result>();
  search.mockReturnValueOnce(interrupted.promise);
  const pending = run();
  await client.cancelQueries({ queryKey });
  interrupted.resolve(result);
  await expect(pending).rejects.toThrow();
  await run();
  await run();
  await run(new QueryClient());
  const sessions = search.mock.calls.map(
    ([, , searchSessionId]) => flightSearchQuerySchema.parse({ searchSessionId }).searchSessionId,
  );
  expect(sessions[0]).toBeDefined();
  expect(sessions[0]).toEqual(sessions[1]);
  expect(new Set(sessions).size).toBe(3);
});
