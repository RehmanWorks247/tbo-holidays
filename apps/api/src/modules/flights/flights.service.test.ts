import { randomUUID } from 'node:crypto';

import {
  flightSearchQuerySchema,
  type FlightSearchRequest,
  flightSearchResponseSchema,
} from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import type { DatabaseService } from '../../database/database.service';
import type { RedisService } from '../../infrastructure/redis/redis.service';
import { CurrencyService } from '../pricing/currency.service';
import { MarkupService } from '../pricing/markup.service';
import { PricingService } from '../pricing/pricing.service';
import type { FlightSupplier, SupplierFlightOffer } from './flight-supplier';
import { FlightsService } from './flights.service';

const criteria: FlightSearchRequest = {
  origin: 'LGW',
  destination: 'HRG',
  departureDate: '2100-02-04',
  adults: 2,
  children: 1,
  infants: 1,
  cabinClass: 'economy',
  currency: 'GBP',
};
const offer: SupplierFlightOffer = {
  reference: 'private-reference',
  reconciliationReference: 'private-trace',
  isLcc: false,
  refundable: true,
  segments: [
    [
      {
        origin: criteria.origin,
        destination: criteria.destination,
        departure: '2100-02-04T09:00:00',
        arrival: '2100-02-04T16:40:00',
        airline: 'Fixture',
        flightNumber: 'FX01',
      },
    ],
  ],
  price: { currency: 'GBP', baseAmount: 10000, taxAmount: 1002, feeAmount: 0 },
};
const ip = '192.0.2.1';

function setup() {
  const config = new ConfigService<Environment, true>({
    TBO_AIR_READS_ENABLED: true,
    MARKUP_BASIS_POINTS: 1000,
  });
  const db = {} as DatabaseService;
  const supplier = {
    cacheScope: 'account',
    search: vi.fn<FlightSupplier['search']>().mockResolvedValue([offer]),
  };
  const pricing = new PricingService(db, config, new CurrencyService(), new MarkupService(config));
  const set = vi.fn();
  const exec = vi.fn().mockResolvedValue([[null, 'OK']]);
  const redis = { client: { pipeline: () => ({ set, exec }) } } as unknown as RedisService;
  const service = new FlightsService(
    supplier as unknown as FlightSupplier,
    pricing,
    redis,
    db,
    config,
  );
  const session = randomUUID();
  const search = () => service.search(criteria, ip, session);
  return { supplier, set, exec, search, service, session };
}

describe('flight search sessions', () => {
  afterEach(() => vi.useRealTimers());

  it('coalesces a resumed search while preserving price, IDs and the original expiry', async () => {
    vi.useFakeTimers();
    const { supplier, set, search } = setup();
    const [first, resumed] = await Promise.all([search(), search()]);
    expect(resumed).toEqual(first);
    expect(supplier.search).toHaveBeenCalledWith(criteria, ip);
    expect(flightSearchResponseSchema.parse(first).offers[0]).toMatchObject({
      price: { totalAmount: 12002 },
      averagePerTraveller: 3001,
    });
    expect(JSON.stringify(first)).not.toContain('private-');
    vi.advanceTimersByTime(29_999);
    expect(await search()).toEqual(first);
    expect(set).toHaveBeenCalledExactlyOnceWith(
      'flight-offer:' + first.offers[0]!.offerId,
      expect.stringContaining('private-reference'),
      'PXAT',
      Date.parse(first.expiresAt),
    );
    expect(supplier.search).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect((await search()).offers[0]!.offerId).not.toBe(first.offers[0]!.offerId);
    expect(supplier.search).toHaveBeenCalledTimes(2);
  });

  it('isolates new tabs, explicit refreshes, IPs, party sizes and supplier accounts', async () => {
    const { supplier, service, session, search } = setup();
    const results = await Promise.all([
      search(),
      service.search(criteria, ip, randomUUID()),
      service.search(criteria, ip),
      service.search(criteria, ip),
      service.search(criteria, '192.0.2.2', session),
      service.search({ ...criteria, infants: 0 }, ip, session),
    ]);
    supplier.cacheScope = 'another-account';
    results.push(await search());
    expect(new Set(results.map((r) => r.offers[0]?.offerId)).size).toBe(7);
    expect(flightSearchQuerySchema.safeParse({ searchSessionId: 'bad' }).success).toBe(false);
  });

  it('never caches failed supplier reads or missing private references', async () => {
    const { supplier, exec, search } = setup();
    supplier.search.mockRejectedValueOnce(new Error('unavailable'));
    await expect(search()).rejects.toThrow('unavailable');
    exec.mockResolvedValueOnce([]);
    await expect(search()).rejects.toMatchObject({ code: 'FLIGHT_SEARCH_UNAVAILABLE' });
    expect((await search()).offers).toHaveLength(1);
    expect(supplier.search).toHaveBeenCalledTimes(3);
  });

  it('returns large itineraries without retaining oversized responses', async () => {
    const { supplier, search, exec } = setup();
    const large = {
      ...offer,
      segments: [[{ ...offer.segments[0]![0]!, checkedBaggage: 'x'.repeat(500) }]],
    };
    supplier.search.mockResolvedValue(Array(400).fill(large));
    exec.mockResolvedValue(Array(100).fill([null, 'OK']));
    expect((await search()).offers).toHaveLength(400);
    await search();
    expect(supplier.search).toHaveBeenCalledTimes(2);
  });

  it('caches empty availability and evicts the oldest entry at capacity', async () => {
    const { supplier, service, search } = setup();
    supplier.search.mockResolvedValue([]);
    expect((await search()).offers).toEqual([]);
    await search();
    expect(supplier.search).toHaveBeenCalledTimes(1);
    for (let index = 0; index < 64; index++) await service.search(criteria, ip, randomUUID());
    await search();
    expect(supplier.search).toHaveBeenCalledTimes(66);
  });
});
