import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import { test } from 'node:test';
import { createStagingGateway } from './staging-gateway.mjs';

const key = randomBytes(32).toString('base64url');
const requestId = randomUUID();
const flight = {
  origin: 'MAN',
  destination: 'DXB',
  departureDate: '2027-03-20',
  returnDate: '2027-03-24',
  adults: 2,
  children: 0,
  infants: 0,
  cabinClass: 'economy',
  currency: 'GBP',
};
const flightPath = '/api/v1/flights/search';
const hotelPath = '/api/v1/hotels/destinations';

// Bind only a disposable local port. Each test replaces fetch, so it never contacts a supplier.
async function fixture(t, fetchApi, timeoutMs) {
  const calls = [];
  const server = createStagingGateway(key, {
    timeoutMs,
    fetchApi(url, options) {
      calls.push({ url, ...options });
      return fetchApi(url, options);
    },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  function send(path, { method = 'GET', headers = {}, body, chunked = false } = {}) {
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          method,
          path,
          headers: {
            'x-staging-key': key,
            'content-type': 'application/json; charset=UTF-8',
            ...headers,
          },
        },
        async (res) => {
          let text = '';
          for await (const chunk of res) text += chunk;
          resolve({ status: res.statusCode, headers: res.headers, text });
        },
      );
      req.on('error', reject);
      if (chunked) req.write(' ');
      req.end(body);
    });
  }
  return { calls, send };
}

test('rejects missing, weak, incorrect and duplicate keys', async (t) => {
  for (const value of [undefined, 'dev', 'a'.repeat(64)]) {
    assert.throws(() => createStagingGateway(value), /STAGING_GATEWAY_KEY/);
  }
  const { calls, send } = await fixture(t);
  for (const value of [[], randomBytes(32).toString('base64url'), [key, key]]) {
    const result = await send(hotelPath, { headers: { 'x-staging-key': value } });
    assert.equal(result.status, 403);
    assert.ok(!result.text.includes(key));
  }
  assert.equal(calls.length, 0);
});

test('only forwards public shopping requests and strips credentials in both directions', async (t) => {
  const map = { source: 'live', total: 0, located: 0, hotels: [], clusters: [] };
  const expiresAt = new Date().toISOString();
  const stay = {
    checkIn: flight.departureDate,
    checkOut: flight.returnDate,
    currency: 'GBP',
    rooms: [{ adults: 2, childrenAges: [] }],
    nationality: 'GB',
  };
  const query = new URLSearchParams({
    ...stay,
    rooms: JSON.stringify(stay.rooms),
    destination: 'Dubai',
  });
  const sessionToken = randomUUID();
  const routes = [
    ['hotels/destinations', { source: 'live', destinations: [] }],
    ['hotels/suggestions?query=Dubai&limit=3', { source: 'live', suggestions: [] }],
    ['hotels/enquiry-places?query=Dubai', { cities: [], hotels: [] }],
    [
      'hotels/places/suggestions?query=Dubai&sessionToken=' + sessionToken,
      { enabled: true, items: [] },
    ],
    [
      'hotels/catalog?query=Dubai&page=1',
      {
        source: 'live',
        hotels: [],
        total: 0,
        page: 1,
        pageSize: 20,
        totalPages: 0,
        syncing: false,
      },
    ],
    ['hotels/catalog/map?hotelId=25', map],
    ['hotels/search?' + query, { hotels: [] }],
    ['hotels/search/map?' + query, map],
    ['hotels/seo-index?page=1', { items: [], total: 0 }],
    ['hotels/25', { id: '25', name: 'Test', images: [], facilities: [] }],
    ['hotels/search/map/prices', map, { ...stay, hotelIds: ['25'] }],
    [
      'hotels/places/resolve',
      { destination: 'Dubai', label: 'Dubai' },
      { placeId: 'city', sessionToken },
    ],
    [
      'flights/search?searchSessionId=' + sessionToken,
      { offers: [], environment: 'staging', expiresAt },
      flight,
    ],
    [
      'holidays/estimate',
      { currency: 'GBP', totalAmount: 200, averagePerTraveller: 100, expiresAt },
      { offerId: randomUUID(), rateId: randomUUID() },
    ],
  ];
  let expected;
  const { calls, send } = await fixture(t, () =>
    Response.json(
      { requestId, data: { ...expected, supplierToken: 'discard' }, debug: 'discard' },
      { headers: { 'set-cookie': 'test=discard', 'x-secret': 'discard' } },
    ),
  );
  for (const [path, data, input] of routes) {
    const method = input ? 'POST' : 'GET';
    const fullPath = '/api/v1/' + path;
    expected = data;
    const result = await send(fullPath, {
      method,
      body: JSON.stringify(input),
      headers: {
        authorization: 'Bearer discard',
        cookie: 'discard',
        'x-forwarded-for': 'discard',
        host: 'discard.invalid',
      },
    });
    assert.equal(result.status, 200, path);
    assert.deepEqual(JSON.parse(result.text), { requestId, data });
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.equal(result.headers['set-cookie'], undefined);
    assert.equal(result.headers['x-secret'], undefined);
    const call = calls.at(-1);
    assert.equal(call.url, 'http://127.0.0.1:4126' + fullPath);
    assert.equal(call.method, method);
    assert.equal(call.redirect, 'error');
    assert.deepEqual(call.headers, {
      accept: 'application/json',
      ...(input ? { 'content-type': 'application/json' } : {}),
    });
    assert.deepEqual(call.body && JSON.parse(call.body), input);
  }
});

