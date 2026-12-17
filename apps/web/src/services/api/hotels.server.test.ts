import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { CatalogUnavailableError, readHotel } from './hotels.server';

afterEach(() => vi.unstubAllGlobals());
describe('hotel route reads', () => {
  it.each(['not-a-hotel-id', '../admin', '12345678901234567', 'mock-made-up', ''])(
    'rejects invalid route ID %s without making an API request',
    async (id) => {
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      expect(await readHotel(id)).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it.each(['123456', 'mock-dubai-01'])(
    'allows a valid supplier or explicit mock ID %s and treats missing as missing',
    async (id) => {
      const fetch = vi.fn().mockResolvedValue(new Response('', { status: 404 }));
      vi.stubGlobal('fetch', fetch);
      expect(await readHotel(id)).toBeNull();
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
  it('treats network failures and unreadable responses as temporary outages', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('invalid JSON'))
      .mockResolvedValueOnce(Response.json({ data: {} }));
    vi.stubGlobal('fetch', fetch);
    for (const id of ['123456', '123457', '123458']) {
      await expect(readHotel(id)).rejects.toBeInstanceOf(CatalogUnavailableError);
    }
  });
  it('keeps an unavailable API distinct from a missing or sold-out hotel', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })));
    await expect(readHotel('654321')).rejects.toBeInstanceOf(CatalogUnavailableError);
  });
});
