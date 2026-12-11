import { afterEach, describe, expect, it, vi } from 'vitest';

import { bookingsApi } from './bookings.api';
import { favoritesApi } from './favorites.api';
import { placesApi } from './places.api';

function respond(data: unknown) {
  return new Response(JSON.stringify({ data, requestId: 'test-request' }));
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('owned customer workflows', () => {
  it('uses authenticated idempotent favorite writes and returns validated hotel identity', async () => {
    const fetch = vi.fn().mockResolvedValue(
      respond({
        id: '33a66555-0997-42c8-9087-08bcf0e5bd34',
        hotel: { id: '12345', name: 'Hotel', images: [], facilities: [] },
        savedAt: '2030-01-01T00:00:00Z',
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const saved = await favoritesApi.save('12345', 'session');
    expect(saved.hotel.id).toBe('12345');
    const options = fetch.mock.calls[0]![1] as RequestInit;
    expect(options.method).toBe('PUT');
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer session');
    expect(options.body).toBeUndefined();
  });
  it('sends booking filters and pagination to the server rather than filtering one loaded page', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(respond({ items: [], total: 250, page: 3, pageSize: 12 }));
    vi.stubGlobal('fetch', fetch);
    const result = await bookingsApi.list('session', undefined, 'past', 3);
    const url = new URL(fetch.mock.calls[0]![0] as string);
    expect(url.searchParams.get('view')).toBe('past');
    expect(url.searchParams.get('page')).toBe('3');
    expect(result.total).toBe(250);
  });
  it('rejects malformed favorite membership instead of treating arbitrary server data as owned saves', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond({ hotelIds: [123] })));
    await expect(favoritesApi.ids('session')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('carries one Google session token from suggestions to selection and validates the resolved destination', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        respond({
          enabled: true,
          items: [
            { placeId: 'google-city', label: 'Dubai', secondaryText: 'United Arab Emirates' },
          ],
        }),
      )
      .mockResolvedValueOnce(respond({ destination: '115936', label: 'Dubai' }));
    vi.stubGlobal('fetch', fetch);
    await placesApi.suggestions('Dubai & coast', 'test-session');
    const result = await placesApi.resolve('google-city', 'test-session');
    expect(new URL(fetch.mock.calls[0]![0] as string).searchParams.get('sessionToken')).toBe(
      'test-session',
    );
    const options = fetch.mock.calls[1]![1] as RequestInit;
    expect(JSON.parse(String(options.body))).toEqual({
      placeId: 'google-city',
      sessionToken: 'test-session',
    });
    expect(result.destination).toBe('115936');
  });
  it('requests an enquiry preference when a real Google property has no supplier ID', async () => {
    const fetch = vi.fn().mockResolvedValue(
      respond({
        destination: 'London',
        label: 'The Savoy',
        cityName: 'London',
        hotelName: 'The Savoy',
        countryCode: 'GB',
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const result = await placesApi.resolve('google-property', 'test-session', undefined, true);
    expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toMatchObject({ allowEnquiry: true });
    expect(result.hotelId).toBeUndefined();
    expect(result.hotelName).toBe('The Savoy');
  });
});
