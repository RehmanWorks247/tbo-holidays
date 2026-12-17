import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import type { DatabaseService } from '../../database/database.service';
import type { RedisService } from '../../infrastructure/redis/redis.service';
import type { TboClient } from './tbo.client';
import { TboCatalogService } from './tbo-catalog.service';

const hotel = {
  id: '100',
  name: 'Real supplier hotel',
  images: [],
  facilities: [],
  source: 'live' as const,
};
const destination = {
  id: '123',
  name: 'Destination',
  countryCode: 'SA',
  active: true,
  hotelsRefreshedAt: null,
};
const details = {
  Status: { Code: 200 },
  HotelDetails: [{ HotelCode: '100', HotelName: hotel.name }],
};

function setup(settings: Partial<Environment> = {}) {
  const database = {
    tboCountry: { findMany: vi.fn().mockResolvedValue([]) },
    tboCatalogSyncRun: { findFirst: vi.fn().mockResolvedValue(null) },
    tboDestination: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(destination),
      count: vi.fn().mockResolvedValue(1),
    },
    tboHotel: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(1),
      update: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn().mockResolvedValue(undefined),
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn(),
  };
  const read = vi.fn<TboClient['read']>();
  const cache = { get: vi.fn().mockResolvedValue(null), set: vi.fn().mockResolvedValue('OK') };
  const service = new TboCatalogService(
    database as unknown as DatabaseService,
    { read } as unknown as TboClient,
    new ConfigService<Environment, true>({
      TBO_BASE_URL: 'https://supplier.example.test/HotelAPI/',
      TBO_USERNAME: 'test-account',
      TBO_CATALOG_TTL_SECONDS: 86400,
      TBO_CATALOG_COUNTRIES: 'SA,AE',
      TBO_CATALOG_WARM_CITIES: '',
      TBO_READS_ENABLED: true,
      ...settings,
    }),
    { client: cache } as unknown as RedisService,
  );
  return { service, database, read, cache };
}

