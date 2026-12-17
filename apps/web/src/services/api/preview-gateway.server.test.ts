import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const config = vi.hoisted(() => ({
  apiUrl: '/api/v1',
  hotelSupplierEnvironment: 'staging',
  hotelStagingCheckout: false,
}));
vi.mock('@/config/env', () => ({ publicEnvironment: config }));
import { previewRequest } from './preview-gateway.server';

const make = (path: string, init?: RequestInit) =>
  new Request('https://preview.example/api/v1' + path, init);
const fetchUpstream = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL', undefined);
  vi.stubEnv('STAGING_CLOUDFLARE_TUNNEL', undefined);
  vi.stubEnv('API_INTERNAL_URL', 'https://shop.example/api/v1');
  vi.stubEnv('STAGING_GATEWAY_KEY', '0123456789abcdef'.repeat(4));
  vi.stubGlobal('fetch', fetchUpstream);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fetchUpstream.mockReset();
});
describe('read-only Vercel preview', () => {
  it.each([
    '/admin',
    '/bookings',
    '/hotels/recheck',
    '/users',
    '/payments/checkout',
    '/hotels/0',
    '/hotels/1%2Fedit',
  ])('rejects %s', async (path) => {
    for (const method of ['GET', 'POST'])
      expect((await previewRequest(make(path, { method }))).status).toBe(404);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });
  it.each([
    ['VERCEL_ENV', 'production'],
    ['API_INTERNAL_URL', 'http://shop.example/api/v1'],
    ['STAGING_GATEWAY_KEY', ''],
  ])('fails closed on invalid %s', async (key, value) => {
    vi.stubEnv(key!, value!);
    expect((await previewRequest(make('/hotels/123'))).status).toBe(404);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });
  it('limits the query and payload, ignores browser credentials and never passes provider cookies back', async () => {
    fetchUpstream.mockResolvedValue(
      Response.json({ data: [] }, { headers: { 'set-cookie': 'example=value' } }),
    );
    const response = await previewRequest(
      make('/hotels/catalog?query=Dubai', {
        headers: {
          authorization: 'Bearer example',
          cookie: 'example=value',
          'x-staging-key': 'forged',
        },
      }),
    );
    const [url, options] = fetchUpstream.mock.calls[0]!;
    expect(url).toBe('https://shop.example/api/v1/hotels/catalog?query=Dubai');
    expect(options?.redirect).toBe('error');
    expect([...new Headers(options?.headers)]).toEqual([
      ['x-staging-key', '0123456789abcdef'.repeat(4)],
    ]);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(
      (
        await previewRequest(
          make('/flights/search', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: 'x'.repeat(65537),
          }),
        )
      ).status,
    ).toBe(413);
    expect(fetchUpstream).toHaveBeenCalledOnce();
  });
  it.each(['192.0.2.7', '2001:db8::10'])(
    'sends only the platform visitor address %s to Air',
    async (ip) => {
      vi.stubEnv('VERCEL', '1');
      const headers = {
        'content-type': 'application/json',
        'x-vercel-forwarded-for': ip,
        'x-staging-visitor-ip': '192.0.2.20',
        'x-forwarded-for': '192.0.2.22',
      };
      fetchUpstream.mockResolvedValue(Response.json({ data: {} }));
      await previewRequest(make('/flights/search', { method: 'POST', headers, body: '{}' }));
      const sent = new Headers(fetchUpstream.mock.calls[0]?.[1]?.headers);
      expect(sent.get('x-staging-visitor-ip')).toBe(ip);
      expect(sent.has('x-forwarded-for')).toBe(false);
      await previewRequest(make('/hotels/123', { headers }));
      expect(
        new Headers(fetchUpstream.mock.calls[1]?.[1]?.headers).has('x-staging-visitor-ip'),
      ).toBe(false);
    },
  );
  it.each(['', '192.0.2.7, 192.0.2.8', '::1%lo0', 'example.test'])(
    'rejects missing or malformed platform address %s',
    async (ip) => {
      vi.stubEnv('VERCEL', '1');
      const response = await previewRequest(
        make('/flights/search', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
          body: '{}',
        }),
      );
      expect(response.status).toBe(503);
      expect(fetchUpstream).not.toHaveBeenCalled();
    },
  );
  it('permits only the local gateway behind the temporary team tunnel', async () => {
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4127/api/v1');
    expect((await previewRequest(make('/hotels/123'))).status).toBe(404);
    vi.stubEnv('STAGING_CLOUDFLARE_TUNNEL', 'true');
    vi.stubEnv('VERCEL', '1');
    expect((await previewRequest(make('/hotels/123'))).status).toBe(404);
    vi.stubEnv('VERCEL', undefined);
    fetchUpstream.mockResolvedValue(Response.json({ data: {} }));
    const headers = {
      'content-type': 'application/json',
      'cf-connecting-ip': '192.0.2.44',
      'x-vercel-forwarded-for': '192.0.2.45',
      'x-staging-visitor-ip': '192.0.2.46',
    };
    await previewRequest(make('/flights/search', { method: 'POST', headers, body: '{}' }));
    const sent = new Headers(fetchUpstream.mock.calls[0]?.[1]?.headers);
    expect(sent.get('x-staging-visitor-ip')).toBe('192.0.2.44');
    expect(sent.has('cf-connecting-ip')).toBe(false);
    vi.stubEnv('API_INTERNAL_URL', 'http://127.0.0.1:4000/api/v1');
    expect((await previewRequest(make('/hotels/123'))).status).toBe(404);
    expect(fetchUpstream).toHaveBeenCalledOnce();
  });
  it('ignores client-supplied flight IPs outside a configured edge', async () => {
    fetchUpstream.mockResolvedValue(Response.json({ data: {} }));
    await previewRequest(
      make('/flights/search', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-vercel-forwarded-for': '192.0.2.7',
          'x-staging-visitor-ip': '192.0.2.20',
        },
        body: '{}',
      }),
    );
    expect(new Headers(fetchUpstream.mock.calls[0]?.[1]?.headers).has('x-staging-visitor-ip')).toBe(
      false,
    );
  });
  it('preserves the API error code for airline sign-in failures', async () => {
    const payload = { code: 'FLIGHT_AUTHENTICATION_FAILED', requestId: 'flight-test' };
    fetchUpstream.mockResolvedValue(Response.json(payload, { status: 503 }));
    const response = await previewRequest(
      make('/flights/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(payload);
  });
});
