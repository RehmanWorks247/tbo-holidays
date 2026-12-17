import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { apiRequest, requireSessionToken } from './api-client';

afterEach(() => vi.unstubAllGlobals());

describe('API boundary', () => {
  it('skips a lookup cancelled before dispatch', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const request = apiRequest('/hotels/search', z.unknown(), { signal: controller.signal });
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('validates response data and sends the session token only as a header', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { id: '123' }, requestId: 'request-1' }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', fetch);
    const result = await apiRequest('/bookings', z.object({ id: z.string() }), {
      token: 'session-token',
    });
    expect(result.id).toBe('123');
    const options = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(options.headers).get('Authorization')).toBe('Bearer session-token');
    expect(fetch.mock.calls[0]?.[0]).not.toContain('session-token');
  });
  it('preserves normalized error codes and correlation references', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: 'HOTEL_RATE_CHANGED',
            message: 'Please check the latest price.',
            requestId: 'request-2',
          }),
          { status: 409 },
        ),
      ),
    );
    await expect(apiRequest('/hotels/recheck', z.object({ id: z.string() }))).rejects.toMatchObject(
      { code: 'HOTEL_RATE_CHANGED', status: 409, requestId: 'request-2' },
    );
  });
  it('rejects incompatible successful payloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: { id: 123 }, requestId: 'request-3' }), {
          status: 200,
        }),
      ),
    );
    await expect(apiRequest('/bookings', z.object({ id: z.string() }))).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });
  it.each([
    ['SUPPLIER_CURRENCY_MISMATCH', 'GBP', 422, 'GBP'],
    ['SUPPLIER_CURRENCY_MISMATCH', 'CHF', 422, undefined],
    ['SUPPLIER_CURRENCY_MISMATCH', 'GBP', 500, undefined],
    ['UNSUPPORTED_CURRENCY', 'GBP', 422, undefined],
  ])(
    'accepts a checkout currency only from a currency mismatch',
    async (code, availableCurrency, status, expected) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              code,
              message: 'Cannot price this stay in the requested currency.',
              details: { availableCurrency, unexpected: 'private' },
            }),
            { status: Number(status) },
          ),
        ),
      );
      const error = await apiRequest('/hotels/search', z.unknown()).catch(
        (caught: unknown) => caught,
      );
      expect(error).toMatchObject({ code, availableCurrency: expected });
      expect(error).not.toHaveProperty('details');
    },
  );
  it('fails closed when a signed-in token is unavailable', async () => {
    await expect(requireSessionToken(async () => null)).rejects.toMatchObject({
      code: 'UNAUTHENTICATED',
    });
  });
});
