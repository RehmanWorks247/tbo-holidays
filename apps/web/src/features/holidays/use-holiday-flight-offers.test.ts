import type { FlightSearchRequest } from '@hotel/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchFlightOffers } from '@/features/flights/use-flight-offers';
import { ApiError } from '@/services/api/api-client';

import { createFlightSearchQueue } from './use-holiday-flight-offers';

vi.mock('@/features/flights/use-flight-offers', () => ({ fetchFlightOffers: vi.fn() }));

const response = {
  environment: 'staging' as const,
  offers: [],
  expiresAt: '2030-01-01T09:00:00.000Z',
};
const criteria: FlightSearchRequest = {
  origin: 'LGW',
  destination: 'HRG',
  departureDate: '2030-01-02',
  returnDate: '2030-01-09',
  adults: 2,
  children: 0,
  infants: 0,
  cabinClass: 'economy',
  currency: 'GBP',
};

describe('regional holiday flight search', () => {
  const fetch = vi.mocked(fetchFlightOffers);
  const origins = ['LGW', 'LHR', 'LTN', 'STN', 'LCY', 'SEN'];
  beforeEach(() => fetch.mockReset());

  it.each([
    ['FLIGHT_SUPPLIER_NOT_CONFIGURED', 503],
    ['FLIGHT_AUTHENTICATION_FAILED', 503],
    ['FLIGHT_SUPPLIER_UNAVAILABLE', 503],
    ['FLIGHT_SEARCH_UNAVAILABLE', 503],
    ['INTERNAL_ERROR', 500],
    ['RATE_LIMITED', 429],
  ])('stops queued airports on %s and resumes on explicit retry', async (code, status) => {
    const queue = createFlightSearchQueue();
    const signal = new AbortController().signal;
    const unavailable = new ApiError(code, 'Unavailable', status);
    let stop!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      stop = reject;
    });
    fetch.mockReturnValue(pending);
    const searches = Promise.allSettled(
      origins.map((origin) => queue.search({ ...criteria, origin }, signal)),
    );
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(3);
    stop(unavailable);
    expect(await searches).toEqual(
      origins.map(() => ({ status: 'rejected', reason: unavailable })),
    );
    expect(fetch).toHaveBeenCalledTimes(3);

    queue.resume();
    fetch.mockResolvedValue(response);
    expect(await queue.search(criteria, signal)).toEqual(response);
  });

  it('keeps other airport results when one route fails and skips cancelled searches', async () => {
    const queue = createFlightSearchQueue();
    const cancellation = new AbortController();
    const failure = new ApiError('FLIGHT_SEARCH_UNAVAILABLE', 'Route unavailable', 502);
    fetch.mockRejectedValueOnce(failure).mockResolvedValue(response);
    const searches = Promise.allSettled(
      origins.map((origin) =>
        queue.search(
          { ...criteria, origin },
          origin === 'STN' ? cancellation.signal : new AbortController().signal,
        ),
      ),
    );
    cancellation.abort();
    const results = await searches;
    expect(results[0]).toEqual({ status: 'rejected', reason: failure });
    expect(results[3]).toMatchObject({ status: 'rejected', reason: { name: 'AbortError' } });
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(4);
    expect(fetch.mock.calls.map(([request]) => request.origin)).not.toContain('STN');
  });
});