describe('persistent TBO catalogue', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('reuses worldwide clusters across pages and invalidates them on sync transitions', async () => {
    const { database, cache, service, read } = setup();
    const stored = new Map<string, string>();
    cache.get.mockImplementation(async (key: string) => stored.get(key) ?? null);
    cache.set.mockImplementation(async (key: string, value: string) => {
      stored.set(key, value);
      return 'OK';
    });
    const probe = Array.from({ length: 2001 }, (_, index) => ({ id: String(index) }));
    const grid = [
      { id: '1', count: 2001, ratings: [0, 0, 0, 1500, 501], north: 2, south: 1, east: 4, west: 3 },
    ];
    for (let i = 0; i < 3; i++)
      database.$queryRaw.mockResolvedValueOnce(probe).mockResolvedValueOnce(grid);
    const query = { query: '', stars: '5,4', page: 1, pageSize: 20 };
    const first = await service.browseMap(query);
    expect(first.clusters[0]?.representativeId).toBe('1');
    expect(first.starCounts).toEqual({ 1: 0, 2: 0, 3: 0, 4: 1500, 5: 501 });
    const next = await service.browseMap({ ...query, page: 3, stars: '4,5' });
    expect(next).toEqual(first);
    expect(database.$queryRaw).toHaveBeenCalledTimes(2);

    database.tboCatalogSyncRun.findFirst.mockResolvedValue({ id: 'run', status: 'RUNNING' });
    await service.browseMap(query);
    database.tboCatalogSyncRun.findFirst.mockResolvedValue({ id: 'run', status: 'SUCCEEDED' });
    await service.browseMap(query);
    expect(database.$queryRaw).toHaveBeenCalledTimes(6);
    expect(cache.set.mock.calls.map((call) => call.slice(2))).toEqual([
      ['EX', 3600],
      ['EX', 60],
      ['EX', 3600],
    ]);
    expect(stored.size).toBe(3);
    expect(read).not.toHaveBeenCalled();
  });

  it('reuses only recent exact clustered map areas and evicts the least recently viewed one', async () => {
    vi.useFakeTimers();
    const { database, cache, service, read } = setup();
    const probe = Array.from({ length: 2001 }, (_, index) => ({ id: String(index) }));
    const grid = [
      { id: '1', count: 2001, ratings: [0, 0, 0, 1500, 501], north: 2, south: 1, east: 4, west: 3 },
    ];
    database.$queryRaw.mockImplementation(async (pieces: TemplateStringsArray) =>
      pieces[0]?.includes('SELECT h.id') ? probe : grid,
    );
    const area = {
      query: '',
      stars: '5,4',
      page: 1,
      pageSize: 20,
      south: 0,
      north: 40,
      west: -20,
      east: 40,
    };
    const first = await service.browseMap(area);
    const second = await service.browseMap({ ...area, page: 2, stars: '4,5' });
    expect(second).toEqual(first);
    expect(database.$queryRaw).toHaveBeenCalledTimes(2);
    for (let east = 41; east <= 55; east++) await service.browseMap({ ...area, east });
    await service.browseMap(area);
    await service.browseMap({ ...area, stars: '5' });
    expect(database.$queryRaw).toHaveBeenCalledTimes(34);
    await service.browseMap(area);
    expect(database.$queryRaw).toHaveBeenCalledTimes(34);
    await service.browseMap({ ...area, east: 41 });
    expect(database.$queryRaw).toHaveBeenCalledTimes(36);
    vi.advanceTimersByTime(60_001);
    await service.browseMap(area);
    expect(database.$queryRaw).toHaveBeenCalledTimes(38);
    for (let i = 0; i < 2; i++) await service.browseMap({ ...area, name: 'hotel' });
    expect(database.$queryRaw).toHaveBeenCalledTimes(42);
    database.$queryRaw.mockResolvedValue([]);
    for (let i = 0; i < 2; i++) await service.browseMap({ ...area, west: -21 });
    expect(database.$queryRaw).toHaveBeenCalledTimes(44);
    expect(read).not.toHaveBeenCalled();
    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('vets map price targets using only active entries in the account catalogue', async () => {
    const { service, read, database } = setup();
    database.tboHotel.findMany.mockResolvedValue([
      { id: '100', content: { ...hotel, latitude: 0, longitude: 3 } },
      { id: '101', content: { ...hotel, id: '101' } },
    ]);
    const ids = ['100', '101', '102'];
    expect((await service.getMapHotels(ids)).map((item) => item.id)).toEqual(['100']);
    expect(database.tboHotel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          scope: service.scope,
          id: { in: ids },
          active: true,
          destination: { active: true },
        },
      }),
    );
    database.tboHotel.findMany.mockResolvedValue([{ id: '102', content: hotel }]);
    await expect(service.getMapHotels(ids)).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('honours the hotel read flag before resolving map price targets', async () => {
    const { service, database } = setup({ TBO_READS_ENABLED: false });
    await expect(service.getMapHotels(['100'])).rejects.toMatchObject({
      code: 'SUPPLIER_NOT_CONFIGURED',
    });
    expect(database.tboHotel.findMany).not.toHaveBeenCalled();
  });

  it('serves fresh validated hotel details from the account-scoped database without supplier calls', async () => {
    const { service, database, read } = setup();
    database.tboHotel.findUnique.mockResolvedValue({
      content: hotel,
      detailsRefreshedAt: new Date(),
    });
    await expect(service.getHotelDetails('100')).resolves.toEqual(hotel);
    expect(database.tboHotel.findUnique).toHaveBeenCalledExactlyOnceWith({
      where: { scope_id: { scope: service.scope, id: '100' } },
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('enriches a legacy fresh detail once without adding room catalogues to the city database', async () => {
    const { service, database, read, cache } = setup({ TBO_SUPPLIER_ENVIRONMENT: 'staging' });
    database.tboHotel.findUnique.mockResolvedValue({
      content: hotel,
      active: true,
      detailsRefreshedAt: new Date(),
    });
    read.mockResolvedValue({
      Status: { Code: 200 },
      HotelDetails: [
        {
          ...details.HotelDetails[0],
          HotelWebsiteUrl: 'www.example.test',
          RoomDetails: [{ RoomId: 52, RoomName: 'Junior suite' }],
        },
      ],
    });
    const [one, two] = await Promise.all([
      service.getHotelDetails('100', true),
      service.getHotelDetails('100', true),
    ]);
    expect(one).toEqual(two);
    expect(one.roomTypes).toEqual([
      { key: expect.stringMatching(/^[a-f0-9]{32}$/), name: 'Junior suite', images: [] },
    ]);
    expect(read).toHaveBeenCalledExactlyOnceWith('HotelDetails', {
      Hotelcodes: '100',
      Language: 'EN',
      IsRoomDetailRequired: true,
    });
    expect(database.tboHotel.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ data: expect.objectContaining({ content: hotel }) }),
    );
    expect(cache.set).toHaveBeenCalledExactlyOnceWith(
      `tbo:hotel-rooms:v1:${service.scope}:staging:100`,
      JSON.stringify(one),
      'EX',
      86400,
    );
    cache.get.mockResolvedValue(JSON.stringify(one));
    await expect(service.getHotelDetails('100', true)).resolves.toEqual(one);
    await expect(service.getHotelDetails('100')).resolves.toEqual(hotel);
    expect(read).toHaveBeenCalledTimes(1);
    database.tboHotel.findUnique.mockResolvedValue({ active: false });
    await expect(service.getHotelDetails('100', true)).rejects.toMatchObject({
      code: 'HOTEL_NOT_AVAILABLE',
    });
  });

  it('rejects malformed persisted content instead of returning unvalidated public data', async () => {
    const { service, database } = setup();
    database.tboHotel.findUnique.mockResolvedValue({
      content: { id: '100' },
      detailsRefreshedAt: new Date(),
    });
    await expect(service.getHotelDetails('100')).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
  });

  it.each([
    {
      label: 'wrong hotel',
      HotelDetails: [{ HotelCode: '101', HotelName: 'Other' }],
      code: 'INVALID_SUPPLIER_RESPONSE',
    },
    {
      label: 'multiple hotels',
      HotelDetails: [
        { HotelCode: '100', HotelName: 'Hotel' },
        { HotelCode: '101', HotelName: 'Other' },
      ],
      code: 'INVALID_SUPPLIER_RESPONSE',
    },
    {
      label: 'missing name',
      HotelDetails: [{ HotelCode: '100' }],
      code: 'INVALID_SUPPLIER_RESPONSE',
    },
    { label: 'empty result', HotelDetails: [], code: 'HOTEL_NOT_AVAILABLE' },
  ])('rejects $label without saving invalid details', async ({ HotelDetails, code }) => {
    const { service, database, read } = setup();
    read.mockResolvedValue({ Status: { Code: 200 }, HotelDetails });
    await expect(service.getHotelDetails('100')).rejects.toMatchObject({ code });
    expect(database.tboHotel.update).not.toHaveBeenCalled();
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it('adds photos without changing the catalogue city when the detail city ID is missing', async () => {
    const { service, read, database } = setup();
    const saved = { ...hotel, city: 'Makkah', countryCode: 'SA' };
    database.tboHotel.findUnique.mockResolvedValue({
      destinationId: '123',
      active: true,
      content: saved,
    });
    const images = ['https://images.example.test/property.jpg'];
    const detail = {
      HotelCode: '100',
      HotelName: saved.name,
      CityId: '0',
      CityName: 'Unverified city',
      Images: images,
    };
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [{ ...detail, CountryCode: '' }],
    });
    await expect(service.getHotelDetails('100', true)).resolves.toMatchObject({ ...saved, images });
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [{ ...detail, CountryCode: 'ES' }],
    });
    await expect(service.getHotelDetails('100', true)).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
    expect(database.tboHotel.update).toHaveBeenCalledTimes(1);
  });

  it('keeps a saved supplier name for a matching sparse detail without accepting contradictory locations', async () => {
    const { service, read, database } = setup();
    const saved = { ...hotel, city: 'Makkah', countryCode: 'SA' };
    database.tboHotel.findUnique.mockResolvedValue({
      destinationId: '123',
      active: true,
      content: saved,
    });
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [{ HotelCode: '100', HotelName: '', CityId: '123', CountryCode: 'SA' }],
    });
    await expect(service.getHotelDetails('100')).resolves.toEqual(saved);
    expect(database.tboHotel.update).not.toHaveBeenCalled();
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [{ HotelCode: '100', HotelName: '', CityId: '123', CountryCode: 'ES' }],
    });
    await expect(service.getHotelDetails('100')).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
  });

  it('coalesces concurrent detail reads and uses exact documented request casing', async () => {
    const { service, read } = setup();
    let release: (value: unknown) => void = () => undefined;
    read.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const first = service.getHotelDetails('100');
    const second = service.getHotelDetails('100');
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    release(details);
    const results = await Promise.all([first, second]);
    expect(results[0]).toEqual(results[1]);
    expect(read).toHaveBeenCalledExactlyOnceWith('HotelDetails', {
      Hotelcodes: '100',
      Language: 'EN',
    });
  });

  it('clears failed in-flight details so a later request can retry', async () => {
    const { service, read } = setup();
    read
      .mockRejectedValueOnce(new DomainError('SUPPLIER_UNAVAILABLE', 'Unavailable', 503))
      .mockResolvedValueOnce(details);
    await expect(service.getHotelDetails('100')).rejects.toMatchObject({
      code: 'SUPPLIER_UNAVAILABLE',
    });
    await expect(service.getHotelDetails('100')).resolves.toMatchObject({
      id: '100',
      source: 'live',
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('returns saved static hotel content during a supplier outage without refreshing its age', async () => {
    const { service, database, read } = setup();
    database.tboHotel.findUnique.mockResolvedValue({
      active: true,
      content: hotel,
      detailsRefreshedAt: new Date(0),
    });
    read.mockRejectedValue(new DomainError('SUPPLIER_UNAVAILABLE', 'Unavailable', 503));
    await expect(service.getHotelDetails('100')).resolves.toEqual(hotel);
    expect(database.tboHotel.update).not.toHaveBeenCalled();
    expect(Logger.prototype.warn).toHaveBeenCalledWith({
      supplier: 'TBO',
      operation: 'catalog-details-stale',
      code: 'SUPPLIER_UNAVAILABLE',
    });
  });

  it('reports an invalid detail response even when older hotel content exists', async () => {
    const { service, database, read } = setup();
    database.tboHotel.findUnique.mockResolvedValue({
      active: true,
      content: hotel,
      detailsRefreshedAt: new Date(0),
    });
    read.mockResolvedValue({ Status: { Code: 200 }, HotelDetails: [{}] });
    await expect(service.getHotelDetails('100')).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
  });

  it('saves only normalized content and preserves destination content when enriching a known hotel', async () => {
    const { service, database, read } = setup();
    database.tboHotel.findUnique.mockResolvedValue({
      content: {
        ...hotel,
        city: 'Destination',
        countryCode: 'SA',
        images: ['https://media.example.test/hotel.jpg'],
        facilities: ['Pool'],
      },
      detailsRefreshedAt: null,
    });
    read.mockResolvedValue({
      ...details,
      HotelDetails: [
        {
          ...details.HotelDetails[0],
          Description: '<script>private()</script><p>Nice hotel</p>',
          BookingCode: 'private-token',
        },
      ],
    });
    await expect(service.getHotelDetails('100')).resolves.toMatchObject({
      city: 'Destination',
      countryCode: 'SA',
      description: 'Nice hotel',
      images: ['https://media.example.test/hotel.jpg'],
      facilities: ['Pool'],
    });
    expect(database.tboHotel.update).toHaveBeenCalledWith({
      where: { scope_id: { scope: service.scope, id: '100' } },
      data: expect.objectContaining({
        content: expect.objectContaining({ description: 'Nice hotel', city: 'Destination' }),
      }),
    });
    expect(JSON.stringify(database.tboHotel.update.mock.calls)).not.toContain('private-token');
  });

  it('keeps account and endpoint catalogues in different persistent/cache scopes', () => {
    const scope = setup().service.scope;
    expect(scope).toMatch(/^[a-f0-9]{64}$/);
    expect(scope).toBe(setup().service.scope);
    expect(scope).not.toBe(setup({ TBO_USERNAME: 'another' }).service.scope);
    expect(scope).not.toBe(setup({ TBO_BASE_URL: 'https://live.example.test/' }).service.scope);
  });

  it('reads a fresh selected hotel catalogue without supplier traffic and scopes every query', async () => {
    const { service, database, read } = setup();
    database.tboDestination.findUnique.mockResolvedValue({
      ...destination,
      hotelsRefreshedAt: new Date(),
    });
    database.tboHotel.findMany.mockResolvedValue([{ content: hotel }]);
    await expect(service.getCityHotels('123', '100')).resolves.toEqual([hotel]);
    expect(database.tboHotel.findMany).toHaveBeenCalledWith({
      where: {
        scope: service.scope,
        OR: [
          { destinationId: '123' },
          { memberships: { some: { destinationId: '123', active: true } } },
        ],
        active: true,
        id: '100',
      },
      select: { content: true },
      orderBy: { id: 'asc' },
    });
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'duplicate hotels',
      Hotels: [
        { HotelCode: '100', HotelName: 'Hotel' },
        { HotelCode: '100', HotelName: 'Again' },
      ],
    },
    { label: 'wrong city', Hotels: [{ HotelCode: '100', HotelName: 'Hotel', CityId: '999' }] },
    {
      label: 'wrong country',
      Hotels: [{ HotelCode: '100', HotelName: 'Hotel', CountryCode: 'AE' }],
    },
    { label: 'unnamed hotel with a different city', Hotels: [{ HotelCode: '100', CityId: '999' }] },
  ])('does not replace catalogue on $label', async ({ Hotels }) => {
    const { service, database, read } = setup();
    read.mockResolvedValue({ Status: { Code: 200 }, Hotels });
    await expect(service.syncCity('123')).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it('refreshes named siblings and uses verified property details for contradictory city-list rows', async () => {
    const { service, read, database } = setup();
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      Hotels: [
        { HotelCode: '100', HotelName: 'Faulty', CountryCode: 'US' },
        { HotelCode: '101', HotelName: 'Valid' },
        { HotelCode: '102', HotelName: 'Contradictory', CountryCode: 'TG' },
      ],
    });
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [
        { HotelCode: '100', HotelName: 'Confirmed', CityId: '123', CountryCode: 'SA' },
      ],
    });
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [
        { HotelCode: '102', HotelName: 'Contradictory', CityId: '123', CountryCode: 'TG' },
      ],
    });
    await expect(service.syncCity('123')).resolves.toBe(2);
    expect(database.$transaction).toHaveBeenCalledTimes(1);
    expect(Logger.prototype.warn).toHaveBeenCalledWith({
      supplier: 'TBO',
      operation: 'catalog-city-unverified-locations',
      count: 1,
    });
  });

  it('coalesces concurrent catalogue refreshes before writes', async () => {
    const { service, database, read } = setup();
    let release: (value: unknown) => void = () => undefined;
    read.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const first = service.syncCity('123');
    const second = service.syncCity('123');
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    expect(read).toHaveBeenCalledWith('TBOHotelCodeList', {
      CityCode: '123',
      IsDetailedResponse: 'true',
    });
    release({ Status: { Code: 200 }, Hotels: [] });
    await expect(Promise.all([first, second])).resolves.toEqual([0, 0]);
    expect(database.$transaction).toHaveBeenCalledTimes(1);
  });

  it('serves last good static catalogue only for transient unavailability and logs a safe code', async () => {
    const { service, database, read } = setup();
    database.tboDestination.findUnique.mockResolvedValue({
      ...destination,
      hotelsRefreshedAt: new Date(0),
    });
    read.mockRejectedValue(new DomainError('SUPPLIER_UNAVAILABLE', 'upstream-secret', 503));
    await expect(service.syncCity('123')).resolves.toBe(1);
    expect(database.$transaction).not.toHaveBeenCalled();
    expect(Logger.prototype.warn).toHaveBeenCalledWith({
      supplier: 'TBO',
      operation: 'catalog-city-stale',
      code: 'SUPPLIER_UNAVAILABLE',
    });
    expect(JSON.stringify(vi.mocked(Logger.prototype.warn).mock.calls)).not.toContain(
      'upstream-secret',
    );
  });

  it.each(['SUPPLIER_AUTHENTICATION_FAILED', 'INVALID_SUPPLIER_RESPONSE'])(
    'does not conceal %s behind a stale catalogue',
    async (code) => {
      const { service, database, read } = setup();
      database.tboDestination.findUnique.mockResolvedValue({
        ...destination,
        hotelsRefreshedAt: new Date(0),
      });
      read.mockRejectedValue(new DomainError(code, 'Failure', 503));
      await expect(service.syncCity('123')).rejects.toMatchObject({ code });
    },
  );

  it('does not coalesce destination imports for different country sets', async () => {
    const { service, read } = setup();
    read.mockImplementation(async (operation, body) =>
      operation === 'CountryList'
        ? {
            Status: { Code: 200 },
            CountryList: [
              { Code: 'SA', Name: 'Saudi Arabia' },
              { Code: 'AE', Name: 'United Arab Emirates' },
            ],
          }
        : {
            Status: { Code: 200 },
            CityList: [{ Code: body.CountryCode === 'SA' ? '123' : '456', Name: 'City' }],
          },
    );
    await expect(
      Promise.all([service.syncDestinations(['SA']), service.syncDestinations(['AE'])]),
    ).resolves.toEqual([
      { countries: 1, destinations: 1 },
      { countries: 1, destinations: 1 },
    ]);
    expect(read).toHaveBeenCalledWith('CityList', { CountryCode: 'SA' });
    expect(read).toHaveBeenCalledWith('CityList', { CountryCode: 'AE' });
  });

  it('imports worldwide country names while fetching city lists only for requested countries', async () => {
    const { service, database, read } = setup();
    read.mockImplementation(async (operation) =>
      operation === 'CountryList'
        ? {
            Status: { Code: 200 },
            CountryList: [
              { Code: 'TR', Name: 'Türkiye' },
              { Code: 'FR', Name: 'France' },
            ],
          }
        : { Status: { Code: 200 }, CityList: [] },
    );
    await service.syncDestinations(['TR']);
    expect(JSON.stringify(database.$executeRaw.mock.calls)).toContain('France');
    expect(read).toHaveBeenCalledWith('CityList', { CountryCode: 'TR' });
    expect(read).not.toHaveBeenCalledWith('CityList', { CountryCode: 'FR' });
  });
});