test('forwards a single trusted visitor address only on flight search', async (t) => {
  const { calls, send } = await fixture(t, () =>
    Response.json({
      requestId,
      data: { offers: [], expiresAt: new Date().toISOString(), source: 'live', destinations: [] },
    }),
  );
  for (const ip of ['192.0.2.10', '2001:db8::7']) {
    const headers = {
      'x-staging-visitor-ip': ip,
      'x-forwarded-for': '192.0.2.1, 192.0.2.2',
      'x-real-ip': '192.0.2.3',
      'cf-connecting-ip': '192.0.2.4',
    };
    const response = await send(flightPath + '?searchSessionId=' + randomUUID(), {
      method: 'POST',
      body: JSON.stringify(flight),
      headers,
    });
    assert.equal(response.status, 200);
    assert.ok(!response.text.includes(ip));
    assert.deepEqual(calls.at(-1).headers, {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-forwarded-for': ip,
    });
    assert.equal((await send(hotelPath, { headers })).status, 200);
    assert.deepEqual(calls.at(-1).headers, { accept: 'application/json' });
  }
});

test('rejects duplicate or malformed visitor IPs before forwarding flight search', async (t) => {
  const { calls, send } = await fixture(t);
  for (const value of [
    '',
    '192.0.2.5:80',
    '192.0.2.999',
    'localhost',
    'fe80::1%eth0',
    '192.0.2.5, 192.0.2.6',
    ['192.0.2.5', '192.0.2.5'],
  ]) {
    const response = await send(flightPath, {
      method: 'POST',
      body: JSON.stringify(flight),
      headers: { 'x-staging-visitor-ip': value },
    });
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0);
});

test('denies other routes, ambiguous targets, undeclared query keys and mutations before forwarding', async (t) => {
  const { calls, send } = await fixture(t);
  for (const path of [
    '/api/v1/admin',
    '/api/v1/auth',
    '/api/v1/bookings',
    '/api/v1/hotels/25/../destinations',
    '/api/v1/hotels/25%2f..%2fdestinations',
    '//api/v1/hotels/25',
    '/api/v1/hotels/25/',
    'http://example.invalid' + hotelPath,
    flightPath,
    hotelPath + '?token=discard',
    '/api/v1/hotels/catalog?page=1&page=2',
  ])
    assert.ok([400, 404].includes((await send(path)).status), path);
  for (const path of [
    'holidays/review',
    'hotels/recheck',
    'flights/recheck',
    'flights/bookings',
    'payments/checkout',
    'hotels/search',
  ]) {
    assert.equal((await send('/api/v1/' + path, { method: 'POST' })).status, 404);
  }
  assert.equal((await send(hotelPath, { method: 'DELETE' })).status, 404);
  assert.equal(calls.length, 0);
});

test('rejects malformed, oversized, compressed and noncontract payloads before forwarding', async (t) => {
  const { calls, send } = await fixture(t);
  const post = (body, options) => send(flightPath, { method: 'POST', body, ...options });
  assert.equal((await post('{')).status, 400);
  assert.equal((await post(JSON.stringify({ ...flight, token: 'discard' }))).status, 400);
  assert.equal((await post('{}', { headers: { 'content-encoding': 'gzip' } })).status, 415);
  assert.equal((await post('{}', { headers: { 'content-type': 'text/plain' } })).status, 415);
  for (const chunked of [true, false]) {
    assert.equal((await post('a'.repeat(40_000), { chunked })).status, 413);
  }
  assert.equal(calls.length, 0);
});

test('preserves safe currency hints and domain codes without reflecting upstream diagnostics', async (t) => {
  const { send } = await fixture(t, () =>
    Response.json(
      {
        code: 'SUPPLIER_CURRENCY_MISMATCH',
        message: 'discard',
        requestId,
        details: { availableCurrency: 'USD', token: 'discard' },
      },
      { status: 422 },
    ),
  );
  const result = await send(hotelPath);
  assert.equal(result.status, 422);
  assert.ok(!result.text.includes('discard'));
  const error = JSON.parse(result.text);
  assert.equal(error.requestId, requestId);
  assert.equal(error.code, 'SUPPLIER_CURRENCY_MISMATCH');
  assert.deepEqual(error.details, { availableCurrency: 'USD' });
});

test('does not pass through redirects, invalid responses, oversized upstream payloads or transport errors', async (t) => {
  const replies = [
    Response.redirect('https://example.invalid/discard'),
    new Response('discard'),
    Response.json({ data: 'discard', requestId }),
    Response.json({ data: 'discard' }, { headers: { 'content-length': '50000000' } }),
  ];
  const { send } = await fixture(t, () => {
    if (replies.length) return replies.shift();
    throw new Error('discard');
  });
  for (let i = 0; i < 5; i++) {
    const result = await send(hotelPath);
    assert.equal(result.status, 502);
    assert.ok(!result.text.includes('discard'));
  }
});

test('aborts slow upstream searches and sends a safe timeout', async (t) => {
  const { send } = await fixture(
    t,
    (_, { signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    10,
  );
  assert.equal((await send(hotelPath)).status, 504);
});
