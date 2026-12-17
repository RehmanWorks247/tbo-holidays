import 'server-only';

import { isIP } from 'node:net';

import { z } from 'zod';

import { publicEnvironment } from '@/config/env';

const loopbackGateway = 'http://127.0.0.1:4127/api/v1';
const gateway = z.object({
  base: z
    .url({ protocol: /^https$/ })
    .refine((raw) => {
      const url = new URL(raw);
      return (
        !url.username && !url.password && !url.search && !url.hash && url.pathname === '/api/v1'
      );
    })
    .or(z.literal(loopbackGateway)),
  key: z.string().regex(/^(?:[0-9a-fA-F]{64}|[a-zA-Z0-9_-]{43})$/),
});

export function previewGateway() {
  if (
    process.env.VERCEL_ENV !== 'preview' ||
    publicEnvironment.apiUrl !== '/api/v1' ||
    publicEnvironment.hotelSupplierEnvironment !== 'staging' ||
    publicEnvironment.hotelStagingCheckout
  )
    return null;
  const parsed = gateway.safeParse({
    base: process.env.API_INTERNAL_URL,
    key: process.env.STAGING_GATEWAY_KEY,
  });
  if (!parsed.success) return null;
  const local = parsed.data.base === loopbackGateway;
  if (local && (process.env.VERCEL || process.env.STAGING_CLOUDFLARE_TUNNEL !== 'true'))
    return null;
  return {
    base: parsed.data.base,
    headers: { 'x-staging-key': parsed.data.key },
    visitorHeader: local
      ? 'cf-connecting-ip'
      : process.env.VERCEL === '1'
        ? 'x-vercel-forwarded-for'
        : undefined,
  };
}

const getPath =
  /^\/hotels\/(?:[1-9]\d{0,15}|destinations|suggestions|enquiry-places|places\/suggestions|catalog(?:\/map)?|search(?:\/map)?)$/;
const postPath =
  /^\/(?:hotels\/(?:search\/map\/prices|places\/resolve)|flights\/search|holidays\/estimate)$/;
const maxBytes = 32 * 1024;

function failure(status: number) {
  return Response.json(
    {
      code: 'API_UNAVAILABLE',
      message: 'This preview request is unavailable.',
      requestId: crypto.randomUUID(),
    },
    { status, headers: { 'cache-control': 'private, no-store' } },
  );
}

// Only forward validated shopping paths. Never relay browser credentials,
// request cookies, upstream cookies, redirects or provider error pages.
export async function previewRequest(request: Request) {
  const upstream = previewGateway();
  const url = new URL(request.url);
  const path = url.pathname.slice('/api/v1'.length);
  const post = request.method === 'POST';
  if (
    !upstream ||
    !url.pathname.startsWith('/api/v1/') ||
    (!post && request.method !== 'GET') ||
    !(post ? postPath : getPath).test(path)
  )
    return failure(404);
  if (url.search.length + url.pathname.length > 8192) return failure(414);
  const headers = new Headers(upstream.headers);
  // Only use the visitor address set by the selected hosting edge. The
  // tunnel front end rebuilds headers before sending to the loopback app.
  if (path === '/flights/search' && upstream.visitorHeader) {
    const visitor = request.headers.get(upstream.visitorHeader);
    if (!visitor || visitor.includes('%') || !isIP(visitor)) return failure(503);
    headers.set('x-staging-visitor-ip', visitor);
  }
  let body: string | undefined;
  if (post) {
    if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
      return failure(415);
    if (Number(request.headers.get('content-length')) > maxBytes) return failure(413);
    const reader = request.body?.getReader();
    if (!reader) return failure(400);
    const decoder = new TextDecoder();
    let bytes = 0;
    body = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > maxBytes) {
        await reader.cancel();
        return failure(413);
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    headers.set('content-type', 'application/json');
  }
  try {
    const response = await fetch(upstream.base + path + url.search, {
      method: request.method,
      body,
      headers,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(115_000)]),
    });
    if (!response.headers.get('content-type')?.startsWith('application/json')) return failure(502);
    return new Response(response.body, {
      status: response.status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'private, no-store',
      },
    });
  } catch {
    return failure(503);
  }
}
