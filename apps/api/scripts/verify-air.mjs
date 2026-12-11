// Shopping probe or case-specific capture of the normal staging API and its durable worker.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
require('reflect-metadata');
const { flightSearchRequestSchema } = require('@hotel/contracts');
const { ConfigService } = require('@nestjs/config');
const { validateEnvironment } = require('../dist/config/environment.js');
const { TboAirClient, TBO_AIR_AUDIT } = require('../dist/modules/tbo/tbo-air.client.js');
const { TboAirService } = require('../dist/modules/tbo/tbo-air.service.js');
const { CurrencyService } = require('../dist/modules/pricing/currency.service.js');
const { RedisService } = require('../dist/infrastructure/redis/redis.service.js');
const { DomainError } = require('../dist/common/errors/domain-error.js');

// [adults, children, infants, return trip, stops per direction, low cost carrier]
const cases = {
  1: [2, 0, 0, false, 0, true],
  2: [2, 1, 1, false, 0, true],
  3: [1, 1, 1, true, 1, true],
  4: [1, 1, 1, false, 1, true],
  5: [2, 1, 1, true, 1, true],
  6: [2, 0, 0, false, 0, false],
  7: [2, 1, 1, false, 1, false],
  8: [3, 0, 0, true, 0, false],
  9: [2, 1, 1, true, 1, false],
  10: [1, 0, 0, false, null, false],
  11: [1, 0, 0, false, null, null],
};
const { values } = parseArgs({
  options: {
    case: { type: 'string', default: '6' },
    serve: { type: 'boolean', default: false },
    origin: { type: 'string', default: 'LHR' },
    destination: { type: 'string', default: 'JED' },
    departure: { type: 'string' },
    return: { type: 'string' },
    currency: { type: 'string', default: 'GBP' },
  },
});
const number = Number(values.case);
if ((process.env.TBO_AIR_ENVIRONMENT ?? 'staging') !== 'staging')
  throw new Error('Air certification requires the staging supplier profile.');
if (!Object.hasOwn(cases, number)) throw new Error('Choose a certification case from 1 to 11.');
const root = fileURLToPath(new URL('../../../.local/tbo-air-certification/', import.meta.url));
const dir = join(
  root,
  'case-' + String(number).padStart(2, '0'),
  new Date().toISOString().replace(/:/g, '-') + '-' + randomUUID().slice(0, 8),
);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const log = join(dir, 'operations.ndjson');
writeFileSync(log, '', { mode: 0o600, flag: 'wx' });
let evidenceFailed = false;
const record = (event) => {
  try {
    appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n');
  } catch {
    if (!evidenceFailed)
      console.error('Case evidence could not be saved. The capture is incomplete.');
    evidenceFailed = true;
    process.exitCode = 1;
  }
};
console.log('Case ' + number + ' diagnostics: ' + log);
let redis;
try {
  if (values.serve) {
    // Use the ordinary controllers, auth, Stripe webhook and durable outbox. The hook sees only allowlisted metadata.
    const e = validateEnvironment(process.env);
    if (
      e.NODE_ENV === 'production' ||
      !e.TBO_AIR_READS_ENABLED ||
      e.HOTEL_DATA_MODE !== 'live' ||
      !['localhost', '127.0.0.1', '::1'].includes(e.HOST)
    )
      throw new Error('Use an isolated loopback staging API with Air reads enabled.');
    if (!e.TBO_AIR_BOOKINGS_ENABLED || !e.JOBS_ENABLED || e.PAYMENT_PROVIDER !== 'stripe')
      throw new Error(
        'Case capture needs staged ticketing, a Stripe test checkout and durable jobs.',
      );
    const { Global, Module } = require('@nestjs/common');
    const { AppModule } = require('../dist/app.module.js');
    const { bootstrap } = require('../dist/main.js');
    class CaseCapture {}
    Global()(CaseCapture);
    Module({ providers: [{ provide: TBO_AIR_AUDIT, useValue: record }], exports: [TBO_AIR_AUDIT] })(
      CaseCapture,
    );
    class CaseApplication {}
    Module({ imports: [CaseCapture, AppModule] })(CaseApplication);
    record({ mode: 'staging-api', case: number });
    await bootstrap(CaseApplication);
    console.log(
      'Use the storefront and Stripe test checkout for this case. Stop this process after reconciliation.',
    );
  } else {
    const [adults, children, infants, roundTrip, stops, isLcc] = cases[number];
    const departure =
      values.departure ?? new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const criteria = flightSearchRequestSchema.parse({
      origin: values.origin,
      destination: values.destination,
      departureDate: departure,
      ...(roundTrip
        ? {
            returnDate:
              values.return ??
              new Date(Date.parse(departure) + 7 * 86400000).toISOString().slice(0, 10),
          }
        : {}),
      adults,
      children,
      infants,
      currency: values.currency,
      cabinClass: 'economy',
    });
    const env = validateEnvironment({
      ...process.env,
      HOTEL_DATA_MODE: 'live',
      TBO_AIR_READS_ENABLED: 'true',
      TBO_AIR_BOOKINGS_ENABLED: 'false',
    });
    const config = new ConfigService(env);
    redis = new RedisService(config, {
      error: () => record({ operation: 'Redis', outcome: 'connection_error' }),
    });
    await redis.onModuleInit();
    const client = new TboAirClient(config, redis, record);
    const supplier = new TboAirService(client, redis, new CurrencyService());
    record({ mode: 'shopping-probe', case: number, criteria });
    const offers = await supplier.search(criteria, env.TBO_AIR_SERVER_IP);
    const match = offers.find(
      (o) =>
        (isLcc === null || o.isLcc === isLcc) &&
        o.segments.length === (roundTrip ? 2 : 1) &&
        (stops === null || o.segments.every((s) => s.length === stops + 1)),
    );
    if (!match) throw new DomainError('NO_MATCHING_CASE_INVENTORY', 'No matching fare.', 409);
    const review = await supplier.review(match.reference, criteria);
    record({
      outcome: 'shopping-complete',
      rules: review.rules.length,
      serviceOptions: review.services.length,
      bookingSupported: review.bookingSupported,
      segments: review.segments,
      currency: review.price.currency,
    });
    console.log(
      'Matching inventory and fare review completed. Ticketing requires the separate case run.',
    );
  }
} catch (error) {
  const code = error instanceof DomainError ? error.code : 'CASE_SETUP_OR_TRANSPORT_FAILURE';
  record({ outcome: 'incomplete', code });
  console.error('Case incomplete (' + code + '). See the case diagnostics.');
  process.exitCode = 1;
} finally {
  if (redis) await redis.onModuleDestroy();
}