describe('catalogue suggestions', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('avoids all database and supplier reads for less than two normalized characters', async () => {
    const { service, database, read, cache } = setup();
    await expect(service.getSuggestions({ query: ' A ', limit: 8 })).resolves.toEqual({
      source: 'live',
      suggestions: [],
    });
    expect(database.tboDestination.findMany).not.toHaveBeenCalled();
    expect(cache.get).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it('orders active featured hotels before applying the requested limit and uses their canonical cities', async () => {
    const { service, database, read, cache } = setup();
    const ids = ['1287473', '1376948', '1013588', '5021318'];
    const hotels = ids.map((id, index) => ({
      id,
      name: `Catalogue property ${index}`,
      destination: {
        id: String(30 + index),
        name: `City ${index}`,
        countryCode: 'GB',
        country: { name: 'United Kingdom' },
      },
      content: { destinationId: 'outdated', images: [`https://example.test/${id}.jpg`] },
    }));
    database.tboHotel.findMany.mockResolvedValue(hotels.reverse());
    const items = await service.getSuggestions({ query: ' ', featured: 'hotels', limit: 2 });
    expect(items.suggestions).toMatchObject([
      {
        id: '1287473',
        name: 'Catalogue property 0',
        destinationId: '30',
        destinationName: 'City 0',
        countryCode: 'GB',
        image: 'https://example.test/1287473.jpg',
      },
      { id: '1376948', name: 'Catalogue property 1', destinationId: '31' },
    ]);
    expect(database.tboHotel.findMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: {
          scope: service.scope,
          active: true,
          destination: { active: true },
          id: { in: ids },
        },
        take: 4,
      }),
    );
    const key = expect.stringContaining(`tbo:suggestions:featured:v5:${service.scope}:`);
    expect(cache.get).toHaveBeenCalledExactlyOnceWith(key);
    expect(cache.set).toHaveBeenCalledExactlyOnceWith(key, JSON.stringify(items), 'EX', 300);
    expect(read).not.toHaveBeenCalled();
  });

  it('omits unavailable featured hotels without padding partial matches with unrelated properties', async () => {
    const { service, database, read } = setup();
    database.tboHotel.findMany.mockResolvedValue([
      {
        id: '5021318',
        name: 'Only active property',
        destination: { ...destination, country: { name: 'Saudi Arabia' } },
      },
    ]);
    const items = await service.getSuggestions({ query: '', featured: 'hotels', limit: 12 });
    expect(items.suggestions).toMatchObject([{ id: '5021318', destinationId: destination.id }]);
    expect(database.tboHotel.findMany).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
  });

  it('falls back to bounded active hotels with safe thumbnails when no featured IDs match', async () => {
    const { service, database, read } = setup();
    const destination = {
      id: '23',
      name: 'London',
      countryCode: 'GB',
      country: { name: 'United Kingdom' },
    };
    database.tboHotel.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      {
        id: '80',
        name: 'Green Hotel',
        destination,
        content: { images: ['invalid', 'https://example.test/green.jpg'], supplierToken: 'hidden' },
      },
      {
        id: '90',
        name: 'Park Hotel',
        destination,
        content: { images: ['https://user:secret@example.test/private.jpg'] },
      },
    ]);
    const items = await service.getSuggestions({ query: '', featured: 'hotels', limit: 8 });
    expect(items.suggestions).toMatchObject([
      { id: '80', type: 'hotel', image: 'https://example.test/green.jpg' },
      { id: '90', type: 'hotel' },
    ]);
    expect(items.suggestions[1]).not.toHaveProperty('image');
    expect(JSON.stringify(items)).not.toContain('hidden');
    expect(database.tboHotel.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { scope: service.scope, active: true, destination: { active: true } },
        orderBy: { id: 'asc' },
        take: 4,
      }),
    );
    expect(read).not.toHaveBeenCalled();
  });

  it('respects smaller fallback limits and leaves an empty catalogue uncached', async () => {
    const { service, database, read, cache } = setup();
    const items = await service.getSuggestions({ query: '', featured: 'hotels', limit: 1 });
    expect(items.suggestions).toEqual([]);
    expect(database.tboHotel.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ take: 1 }),
    );
    expect(cache.set).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it('reads cached normalized suggestions without querying the supplier or database', async () => {
    const { service, database, read, cache } = setup();
    const result = {
      source: 'live',
      suggestions: [
        {
          id: '123',
          type: 'destination',
          name: 'Riyadh',
          destinationId: '123',
          destinationName: 'Riyadh',
          countryCode: 'SA',
          countryName: 'Saudi Arabia',
        },
      ],
    };
    cache.get.mockResolvedValue(JSON.stringify(result));
    await expect(
      service.getSuggestions({ query: 'RIYADH', featured: 'hotels', limit: 8 }),
    ).resolves.toEqual(result);
    expect(database.tboDestination.findMany).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(cache.get).toHaveBeenCalledWith(
      expect.stringContaining(`tbo:suggestions:v4:${service.scope}:`),
    );
  });

  it('escapes SQL wildcards, bounds both indexed queries, and never calls suppliers on a cache miss', async () => {
    const { service, database, read, cache } = setup();
    await service.getSuggestions({ query: '100%_', limit: 8 });
    expect(database.tboDestination.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          scope: service.scope,
          active: true,
          searchText: { contains: '100\\%\\_' },
        },
        take: 8,
      }),
    );
    expect(database.tboHotel.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 8 }));
    expect(cache.set).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it('uses prefix matching for two-letter queries and ranks exact hotel names ahead of partial destinations', async () => {
    const { service, database, read, cache } = setup();
    database.tboDestination.findMany.mockResolvedValue([
      { id: '123', name: 'Ab City', countryCode: 'SA', country: { name: 'Saudi Arabia' } },
    ]);
    database.tboHotel.findMany.mockResolvedValue([
      {
        id: '100',
        name: 'Ab',
        destination: {
          id: '123',
          name: 'Ab City',
          countryCode: 'SA',
          country: { name: 'Saudi Arabia' },
        },
      },
    ]);
    const result = await service.getSuggestions({ query: 'AB', limit: 1 });
    expect(result.suggestions.map((item) => item.id)).toEqual(['100']);
    expect(database.tboDestination.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ searchText: { startsWith: 'ab' } }),
      }),
    );
    expect(cache.set).toHaveBeenCalledWith(expect.any(String), JSON.stringify(result), 'EX', 300);
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps both suggestion groups visible for a shared prefix without displacing stronger exact matches', async () => {
    const { service, database } = setup();
    const city = { id: '1', name: 'York', countryCode: 'GB', country: { name: 'United Kingdom' } };
    database.tboDestination.findMany.mockResolvedValue([
      city,
      { ...city, id: '2', name: 'York Beach' },
      { ...city, id: '3', name: 'York Harbour' },
    ]);
    database.tboHotel.findMany.mockResolvedValue([
      { id: '9', name: 'York Inn', destination: city },
    ]);
    const { suggestions } = await service.getSuggestions({ query: 'York', limit: 2 });
    expect(suggestions.map((item) => item.id)).toEqual(['1', '9']);
    database.tboDestination.findMany.mockResolvedValue([city, { ...city, id: '4' }]);
    const exact = await service.getSuggestions({ query: 'York', limit: 2 });
    expect(exact.suggestions.map((item) => item.id)).toEqual(['1', '4']);
  });

  it('falls back to database on corrupt cache while logging safely', async () => {
    const { service, database, cache } = setup();
    cache.get.mockResolvedValue('private-invalid-json');
    await expect(service.getSuggestions({ query: 'Riyadh', limit: 8 })).resolves.toEqual({
      source: 'live',
      suggestions: [],
    });
    expect(database.tboDestination.findMany).toHaveBeenCalledTimes(2);
    expect(Logger.prototype.warn).toHaveBeenCalledWith({
      supplier: 'TBO',
      operation: 'catalog-suggestion-cache-read',
      code: 'CATALOG_UNAVAILABLE',
    });
  });

  it('propagates database failure instead of claiming there are no matches', async () => {
    const { service, database } = setup();
    const unavailable = new Error('database unavailable');
    database.tboDestination.findMany.mockRejectedValue(unavailable);
    await expect(service.getSuggestions({ query: 'Riyadh', limit: 8 })).rejects.toBe(unavailable);
  });

  it('retains exact prefix matches when alphabetical substring results fill the query limit', async () => {
    const { service, database } = setup();
    const country = { name: 'United Kingdom' };
    database.tboDestination.findMany.mockImplementation(
      async (query: { where: { searchText?: { startsWith?: string } } }) =>
        query.where.searchText?.startsWith
          ? [{ id: '123', name: 'York', countryCode: 'GB', country }]
          : Array.from({ length: 12 }, (_, index) => ({
              id: String(200 + index),
              name: `New York ${index}`,
              countryCode: 'GB',
              country,
            })),
    );
    const result = await service.getSuggestions({ query: 'York', limit: 12 });
    expect(result.suggestions).toHaveLength(12);
    expect(result.suggestions[0]).toMatchObject({ id: '123', name: 'York' });
  });

  it('looks up numeric identifiers directly without broad substring matches', async () => {
    const { service, database } = setup();
    await service.getSuggestions({ query: '123', limit: 8 });
    expect(database.tboDestination.findMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: { scope: service.scope, active: true, id: '123' },
        take: 8,
      }),
    );
    expect(database.tboHotel.findMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: { scope: service.scope, active: true, destination: { active: true }, id: '123' },
        take: 8,
      }),
    );
  });

  it.each(['Turkey', 'TURKEY', 'türkiye', 'Tr', 'country:TR'])(
    'suggests the complete country for %s without supplier traffic',
    async (query) => {
      const { service, database, read } = setup();
      database.tboCountry.findMany.mockResolvedValue([{ code: 'TR', name: 'Türkiye' }]);
      const result = await service.getSuggestions({ query, limit: 10 });
      expect(result.suggestions[0]).toMatchObject({
        type: 'country',
        id: 'country:TR',
        destinationId: 'country:TR',
        countryCode: 'TR',
      });
      expect(read).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['makkah', 'mecca'],
    ['madinah', 'medina'],
  ])(
    'includes the Saudi alternate spelling for %s in published hotel searches',
    async (query, alternate) => {
      const { service, database } = setup();
      await service.browseHotels({ query, page: 1, pageSize: 20 });
      expect(database.tboHotel.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              {
                destination: {
                  OR: [
                    { searchText: { contains: query } },
                    { countryCode: 'SA', searchText: { in: expect.arrayContaining([alternate]) } },
                  ],
                },
              },
            ]),
          }),
        }),
      );
    },
  );

  it('filters published catalogue content by name and stars before counting and paginating', async () => {
    const { service, database } = setup();
    const query = { query: '', page: 2, pageSize: 5, name: 'Café', stars: '5,4' };
    await service.browseHotels(query);
    const where = expect.objectContaining({
      searchText: { contains: 'cafe' },
      AND: [
        {
          OR: [
            { content: { path: ['starRating'], equals: 5 } },
            { content: { path: ['starRating'], equals: 4 } },
          ],
        },
      ],
    });
    expect(database.tboHotel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 5, take: 5 }),
    );
    expect(database.tboHotel.count).toHaveBeenCalledWith({ where });
  });

  it('serves persisted content while supplier reads are disabled', async () => {
    const { service, read, database } = setup({ TBO_READS_ENABLED: false });
    database.tboHotel.findMany.mockResolvedValue([{ content: hotel }]);
    await expect(service.browseHotels({ query: '', page: 1, pageSize: 20 })).resolves.toMatchObject(
      {
        hotels: [hotel],
        syncing: false,
      },
    );
    expect(read).not.toHaveBeenCalled();
  });
});

