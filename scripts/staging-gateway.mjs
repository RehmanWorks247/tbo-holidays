// The HTTPS tunnel terminates TLS and connects only to this loopback listener.
// Build @hotel/contracts first. Provision STAGING_GATEWAY_KEY from 32 random bytes.
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import contracts from '../packages/contracts/dist/index.js';

const api = 'http://127.0.0.1:4126';
const maxRequest = 32 * 1024;
const maxResponse = 16 * 1024 * 1024;
const jsonType = /^application\/json(?:\s*;\s*charset=utf-8)?$/i;
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

function route(result, query, body) {
  return { result: contracts.apiResponseSchema(result), query, body };
}

const c = contracts;
const hotel = route(c.hotelSchema);
const routes = new Map([
  ['GET /api/v1/hotels/destinations', route(c.hotelDestinationsResponseSchema)],
  [
    'GET /api/v1/hotels/suggestions',
    route(c.hotelSearchSuggestionsResponseSchema, c.hotelSuggestionsQuerySchema),
  ],
  [
    'GET /api/v1/hotels/enquiry-places',
    route(c.enquiryPlacesResponseSchema, c.enquiryPlacesQuerySchema),
  ],
  [
    'GET /api/v1/hotels/places/suggestions',
    route(c.placeSuggestionsResponseSchema, c.placeSuggestionsQuerySchema),
  ],
  ['GET /api/v1/hotels/catalog', route(c.hotelCatalogResponseSchema, c.hotelCatalogQuerySchema)],
  ['GET /api/v1/hotels/catalog/map', route(c.hotelMapResponseSchema, c.hotelCatalogMapQuerySchema)],
  ['GET /api/v1/hotels/search', route(c.hotelSearchResponseSchema, c.hotelSearchRequestSchema)],
  ['GET /api/v1/hotels/search/map', route(c.hotelMapResponseSchema, c.hotelSearchRequestSchema)],
  ['GET /api/v1/hotels/seo-index', route(c.hotelSeoIndexSchema, c.hotelSeoIndexQuerySchema)],
  [
    'POST /api/v1/hotels/search/map/prices',
    route(c.hotelMapResponseSchema, undefined, c.hotelMapPricesRequestSchema),
  ],
  [
    'POST /api/v1/hotels/places/resolve',
    route(c.placeResolveResponseSchema, undefined, c.placeResolveRequestSchema),
  ],
  [
    'POST /api/v1/flights/search',
    route(c.flightSearchResponseSchema, c.flightSearchQuerySchema, c.flightSearchRequestSchema),
  ],
  [
    'POST /api/v1/holidays/estimate',
    route(c.holidayEstimateSchema, undefined, c.holidayEstimateRequestSchema),
  ],
]);

function send(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-request-id': payload.requestId,
  });
  res.end(JSON.stringify(payload));
}

function fail(res, status, error) {
  const code =
    typeof error?.code === 'string' && /^[A-Z][A-Z_0-9]{1,63}$/.test(error.code)
      ? error.code
      : 'REQUEST_FAILED';
  const details =
    code === 'SUPPLIER_CURRENCY_MISMATCH'
      ? c.supplierCurrencyMismatchDetailsSchema.safeParse(error.details).data
      : undefined;
  send(res, status, {
    code,
    details,
    message: 'Shopping request unavailable.',
    requestId: uuid.test(error?.requestId) ? error.requestId : randomUUID(),
  });
}

async function readJson(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new RangeError('Payload too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function handle(req, res, secret, fetchApi, timeoutMs) {
  const keys = req.headersDistinct['x-staging-key'];
  const supplied = Buffer.from(keys?.[0] ?? '');
  if (keys?.length !== 1 || supplied.length !== secret.length || !timingSafeEqual(supplied, secret))
    return fail(res, 403);

  // Match the raw target before any URL normalization. The caller never selects an origin.
  if (req.url.length > 8192 || req.url.includes('#')) return fail(res, 400);
  const [path] = req.url.split('?', 1);
  const endpoint =
    req.method === 'GET' && /^\/api\/v1\/hotels\/[1-9]\d{0,15}$/.test(path)
      ? hotel
      : routes.get(`${req.method} ${path}`);
  if (!endpoint) return fail(res, 404);
  const query = new URLSearchParams(req.url.slice(path.length + 1));
  const names = new Set(query.keys());
  if (
    names.size !== query.size ||
    [...names].some((name) => !Object.hasOwn(endpoint.query?.shape ?? {}, name))
  )
    return fail(res, 400);

  // Nest validates query values, including the JSON-encoded hotel search fields.
  const headers = { accept: 'application/json' };
  // Only the authenticated preview server supplies this value. Ignore the tunnel's
  // forwarding chain and present one visitor address to Nest for TBO Air Search.
  if (req.method === 'POST' && path === '/api/v1/flights/search') {
    const visitor = req.headersDistinct['x-staging-visitor-ip'];
    if (visitor) {
      if (visitor.length !== 1 || visitor[0].includes('%') || !isIP(visitor[0]))
        return fail(res, 400);
      headers['x-forwarded-for'] = visitor[0];
    }
  }
  let body;
  if (req.headers['content-encoding']) return fail(res, 415);
  if (endpoint.body) {
    if (!jsonType.test(req.headers['content-type'])) return fail(res, 415);
    if (Number(req.headers['content-length']) > maxRequest) return fail(res, 413);
    try {
      const input = await readJson(req.iterator({ destroyOnReturn: false }), maxRequest);
      body = JSON.stringify(endpoint.body.parse(input));
      headers['content-type'] = 'application/json';
    } catch (error) {
      req.resume();
      return fail(res, error instanceof RangeError ? 413 : 400);
    }
  } else if (req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0) {
    return fail(res, 400);
  }

  const disconnect = new AbortController();
  res.once('close', () => disconnect.abort());
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetchApi(api + path + (query.size ? '?' + query : ''), {
      method: req.method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.any([timeout, disconnect.signal]),
    });
    if (
      (!response.ok && response.status < 400) ||
      !jsonType.test(response.headers.get('content-type')) ||
      Number(response.headers.get('content-length')) > maxResponse
    ) {
      await response.body?.cancel();
      return fail(res, 502);
    }
    const payload = await readJson(response.body, maxResponse);
    if (!response.ok) return fail(res, response.status, c.apiErrorSchema.parse(payload));
    const result = endpoint.result.parse(payload);
    if (!uuid.test(result.requestId)) return fail(res, 502);
    send(res, response.status, result);
  } catch {
    if (!res.destroyed) fail(res, timeout.aborted ? 504 : 502);
  }
}

export function createStagingGateway(key, { fetchApi = fetch, timeoutMs = 110_000 } = {}) {
  if (typeof key !== 'string' || !/^(?:[\da-f]{64}|[\w-]{43})$/i.test(key) || new Set(key).size < 8)
    throw new Error('STAGING_GATEWAY_KEY must be 32 random bytes encoded in hex or base64url.');
  const secret = Buffer.from(key);
  return createServer(
    {
      headersTimeout: 10_000,
      requestTimeout: 15_000,
      connectionsCheckingInterval: 1_000,
      maxHeaderSize: 16_384,
    },
    (req, res) => {
      handle(req, res, secret, fetchApi, timeoutMs).catch(() => {
        if (!res.destroyed && !res.headersSent) fail(res, 500);
        else res.destroy();
      });
    },
  );
}

if (import.meta.main) {
  createStagingGateway(process.env.STAGING_GATEWAY_KEY).listen(4127, '127.0.0.1');
}
