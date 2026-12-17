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

  it('maps the same catalogue criteria, including exact IDs and literal substrings, without supplier traffic', async () => {
    const calls = read.mock.calls.length;
    const viewport = { south: 36, north: 37, west: -5, east: -4 };
    const page = { page: 5, pageSize: 1 };
    for (const query of ['country:ES', 'Spain', 'Málaga', '12345', originalHotel.HotelCode]) {
      const input = { ...page, ...viewport, query, stars: '3,4', name: 'MALAGA' };
      const map = await catalog.browseMap(input);
      expect(map).toMatchObject({
        source: 'live',
        total: 1,
        located: 1,
        starCounts: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 0 },
        clusters: [],
        hotels: [
          {
            id: originalHotel.HotelCode,
            name: originalHotel.HotelName,
            latitude: 36.7213,
            longitude: -4.4214,
            image: originalHotel.Images[0],
            starRating: 4,
          },
        ],
      });
      expect(map.hotels[0]).not.toHaveProperty('price');
    }
    const input = { ...page, ...viewport, query: 'Spain' };
    for (const overrides of [
      { query: '%%' },
      { stars: '5' },
      { name: 'another' },
      { hotelId: '12345' },
      { west: -4.1 },
    ]) {
      expect((await catalog.browseMap({ ...input, ...overrides })).total).toBe(0);
    }
    expect(read).toHaveBeenCalledTimes(calls);
  });

  it('omits hotels in inactive canonical destinations in the worldwide map', async () => {
    const where = { scope_id: { scope: catalog.scope, id: '12345' } };
    try {
      await database.tboDestination.update({ where, data: { active: false } });
      const map = await catalog.browseMap({ query: '', page: 1, pageSize: 20 });
      expect(map).toMatchObject({ total: 0, located: 0, hotels: [], clusters: [] });
    } finally {
      await database.tboDestination.update({ where, data: { active: true } });
    }
  });

  it('clusters large catalogues, counts missing locations and expands coincident properties at street level', async () => {
    const count = 2001;
    const scope = catalog.scope;
    const input = { query: '', page: 3, pageSize: 1, name: 'test grid' };
    const calls = read.mock.calls.length;
    try {
      await database.tboHotel.createMany({
        data: Array.from({ length: count + 1 }, (_, index) => {
          const id = String(100000 + index);
          const name = 'Test grid ' + index;
          return {
            scope,
            id,
            name,
            destinationId: '12345',
            searchText: name.toLowerCase(),
            refreshedAt: new Date(),
            content: {
              id,
              name,
              images: [],
              facilities: [],
              starRating: index % 2 ? 5 : 4,
              ...(index === count ? {} : { latitude: 36.7, longitude: -4.4 }),
            },
          };
        }),
      });
      const map = await catalog.browseMap(input);
      expect(map).toMatchObject({
        total: count + 1,
        located: count,
        hotels: [],
        starCounts: { 1: 0, 2: 0, 3: 0, 4: 1001, 5: 1000 },
        clusters: [{ count, representativeId: '100000', latitude: 36.7, longitude: -4.4 }],
      });
      const close = await catalog.browseMap({
        ...input,
        south: 36.699,
        north: 36.701,
        west: -4.401,
        east: -4.399,
      });
      expect(close).toMatchObject({ total: count, located: count, clusters: [] });
      expect(close.hotels).toHaveLength(count);
      expect(close.starCounts).toEqual(map.starCounts);
      // A continental box also includes the original four-star property, but
      // not the grid item with no coordinates. Both SQL paths must agree.
      const area = { query: '', page: 1, pageSize: 20, south: 15, north: 53, west: -21, east: 38 };
      const wide = await catalog.browseMap(area);
      const tight = await catalog.browseMap({ ...area, south: 36, north: 37, west: -5, east: -4 });
      expect(wide).toMatchObject({
        total: count + 1,
        located: count + 1,
        starCounts: { 1: 0, 2: 0, 3: 0, 4: 1002, 5: 1000 },
      });
      expect(tight.total).toBe(wide.total);
      expect(tight.starCounts).toEqual(wide.starCounts);
      expect(read).toHaveBeenCalledTimes(calls);
    } finally {
      await database.tboHotel.deleteMany({
        where: { scope, searchText: { startsWith: 'test grid ' } },
      });
    }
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
    expect((await other.browseMap({ query: '', page: 1, pageSize: 10 })).total).toBe(0);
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
        const mapped = await catalog.browseMap({ query, page: 1, pageSize: 20 });
        expect(mapped.hotels.map((h) => h.id)).toEqual([originalHotel.HotelCode]);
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