describe('real catalogue name resolution and browsing', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function knownCatalog() {
    const result = setup();
    result.database.tboCountry.findMany.mockResolvedValue([
      { code: 'TR', name: 'Türkiye', destinationsRefreshedAt: new Date() },
    ]);
    return result;
  }

  it.each(['Turkey', 'TURKEY', 'türkiye', 'Tr', 'country:TR'])(
    'resolves %s across every country city rather than the first suggestion',
    async (destinationName) => {
      const { service, database } = knownCatalog();
      database.tboDestination.findMany.mockResolvedValue([{ id: '123' }, { id: '456' }]);
      const load = vi
        .spyOn(service, 'getCityHotels')
        .mockImplementation(async (id) => [{ ...hotel, id: id === '123' ? '100' : '200' }]);
      expect((await service.getSearchHotels(destinationName)).map((item) => item.id)).toEqual([
        '100',
        '200',
      ]);
      expect(load).toHaveBeenCalledTimes(2);
      expect(database.tboDestination.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { scope: service.scope, active: true, countryCode: 'TR' },
        }),
      );
    },
  );

  it('uses a unique Saudi city alias before hotel-name matches and preserves ambiguity for duplicate cities', async () => {
    const { service, database } = knownCatalog();
    database.tboDestination.findMany.mockResolvedValue([
      { id: '123', name: 'Mecca', countryCode: 'SA' },
    ]);
    const load = vi.spyOn(service, 'getCityHotels').mockResolvedValue([hotel]);
    await service.getSearchHotels('Makkah');
    expect(load).toHaveBeenCalledExactlyOnceWith('123', undefined, undefined);
    expect(database.tboHotel.findMany).not.toHaveBeenCalled();
    database.tboDestination.findMany.mockResolvedValue([
      { id: '111', name: 'Medina', countryCode: 'US' },
      { id: '120', name: 'Madinah', countryCode: 'SA' },
    ]);
    await expect(service.getSearchHotels('Medina')).rejects.toMatchObject({
      code: 'AMBIGUOUS_DESTINATION',
    });
  });

  it('resolves a mixed-case city name and preserves selected hotel ownership filtering', async () => {
    const { service, database } = knownCatalog();
    database.tboDestination.findMany.mockResolvedValue([{ id: '123', name: 'İstanbul' }]);
    const load = vi.spyOn(service, 'getCityHotels').mockResolvedValue([hotel]);
    await expect(service.getSearchHotels('  ISTANBUL  ', '100')).resolves.toEqual([hotel]);
    expect(load).toHaveBeenCalledExactlyOnceWith('123', '100', undefined);
  });

  it('shares one catalogue lookup across calendar dates for 30 seconds without extending expiry', async () => {
    vi.useFakeTimers();
    const { service, database } = setup({ TBO_CATALOG_SYNC_ENABLED: true });
    database.tboCountry.findMany.mockResolvedValue([{ code: 'TR', name: 'Türkiye' }]);
    database.tboDestination.findMany.mockResolvedValue([{ id: '123', name: 'İstanbul' }]);
    database.tboHotel.findMany.mockResolvedValue([{ content: hotel }]);
    const [first, second] = await Promise.all([
      service.getSearchHotels('  ISTANBUL  ', '100', Date.now() + 5000),
      service.getSearchHotels('İstanbul', '100', Date.now() + 6000),
    ]);
    expect(first).toEqual([hotel]);
    expect(second).toEqual([hotel]);
    expect(first[0]).not.toBe(second[0]);
    vi.advanceTimersByTime(29_999);
    await expect(service.getSearchHotels('Istanbul', '100')).resolves.toEqual([hotel]);
    await expect(service.getSearchHotels('Istanbul', '100', Date.now())).rejects.toMatchObject({
      code: 'SUPPLIER_SEARCH_TIMEOUT',
    });
    expect(database.tboCountry.findMany).toHaveBeenCalledTimes(1);
    expect(database.tboDestination.findMany).toHaveBeenCalledTimes(1);
    expect(database.tboHotel.findMany).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    database.tboHotel.findMany.mockResolvedValue([]);
    await expect(service.getSearchHotels('Istanbul', '100')).resolves.toEqual([]);
    expect(database.tboHotel.findMany).toHaveBeenCalledTimes(2);
  });

  it('keeps property and destination membership separate and bypasses entire-city queries', async () => {
    const { service } = knownCatalog();
    const load = vi
      .spyOn(service, 'getCityHotels')
      .mockResolvedValueOnce([hotel])
      .mockResolvedValue([]);
    await expect(service.getSearchHotels('123', '100')).resolves.toEqual([hotel]);
    await expect(service.getSearchHotels('123', '101')).resolves.toEqual([]);
    await expect(service.getSearchHotels('456', '100')).resolves.toEqual([]);
    await expect(service.getSearchHotels('123')).resolves.toEqual([]);
    await expect(service.getSearchHotels('123')).resolves.toEqual([]);
    expect(load).toHaveBeenCalledTimes(5);
  });

  it('retries failed, missing and oversized catalogue matches', async () => {
    const { service } = knownCatalog();
    const failure = new DomainError('SUPPLIER_UNAVAILABLE', 'Unavailable', 503);
    const oversized = { ...hotel, description: 'x'.repeat(64 * 1024) };
    const load = vi
      .spyOn(service, 'getCityHotels')
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([oversized])
      .mockResolvedValue([hotel]);
    await expect(service.getSearchHotels('123', '100')).rejects.toBe(failure);
    await expect(service.getSearchHotels('123', '100')).resolves.toEqual([]);
    await expect(service.getSearchHotels('123', '100')).resolves.toEqual([oversized]);
    await expect(service.getSearchHotels('123', '100')).resolves.toEqual([hotel]);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('evicts the oldest property when the catalogue cache is full', async () => {
    const { service } = knownCatalog();
    const load = vi
      .spyOn(service, 'getCityHotels')
      .mockImplementation(async (_city, id) => [{ ...hotel, id: id ?? hotel.id }]);
    for (let id = 200; id < 265; id++) await service.getSearchHotels('123', String(id));
    await service.getSearchHotels('123', '264');
    expect(load).toHaveBeenCalledTimes(65);
    await service.getSearchHotels('123', '200');
    expect(load).toHaveBeenCalledTimes(66);
  });

  it('honours a shorter caller deadline without cancelling the original catalogue lookup', async () => {
    vi.useFakeTimers();
    const { service } = knownCatalog();
    const load = vi.spyOn(service, 'getCityHotels').mockImplementation(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      return [hotel];
    });
    const original = service.getSearchHotels('123', '100', Date.now() + 1000);
    const impatient = expect(
      service.getSearchHotels('123', '100', Date.now() + 5),
    ).rejects.toMatchObject({
      code: 'SUPPLIER_SEARCH_TIMEOUT',
    });
    await vi.advanceTimersByTimeAsync(5);
    await impatient;
    await vi.advanceTimersByTimeAsync(50);
    await expect(original).resolves.toEqual([hotel]);
    await expect(service.getSearchHotels('123', '100')).resolves.toEqual([hotel]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('resolves an exact hotel name before broader partial hotel names', async () => {
    const { service, database } = knownCatalog();
    database.tboHotel.findMany.mockResolvedValue([
      { id: '100', name: 'Grand Hotel', destinationId: '123' },
    ]);
    const load = vi.spyOn(service, 'getCityHotels').mockResolvedValue([hotel]);
    await service.getSearchHotels('GRAND HOTEL');
    expect(load).toHaveBeenCalledExactlyOnceWith('123', '100', undefined);
    expect(database.tboHotel.findMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ where: expect.objectContaining({ searchText: 'grand hotel' }) }),
    );
  });

  it('requires a specific suggestion for ambiguous city names', async () => {
    const { service, database } = knownCatalog();
    database.tboDestination.findMany.mockResolvedValue([
      { id: '123', name: 'York' },
      { id: '456', name: 'York' },
    ]);
    const load = vi.spyOn(service, 'getCityHotels');
    await expect(service.getSearchHotels('yOrK')).rejects.toMatchObject({
      code: 'AMBIGUOUS_DESTINATION',
    });
    expect(load).not.toHaveBeenCalled();
  });

  it('never returns a partial country when one city fails', async () => {
    const { service, database } = knownCatalog();
    database.tboDestination.findMany.mockResolvedValue([{ id: '123' }, { id: '456' }]);
    vi.spyOn(service, 'getCityHotels').mockImplementation(async (id) => {
      if (id === '456') throw new DomainError('SUPPLIER_UNAVAILABLE', 'Unavailable', 503);
      return [hotel];
    });
    await expect(service.getSearchHotels('Turkey')).rejects.toMatchObject({
      code: 'SUPPLIER_UNAVAILABLE',
    });
  });

  it('stops scheduling country cities after the first failure while settling in-flight reads', async () => {
    const { service, database } = knownCatalog();
    database.tboDestination.findMany.mockResolvedValue(
      Array.from({ length: 100 }, (_, i) => ({ id: String(i + 1) })),
    );
    const failure = new DomainError('SUPPLIER_AUTHENTICATION_FAILED', 'Unavailable', 503);
    const load = vi.spyOn(service, 'getCityHotels').mockImplementation(async (id) => {
      if (id === '1') throw failure;
      await new Promise<void>((resolve) => setTimeout(resolve, 1));
      return [];
    });
    await expect(service.getSearchHotels('Turkey')).rejects.toBe(failure);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('bounds country catalogue concurrency to three reads and enforces an already expired deadline', async () => {
    const { service, database } = knownCatalog();
    database.tboDestination.findMany.mockResolvedValue(
      Array.from({ length: 7 }, (_, i) => ({ id: String(i + 1) })),
    );
    let active = 0;
    let maximum = 0;
    const load = vi.spyOn(service, 'getCityHotels').mockImplementation(async (id) => {
      active++;
      maximum = Math.max(maximum, active);
      await new Promise<void>((resolve) => setTimeout(resolve, 1));
      active--;
      return [{ ...hotel, id }];
    });
    expect(await service.getSearchHotels('Turkey')).toHaveLength(7);
    expect(maximum).toBe(3);
    load.mockClear();
    await expect(
      service.getSearchHotels('Turkey', undefined, Date.now() - 1),
    ).rejects.toMatchObject({ code: 'SUPPLIER_SEARCH_TIMEOUT' });
    expect(load).not.toHaveBeenCalled();
  });

  it('paginates a country catalogue without prices or invented availability', async () => {
    const { service, database, read } = knownCatalog();
    database.tboDestination.findMany.mockResolvedValue([
      { id: '123', hotelsRefreshedAt: new Date() },
    ]);
    database.tboHotel.findMany.mockResolvedValue([{ content: hotel }]);
    database.tboHotel.count.mockResolvedValue(41);
    const result = await service.browseHotels({ query: 'TURKEY', page: 2, pageSize: 20 });
    expect(result).toMatchObject({
      source: 'live',
      hotels: [hotel],
      total: 41,
      page: 2,
      totalPages: 3,
      syncing: false,
    });
    expect(database.tboHotel.findMany).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: expect.objectContaining({ destination: { active: true, countryCode: 'TR' } }),
        skip: 20,
        take: 20,
      }),
    );
    expect(result.hotels[0]).not.toHaveProperty('rates');
    expect(read).not.toHaveBeenCalled();
  });

  it('uses the same normalized literal substring for hotel and city browsing', async () => {
    const { service, database } = knownCatalog();
    database.tboDestination.findMany.mockResolvedValue([
      { id: '123', hotelsRefreshedAt: new Date() },
    ]);
    await service.browseHotels({ query: 'MÁLAGA%_', page: 1, pageSize: 20 });
    expect(database.tboHotel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { searchText: { contains: 'malaga\\%\\_' } },
            { destination: { searchText: { contains: 'malaga\\%\\_' } } },
            {
              memberships: {
                some: {
                  active: true,
                  destination: { active: true, searchText: { contains: 'malaga\\%\\_' } },
                },
              },
            },
          ],
        }),
      }),
    );
  });

  it('does not wait on a background city refresh past the caller deadline', async () => {
    const { service, read } = knownCatalog();
    let release: (value: unknown) => void = () => undefined;
    read.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const background = service.syncCity('123');
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await expect(service.getCityHotels('123', undefined, Date.now() + 5)).rejects.toMatchObject({
      code: 'SUPPLIER_SEARCH_TIMEOUT',
    });
    release({ Status: { Code: 200 }, Hotels: [] });
    await background;
  });

  it('loads an unpopulated worldwide country directory before resolving its complete inventory', async () => {
    const { service, database } = knownCatalog();
    database.tboCountry.findMany.mockResolvedValue([
      { code: 'FR', name: 'France', destinationsRefreshedAt: null },
    ]);
    const directory = vi
      .spyOn(service, 'syncDestinations')
      .mockResolvedValue({ countries: 1, destinations: 1 });
    database.tboDestination.findMany.mockResolvedValue([{ id: '999', hotelsRefreshedAt: null }]);
    const load = vi.spyOn(service, 'getCityHotels').mockResolvedValue([hotel]);
    const deadline = Date.now() + 1000;
    expect(await service.getSearchHotels('FRANCE', undefined, deadline)).toEqual([hotel]);
    expect(directory).toHaveBeenCalledExactlyOnceWith(['FR'], false, deadline);
    expect(load).toHaveBeenCalledExactlyOnceWith('999', undefined, deadline);
  });

  it.each(['', 'France', 'Unknown hotel name'])(
    'never starts supplier imports from browsing %s',
    async (query) => {
      const { service, database, read } = knownCatalog();
      database.tboHotel.findMany.mockResolvedValue([{ content: hotel }]);
      const directory = vi.spyOn(service, 'syncDestinations');
      const city = vi.spyOn(service, 'syncCity');
      await expect(service.browseHotels({ query, page: 1, pageSize: 20 })).resolves.toMatchObject({
        hotels: [hotel],
        syncing: false,
      });
      expect(directory).not.toHaveBeenCalled();
      expect(city).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    },
  );

  it('reads progress from durable state and keeps last-good hotels after a failed run', async () => {
    const { service, database, read } = knownCatalog();
    database.tboHotel.findMany.mockResolvedValue([{ content: hotel }]);
    database.tboCatalogSyncRun.findFirst
      .mockResolvedValueOnce({ status: 'RUNNING' })
      .mockResolvedValueOnce({ status: 'FAILED' });
    const input = { query: '', page: 1, pageSize: 20 };
    await expect(service.browseHotels(input)).resolves.toMatchObject({
      hotels: [hotel],
      syncing: true,
    });
    await expect(service.browseHotels(input)).resolves.toMatchObject({
      hotels: [hotel],
      syncing: false,
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('uses persisted city inventory when durable synchronization is enabled', async () => {
    const { service, database, read } = setup({ TBO_CATALOG_SYNC_ENABLED: true });
    database.tboHotel.findMany.mockResolvedValue([{ content: hotel }]);
    await expect(service.getCityHotels('123')).resolves.toEqual([hotel]);
    expect(read).not.toHaveBeenCalled();
  });
});
