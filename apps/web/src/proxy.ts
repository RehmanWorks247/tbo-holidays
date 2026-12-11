import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';
import { NextRequest, NextResponse } from 'next/server';

import { getServerEnvironment, siteOrigin } from '@/config/server-env';
import { contentSecurityPolicy } from '@/lib/security-policy';

// Initialize Clerk sessions here. Resource authorization belongs in the API;
// the protected layout and its client boundary handle the signed-out page experience.
const isProtected = createRouteMatcher([
  '/account(.*)',
  '/favorites(.*)',
  '/flights/review(.*)',
  '/holidays/review(.*)',
  '/bookings(.*)',
  '/booking(.*)',
  '/checkout(.*)',
  '/admin(.*)',
]);
function secureResponse(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(
    nonce,
    process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1',
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
    process.env.NODE_ENV !== 'production',
    Boolean(process.env.CUSTOMER_TRUSTPILOT_WIDGET_URL),
  );
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  // Overwrite inbound values: layouts use these only for safe in-app auth returns.
  requestHeaders.set('x-app-path', `${request.nextUrl.pathname}${request.nextUrl.search}`);
  requestHeaders.set('x-app-origin', request.nextUrl.origin);
  requestHeaders.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  if (isProtected(request)) response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
const configuredMiddleware = clerkMiddleware(
  async (auth, request) => {
    if (isProtected(request)) {
      const session = await auth();
      if (!session.userId) return session.redirectToSignIn({ returnBackUrl: request.url });
    }
    return secureResponse(request);
  },
  () => ({
    signInUrl: '/sign-in',
    signUpUrl: '/sign-up',
    authorizedParties: getServerEnvironment().authorizedParties,
  }),
);

export default async function proxy(
  request: NextRequest,
  event: Parameters<typeof configuredMiddleware>[1],
) {
  if (!process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || !process.env.CLERK_SECRET_KEY) {
    // Protected server layout renders only a setup state; it never renders private children.
    return secureResponse(request);
  }
  const origin = process.env.NEXT_PUBLIC_SITE_URL ? siteOrigin() : request.nextUrl.origin;
  if (origin === request.nextUrl.origin) return configuredMiddleware(request, event);

  // Next can construct the request URL from its internal listener behind a TLS proxy.
  // Clerk redirects and signed-in request headers must use the configured browser origin.
  const url = new URL(origin);
  url.pathname = request.nextUrl.pathname;
  url.search = request.nextUrl.search;
  const headers = new Headers(request.headers);
  headers.set('host', url.host);
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.slice(0, -1));
  headers.set('x-forwarded-port', url.port || (url.protocol === 'https:' ? '443' : '80'));
  const publicRequest = new NextRequest(url, {
    method: request.method,
    headers,
    body: request.body,
    signal: request.signal,
  });
  const response = await configuredMiddleware(publicRequest, event);
  // Clerk attaches auth headers using a rewrite to the same URL. Continue locally
  // so that Next does not proxy that identity rewrite back through the public host.
  if (
    response instanceof Response &&
    response.headers.get('x-middleware-rewrite') === publicRequest.url
  ) {
    response.headers.delete('x-middleware-rewrite');
    response.headers.set('x-middleware-next', '1');
  }
  return response;
}

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
  ],
};
