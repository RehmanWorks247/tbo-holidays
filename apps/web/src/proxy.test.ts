import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { middleware } = vi.hoisted(() => ({
  middleware: vi.fn<(request: NextRequest) => Promise<Response>>(),
}));
vi.mock('@clerk/nextjs/server', () => ({
  clerkMiddleware: () => middleware,
  createRouteMatcher: () => () => true,
}));
vi.mock('@/config/server-env', () => ({
  getServerEnvironment: () => ({ authorizedParties: ['https://store.example'] }),
  siteOrigin: () => 'https://store.example',
}));

import proxy from './proxy';

describe('Clerk behind a TLS reverse proxy', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    middleware.mockReset();
  });
  function run(req: NextRequest) {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://store.example');
    vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'pk_test_fixture');
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fixture');
    return proxy(req, {} as Parameters<typeof proxy>[1]);
  }
  it('uses the public origin and preserves the request and authenticated response headers', async () => {
    middleware.mockImplementation(async (req) => {
      expect(req.url).toBe('https://store.example/account?step=save');
      expect(req.headers.get('x-forwarded-host')).toBe('store.example');
      expect(req.headers.get('x-forwarded-proto')).toBe('https');
      expect(req.headers.get('x-forwarded-port')).toBe('443');
      expect(req.method).toBe('POST');
      expect(await req.text()).toBe('sample input');
      return new Response(null, {
        headers: {
          'x-middleware-rewrite': req.url,
          'x-middleware-request-x-clerk-auth-status': 'signed-in',
        },
      });
    });
    const result = await run(
      new NextRequest('http://127.0.0.1:3000/account?step=save', {
        method: 'POST',
        body: 'sample input',
      }),
    );
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).headers.get('x-middleware-rewrite')).toBeNull();
    expect((result as Response).headers.get('x-middleware-next')).toBe('1');
    expect((result as Response).headers.get('x-middleware-request-x-clerk-auth-status')).toBe(
      'signed-in',
    );
  });
  it('keeps the sign-in redirect and return to the original private route', async () => {
    middleware.mockImplementation(async (req) => {
      const signIn = new URL('/sign-in', req.url);
      signIn.searchParams.set('redirect_url', req.url);
      return Response.redirect(signIn, 307);
    });
    const result = await run(new NextRequest('http://localhost:3000/account/saved-holidays'));
    const response = result as Response;
    const url = new URL(response.headers.get('location')!);
    expect(response.status).toBe(307);
    expect(url.origin).toBe('https://store.example');
    expect(url.searchParams.get('redirect_url')).toBe(
      'https://store.example/account/saved-holidays',
    );
  });
});
