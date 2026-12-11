import { randomUUID } from 'node:crypto';

import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import type { RedisService } from '../src/infrastructure/redis/redis.service';
import type { TboClient } from '../src/modules/tbo/tbo.client';
import { TboCatalogService } from '../src/modules/tbo/tbo-catalog.service';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.toLowerCase().includes('test')) {
  throw new Error('Catalogue integration tests require a dedicated TEST_DATABASE_URL.');
}
const runId = randomUUID();
const config = new ConfigService<Environment, true>({
  DATABASE_URL: url,
  TBO_BASE_URL: 'https://supplier.example.test/HotelAPI',
  TBO_USERNAME: `catalog-test-${runId}`,
  TBO_CATALOG_COUNTRIES: 'ES',
  TBO_CATALOG_WARM_CITIES: '',
  TBO_CATALOG_TTL_SECONDS: 86400,
  TBO_READS_ENABLED: true,
});
const database = new DatabaseService(config);
const read = vi.fn();
const redis = {
  client: { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue('OK') },
};
const catalog = new TboCatalogService(
  database,
  { read } as unknown as TboClient,
  config,
  redis as unknown as RedisService,
);
const originalHotel = {
  HotelCode: '67890',
  HotelName: 'Málaga Grand',
  CityId: '12345',
  CountryCode: 'ES',
  HotelRating: 'FourStar',
  Map: '36.7213|-4.4214',
  Images: ['https://example.test/hotel.jpg'],
  HotelFacilities: ['Pool'],
};
let hotelPayload = [originalHotel];
const cities = [
  { Code: '12345', Name: 'Málaga' },
  { Code: '12346', Name: 'Madrid' },
];
let cityPayload = cities;

describe('PostgreSQL real supplier catalogue', () => {
  beforeAll(async () => {
    await database.$connect();
    read.mockImplementation(async (operation: string) => {
      switch (operation) {
        case 'CountryList':
          return { Status: { Code: 200 }, CountryList: [{ Code: 'ES', Name: 'Spain' }] };
        case 'CityList':
          return {
            Status: { Code: 200 },
            CityList: cityPayload,
          };
        case 'TBOHotelCodeList':
          return { Status: { Code: 200 }, Hotels: hotelPayload };
        default:
          throw new Error('Unexpected operation');
      }
    });
    await catalog.syncDestinations(['ES']);
    await catalog.syncCity('12345');
  });
  afterAll(async () => {
    await database.tboHotel.deleteMany({ where: { scope: catalog.scope } });
    await database.tboDestination.deleteMany({ where: { scope: catalog.scope } });
    await database.tboCountry.deleteMany({ where: { scope: catalog.scope } });
    await database.$disconnect();
  });

  it('persists normalized real content idempotently and reuses a fresh city without supplier calls', async () => {
    const calls = read.mock.calls.length;
    const hotels = await catalog.getCityHotels('12345', '67890');
    expect(read).toHaveBeenCalledTimes(calls);
    expect(hotels).toEqual([
      expect.objectContaining({
        id: '67890',
        name: 'Málaga Grand',
        city: 'Málaga',
        countryCode: 'ES',
        source: 'live',
        facilities: ['Pool'],
      }),
    ]);
    expect(JSON.stringify(hotels)).not.toContain('HotelCode');
    await catalog.syncCity('12345', true);
    expect(await database.tboHotel.count({ where: { scope: catalog.scope } })).toBe(1);
  });

  it('uses accent-normalized queries, exact IDs and literal wildcards without supplier requests', async () => {
    const calls = read.mock.calls.length;
    const result = await catalog.getSuggestions({ query: 'malaga', limit: 10 });
    expect(result.suggestions.map((item) => item.type)).toEqual(['destination', 'hotel']);
    expect((await catalog.getSuggestions({ query: '67890', limit: 10 })).suggestions[0]?.id).toBe(
      '67890',
    );
    expect((await catalog.getSuggestions({ query: '%%', limit: 10 })).suggestions).toEqual([]);
    expect(read).toHaveBeenCalledTimes(calls);
  });

  it('combines the destination, hotel name and stored numeric star rating before pagination', async () => {
    const calls = read.mock.calls.length;
    const query = { query: 'Spain', name: 'malaga', page: 1, pageSize: 1 };
    const matches = await catalog.browseHotels({ ...query, stars: '3,4' });
    expect(matches).toMatchObject({
      total: 1,
      totalPages: 1,
      hotels: [{ id: originalHotel.HotelCode, latitude: 36.7213, longitude: -4.4214 }],
    });
    expect((await catalog.browseHotels({ ...query, stars: '5' })).total).toBe(0);
    expect((await catalog.browseHotels({ ...query, name: 'another' })).total).toBe(0);
    expect(read).toHaveBeenCalledTimes(calls);
  });

  it('isolates data for a different supplier account using the same database', async () => {
    const other = new TboCatalogService(
      database,
      { read } as unknown as TboClient,
      new ConfigService<Environment, true>({
        TBO_BASE_URL: 'https://supplier.example.test/HotelAPI',
        TBO_USERNAME: `other-${runId}`,
        TBO_CATALOG_TTL_SECONDS: 86400,
        TBO_READS_ENABLED: true,
      }),
      redis as unknown as RedisService,
    );
    expect((await other.getDestinations()).destinations).toEqual([]);
    expect((await other.getSuggestions({ query: 'malaga', limit: 10 })).suggestions).toEqual([]);
  });

  it('retains published cities and hotels omitted by individual supplier refreshes', async () => {
    try {
      cityPayload = cities.filter((city) => city.Code === '12346');
      hotelPayload = [];
      await catalog.syncDestinations(['ES'], true);
      await catalog.syncCity('12345', true);

      expect((await catalog.getDestinations()).destinations.map((city) => city.id)).toContain(
        '12345',
      );
      const result = await catalog.browseHotels({ query: 'Málaga', page: 1, pageSize: 10 });
      expect(result.hotels.map((hotel) => hotel.id)).toContain(originalHotel.HotelCode);
      hotelPayload = [{ ...originalHotel, Images: [], HotelFacilities: [] }];
      await catalog.syncCity('12345', true);
      expect((await catalog.getCityHotels('12345', originalHotel.HotelCode))[0]).toMatchObject({
        images: originalHotel.Images,
        facilities: originalHotel.HotelFacilities,
      });
    } finally {
      cityPayload = cities;
      hotelPayload = [originalHotel];
    }
  });

  it('shares one property across two supplier city listings and preserves its canonical content', async () => {
    const shared = { ...originalHotel, CityId: '12346', HotelName: 'Alternative listing name' };
    try {
      hotelPayload = [shared];
      await catalog.syncCity('12346', true);
      const scoped = { scope: catalog.scope, id: originalHotel.HotelCode };
      expect(await database.tboHotel.count({ where: scoped })).toBe(1);
      expect(await database.tboHotel.findFirst({ where: scoped })).toMatchObject({
        destinationId: '12345',
        name: originalHotel.HotelName,
      });
      for (const query of ['12345', '12346', 'Madrid', 'Spain']) {
        const result = await catalog.browseHotels({ query, page: 1, pageSize: 20 });
        expect(result.hotels.filter((h) => h.id === originalHotel.HotelCode)).toHaveLength(1);
      }
      const dated = await catalog.getSearchHotels('country:ES', originalHotel.HotelCode);
      expect(dated.map((h) => h.id)).toEqual([originalHotel.HotelCode]);
      expect((await catalog.getCityHotels('12346', originalHotel.HotelCode))[0]?.city).toBe(
        'Málaga',
      );
    } finally {
      hotelPayload = [originalHotel];
    }
  });

  it('rejects another country claiming an existing property without publishing the membership', async () => {
    await database.tboCountry.create({
      data: { scope: catalog.scope, code: 'PT', name: 'Portugal' },
    });
    await database.tboDestination.create({
      data: {
        scope: catalog.scope,
        id: '777',
        name: 'Porto',
        searchText: 'porto',
        countryCode: 'PT',
      },
    });
    try {
      hotelPayload = [{ ...originalHotel, CityId: '777', CountryCode: 'PT' }];
      await expect(catalog.syncCity('777', true)).rejects.toMatchObject({
        code: 'INVALID_SUPPLIER_RESPONSE',
      });
      expect(
        await database.tboHotelDestination.count({
          where: { scope: catalog.scope, destinationId: '777' },
        }),
      ).toBe(0);
      expect(
        await database.tboHotel.count({
          where: { scope: catalog.scope, id: originalHotel.HotelCode, active: true },
        }),
      ).toBe(1);
    } finally {
      hotelPayload = [originalHotel];
    }
  });
});
