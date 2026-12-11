import { randomUUID } from 'node:crypto';

import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { DomainError } from '../src/common/errors/domain-error';
import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import type { RedisService } from '../src/infrastructure/redis/redis.service';
import type { TboClient } from '../src/modules/tbo/tbo.client';
import { TboCatalogService } from '../src/modules/tbo/tbo-catalog.service';
import {
  CATALOG_SYNC_INTERVAL_MS,
  TboCatalogSyncService,
} from '../src/modules/tbo/tbo-catalog-sync.service';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.toLowerCase().includes('test'))
  throw new Error('Catalogue synchronization tests require a dedicated TEST_DATABASE_URL.');
const database = new DatabaseService(new ConfigService<Environment, true>({ DATABASE_URL: url }));
const scopes: string[] = [];
const actors: string[] = [];

function fixture(overrides: Partial<Environment> = {}) {
  const config = new ConfigService<Environment, true>({
    TBO_BASE_URL: 'https://supplier.example.test/HotelAPI',
    TBO_USERNAME: `sync-test-${randomUUID()}`,
    TBO_READS_ENABLED: true,
    TBO_CATALOG_SYNC_ENABLED: true,
    TBO_CATALOG_SYNC_CONCURRENCY: 2,
    TBO_CATALOG_SYNC_REQUESTS_PER_SECOND: 2,
    TBO_CATALOG_SYNC_DETAILS_ENABLED: false,
    TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED: false,
    ...overrides,
  });
  const read = vi.fn<TboClient['read']>().mockImplementation(async (operation, body) => {
    switch (operation) {
      case 'CountryList':
        return { Status: { Code: 200 }, CountryList: [{ Code: 'ES', Name: 'Spain' }] };
      case 'CityList':
        return { Status: { Code: 200 }, CityList: [{ Code: '100', Name: 'Málaga' }] };
      case 'TBOHotelCodeList':
        expect(body).toEqual({ CityCode: '100', IsDetailedResponse: 'true' });
        return {
          Status: { Code: 200 },
          Hotels: [{ HotelCode: '200', HotelName: 'Hotel', CityId: '100', CountryCode: 'ES' }],
        };
      case 'HotelDetails':
        return {
          Status: { Code: 200 },
          HotelDetails: [
            {
              HotelCode: body.Hotelcodes,
              HotelName: 'Detailed hotel',
              CityId: '100',
              CountryCode: 'ES',
              Description: 'Full description',
              Images: ['https://example.test/image.jpg'],
              BookingCode: 'must-not-be-persisted',
            },
          ],
        };
      default:
        throw new Error('Unexpected supplier operation');
    }
  });
  const client = { read } as unknown as TboClient;
  const catalog = new TboCatalogService(database, client, config, { client: {} } as RedisService);
  scopes.push(catalog.scope);
  const worker = () => new TboCatalogSyncService(database, client, config, catalog);
  const sync = worker();
  const step = async (selected = sync) => {
    // Advance only this fixture's dispatch clock, keeping the real claim logic.
    await database.tboCatalogSyncSchedule.updateMany({
      where: { scope: catalog.scope },
      data: { nextDispatchAt: new Date(0) },
    });
    await selected.tick();
    await selected.drain();
  };
  const finish = async (selected = sync) => {
    for (let index = 0; index < 20; index++) {
      await step(selected);
      const status = await selected.status();
      if (status.run?.status !== 'RUNNING') return status;
    }
    throw new Error('Fixture did not complete within its expected task bound');
  };
  return { sync, worker, config, read, catalog, step, finish };
}

describe('durable fifteen-day catalogue synchronization', () => {
  beforeAll(async () => {
    await database.$connect();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => vi.clearAllMocks());
  afterAll(async () => {
    await database.auditLog.deleteMany({ where: { userId: { in: actors } } });
    await database.user.deleteMany({ where: { id: { in: actors } } });
    await database.tboCatalogSyncRun.deleteMany({ where: { scope: { in: scopes } } });
    await database.tboCatalogSyncSchedule.deleteMany({ where: { scope: { in: scopes } } });
    await database.tboHotel.deleteMany({ where: { scope: { in: scopes } } });
    await database.tboDestination.deleteMany({ where: { scope: { in: scopes } } });
    await database.tboCountry.deleteMany({ where: { scope: { in: scopes } } });
    await database.$disconnect();
    vi.restoreAllMocks();
  });

  it('creates one logical run across replicas and resumes checkpoints after restart', async () => {
    const { sync, worker, catalog, read, finish } = fixture();
    const replica = worker();
    await Promise.all([sync.tick(), replica.tick()]);
    await Promise.all([sync.drain(), replica.drain()]);
    expect(await database.tboCatalogSyncRun.count({ where: { scope: catalog.scope } })).toBe(1);
    expect(read.mock.calls.filter(([operation]) => operation === 'CountryList')).toHaveLength(1);
    const schedule = await database.tboCatalogSyncSchedule.findUniqueOrThrow({
      where: { scope: catalog.scope },
    });
    const run = await database.tboCatalogSyncRun.findFirstOrThrow({
      where: { scope: catalog.scope },
    });
    expect(schedule.nextRunAt.getTime() - run.scheduledFor.getTime()).toBe(
      CATALOG_SYNC_INTERVAL_MS,
    );
    const result = await finish(worker());
    expect(result.run?.status).toBe('SUCCEEDED');
    expect(result.run?.tasks.succeeded).toBe(3);
    expect(result.lastSucceededAt).not.toBeNull();
    expect(await database.tboHotel.count({ where: { scope: catalog.scope, active: true } })).toBe(
      1,
    );
    await worker().tick();
    expect(await database.tboCatalogSyncRun.count({ where: { scope: catalog.scope } })).toBe(1);
    for (const call of read.mock.calls) expect(call[3]).toEqual({ retry: false });
  });

  it('persists single-hotel details without raw supplier fields or rates', async () => {
    const { finish, catalog, read } = fixture({ TBO_CATALOG_SYNC_DETAILS_ENABLED: true });
    const result = await finish();
    expect(result.run?.tasks.succeeded).toBe(4);
    const hotel = await database.tboHotel.findUniqueOrThrow({
      where: { scope_id: { scope: catalog.scope, id: '200' } },
    });
    expect(hotel.content).toMatchObject({
      name: 'Detailed hotel',
      description: 'Full description',
    });
    expect(JSON.stringify(hotel.content)).not.toContain('must-not-be-persisted');
    expect(hotel.content).not.toHaveProperty('rates');
    expect(read).toHaveBeenCalledWith(
      'HotelDetails',
      { Hotelcodes: '200', Language: 'EN' },
      expect.any(Number),
      { retry: false },
    );
  });

  it('retains unseen hotels without verified completeness even after a successful refresh', async () => {
    const { finish, catalog } = fixture();
    await finish();
    await database.tboHotel.create({
      data: {
        scope: catalog.scope,
        id: '201',
        destinationId: '100',
        name: 'Preserved hotel',
        searchText: 'preserved hotel',
        content: { id: '201', name: 'Preserved hotel', images: [], facilities: [] },
        refreshedAt: new Date(),
      },
    });
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextRunAt: new Date() },
    });
    await finish();
    expect(
      (
        await database.tboHotel.findUniqueOrThrow({
          where: { scope_id: { scope: catalog.scope, id: '201' } },
        })
      ).active,
    ).toBe(true);
  });

  it('keeps last-good content on a partial failure and removes stale hotels only after the same run is repaired', async () => {
    const { finish, catalog, read, sync, step } = fixture({
      TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED: true,
    });
    await finish();
    await database.tboHotel.create({
      data: {
        scope: catalog.scope,
        id: '201',
        destinationId: '100',
        name: 'Previous hotel',
        searchText: 'previous hotel',
        content: { id: '201', name: 'Previous hotel', images: [], facilities: [] },
        refreshedAt: new Date(),
      },
    });
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextRunAt: new Date() },
    });
    await step(); // countries
    await step(); // cities
    read.mockResolvedValueOnce({ Status: { Code: 200 }, Hotels: [{ HotelCode: 'invalid-code' }] });
    await step(); // invalid city payload must preserve old content
    const failed = await sync.status();
    expect(failed.run?.status).toBe('FAILED');
    expect(await database.tboHotel.count({ where: { scope: catalog.scope, active: true } })).toBe(
      2,
    );
    const actor = await database.user.create({
      data: { clerkId: `catalog-admin-${randomUUID()}`, role: 'ADMIN' },
    });
    actors.push(actor.id);
    await sync.retry(actor.id);
    const completed = await finish();
    expect(completed.run?.id).toBe(failed.run?.id);
    expect(completed.run?.status).toBe('SUCCEEDED');
    expect(
      (
        await database.tboHotel.findUniqueOrThrow({
          where: { scope_id: { scope: catalog.scope, id: '201' } },
        })
      ).active,
    ).toBe(false);
    expect(
      await database.auditLog.count({
        where: { userId: actor.id, action: 'CATALOG_SYNC_RETRIED' },
      }),
    ).toBe(1);
  });

  it('publishes unaffected cities and keeps the run incomplete when one city has invalid content', async () => {
    const { sync, read, catalog, step, finish } = fixture();
    await step();
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      CityList: [
        { Code: '100', Name: 'First city' },
        { Code: '101', Name: 'Second city' },
      ],
    });
    await step();
    const run = await database.tboCatalogSyncRun.findFirstOrThrow({
      where: { scope: catalog.scope },
    });
    await database.tboCatalogSyncTask.updateMany({
      where: { runId: run.id, kind: 'CITY', targetId: '101' },
      data: { createdAt: new Date(0) },
    });
    read.mockResolvedValueOnce({ Status: { Code: 200 }, Hotels: [{ HotelCode: 'invalid' }] });
    await step();
    expect((await sync.status()).run).toMatchObject({
      status: 'RUNNING',
      tasks: { failed: 1, pending: 1 },
    });
    const status = await finish();
    expect(status.run).toMatchObject({ status: 'FAILED', tasks: { failed: 1, pending: 0 } });
    expect(status.lastSucceededAt).toBeNull();
    expect(
      await database.tboHotel.count({
        where: { scope: catalog.scope, destinationId: '100', active: true },
      }),
    ).toBe(1);
  });

  it('keeps a previously named hotel seen without a name during a verified complete refresh', async () => {
    const { finish, catalog, read, step } = fixture({
      TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED: true,
    });
    await finish();
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextRunAt: new Date() },
    });
    await step();
    await step();
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      Hotels: [
        { HotelCode: '200', CountryCode: '', HotelRating: 'All' },
        { HotelCode: '201', HotelName: 'Second hotel', CountryCode: 'es' },
        { HotelCode: '202' },
      ],
    });
    await step();
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [{ HotelCode: '202', HotelName: '', CityId: '0', CountryCode: '' }],
    });
    const completed = await finish();
    expect(completed.run).toMatchObject({ status: 'SUCCEEDED', unavailableHotelNames: 1 });
    expect(read.mock.calls.filter(([operation]) => operation === 'HotelDetails')).toHaveLength(1);
    const hotels = await database.tboHotel.findMany({
      where: { scope: catalog.scope },
      orderBy: { id: 'asc' },
      select: { id: true, name: true, active: true, lastSeenSyncRunId: true },
    });
    expect(hotels).toEqual([
      { id: '200', name: 'Hotel', active: true, lastSeenSyncRunId: completed.run?.id },
      { id: '201', name: 'Second hotel', active: true, lastSeenSyncRunId: completed.run?.id },
    ]);
  });

  it('resolves country names in list and detail fields only against the scoped TBO directory', async () => {
    const { finish, catalog, read } = fixture();
    read.mockImplementation(async (operation, body) => {
      if (operation === 'CountryList')
        return { Status: { Code: 200 }, CountryList: [{ Code: 'IN', Name: 'India' }] };
      if (operation === 'CityList')
        return {
          Status: { Code: 200 },
          CityList: [
            { Code: '100', Name: 'Alwar' },
            { Code: '101', Name: 'Neemrana' },
          ],
        };
      if (operation === 'TBOHotelCodeList')
        return {
          Status: { Code: 200 },
          Hotels: [
            { HotelCode: '200', HotelName: 'Supplier property', CountryCode: 'India' },
            { HotelCode: '201', HotelName: 'Independent', CountryCode: 'IN' },
            ...(body.CityCode === '100'
              ? [{ HotelCode: '202', HotelName: 'Conflicting', CountryCode: 'Other country' }]
              : []),
          ],
        };
      return {
        Status: { Code: 200 },
        HotelDetails: [
          {
            HotelCode: body.Hotelcodes,
            HotelName: 'Detail property',
            CityId: '101',
            CountryCode: body.Hotelcodes === '202' ? 'Other country' : 'India',
          },
        ],
      };
    });
    expect((await finish()).run).toMatchObject({
      status: 'SUCCEEDED',
      unverifiedHotelLocations: 1,
    });
    for (const id of ['100', '101'])
      expect((await catalog.getCityHotels(id)).map((h) => [h.id, h.countryCode])).toEqual([
        ['200', 'IN'],
        ['201', 'IN'],
      ]);
    await expect(catalog.getHotelDetails('200')).resolves.toMatchObject({
      id: '200',
      countryCode: 'IN',
      name: 'Detail property',
    });
    await expect(catalog.getHotelDetails('202')).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
  });

  it('publishes valid siblings and independently confirms or records disputed property locations', async () => {
    const { finish, catalog, read, step } = fixture({
      TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED: true,
    });
    await finish();
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextRunAt: new Date() },
    });
    await step();
    await step();
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      Hotels: [
        { HotelCode: '200', HotelName: 'Rejected name', CountryCode: 'TG' },
        { HotelCode: '201', HotelName: 'List name', CountryCode: 'US' },
        { HotelCode: '202', HotelName: 'Valid sibling', CountryCode: 'ES' },
        { HotelCode: '203', HotelName: 'Conflicting hotel', CityId: '999' },
      ],
    });
    await step();
    read.mockImplementation(async (operation, body) => {
      if (operation !== 'HotelDetails') throw Error('Unexpected operation');
      const code = String(body.Hotelcodes);
      return {
        Status: { Code: 200 },
        HotelDetails: [
          {
            HotelCode: code,
            HotelName: 'Detail name',
            CityId: '100',
            CountryCode: code === '201' ? 'ES' : 'TG',
          },
        ],
      };
    });
    const completed = await finish();
    expect(completed.run).toMatchObject({
      status: 'SUCCEEDED',
      unverifiedHotelLocations: 2,
      tasks: { failed: 0 },
    });
    const checks = await database.tboCatalogSyncTask.findMany({
      where: { runId: completed.run!.id, kind: 'LOCATION' },
      orderBy: { targetId: 'asc' },
      select: { targetId: true, status: true, unresolvedCityIds: true },
    });
    expect(checks).toEqual([
      { targetId: '200', status: 'UNVERIFIED_CITY', unresolvedCityIds: ['100'] },
      { targetId: '201', status: 'SUCCEEDED', unresolvedCityIds: [] },
      { targetId: '203', status: 'UNVERIFIED_CITY', unresolvedCityIds: ['100'] },
    ]);
    const hotels = await catalog.getCityHotels('100');
    expect(hotels.map((h) => [h.id, h.name]).sort()).toEqual([
      ['200', 'Hotel'],
      ['201', 'Detail name'],
      ['202', 'Valid sibling'],
    ]);
    expect(read.mock.calls.filter(([operation]) => operation === 'HotelDetails')).toHaveLength(3);
  });

  it('recovers one supplier name across two listed cities with a single HotelDetails request', async () => {
    const { read, catalog, finish } = fixture();
    read.mockImplementation(async (operation) => {
      switch (operation) {
        case 'CountryList':
          return { Status: { Code: 200 }, CountryList: [{ Code: 'ES', Name: 'Spain' }] };
        case 'CityList':
          return {
            Status: { Code: 200 },
            CityList: [
              { Code: '100', Name: 'City A' },
              { Code: '101', Name: 'City B' },
            ],
          };
        case 'TBOHotelCodeList':
          return { Status: { Code: 200 }, Hotels: [{ HotelCode: '200' }] };
        case 'HotelDetails':
          return {
            Status: { Code: 200 },
            HotelDetails: [
              {
                HotelCode: '200',
                HotelName: 'Supplier hotel',
                CityId: '101',
                CountryCode: 'ES',
                Images: ['https://example.test/room.jpg'],
                BookingCode: 'must-not-be-persisted',
              },
            ],
          };
        default:
          throw new Error('Unexpected operation');
      }
    });
    expect((await finish()).run).toMatchObject({ status: 'SUCCEEDED', unavailableHotelNames: 0 });
    expect(read.mock.calls.filter(([operation]) => operation === 'HotelDetails')).toHaveLength(1);
    for (const id of ['100', '101'])
      expect((await catalog.getCityHotels(id)).map((h) => h.id)).toEqual(['200']);
    const saved = await database.tboHotel.findUniqueOrThrow({
      where: { scope_id: { scope: catalog.scope, id: '200' } },
    });
    expect(saved).toMatchObject({
      destinationId: '101',
      name: 'Supplier hotel',
      content: { city: 'City B', images: ['https://example.test/room.jpg'] },
    });
    expect(JSON.stringify(saved.content)).not.toContain('must-not-be-persisted');
  });

  it('reviews an unnamed cross-country source separately and retains the independently verified city', async () => {
    const { read, catalog, finish } = fixture();
    read.mockImplementation(async (operation, body) => {
      if (operation === 'CountryList')
        return {
          Status: { Code: 200 },
          CountryList: [
            { Code: 'ES', Name: 'Spain' },
            { Code: 'PT', Name: 'Portugal' },
          ],
        };
      if (operation === 'CityList')
        return {
          Status: { Code: 200 },
          CityList:
            body.CountryCode === 'ES'
              ? [{ Code: '100', Name: 'Madrid' }]
              : [{ Code: '101', Name: 'Porto' }],
        };
      if (operation === 'TBOHotelCodeList')
        return {
          Status: { Code: 200 },
          Hotels:
            body.CityCode === '100'
              ? [{ HotelCode: '200' }]
              : [{ HotelCode: '201', HotelName: 'Independent hotel' }],
        };
      return {
        Status: { Code: 200 },
        HotelDetails: [
          { HotelCode: '200', HotelName: 'Real Porto hotel', CityId: '101', CountryCode: 'PT' },
        ],
      };
    });
    const completed = await finish();
    expect(completed.run).toMatchObject({
      status: 'SUCCEEDED',
      unverifiedHotelLocations: 1,
      tasks: { failed: 0 },
    });
    expect(await catalog.getCityHotels('100')).toEqual([]);
    expect((await catalog.getCityHotels('101')).map((h) => h.id)).toEqual(['200', '201']);
    const check = await database.tboCatalogSyncTask.findFirstOrThrow({
      where: { runId: completed.run!.id, kind: 'LOCATION' },
    });
    expect(check).toMatchObject({ targetId: '200', unresolvedCityIds: ['100'] });
  });

  it('links an earlier unnamed listing when another city later supplies its name', async () => {
    const { read, catalog, finish, sync, step } = fixture();
    await step();
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      CityList: [
        { Code: '100', Name: 'Old Town' },
        { Code: '101', Name: 'Town' },
      ],
    });
    await step();
    const runId = (await sync.status()).run!.id;
    const secondCity = { runId_kind_targetId: { runId, kind: 'CITY', targetId: '101' } };
    await database.tboCatalogSyncTask.update({
      where: secondCity,
      data: { availableAt: new Date(Date.now() + 60000) },
    });
    read.mockResolvedValueOnce({ Status: { Code: 200 }, Hotels: [{ HotelCode: '200' }] });
    await step();
    // SQL assigns the name check's default due time using PostgreSQL's clock.
    // Release that exact check while the second city's listing is still held back.
    await database.tboCatalogSyncTask.update({
      where: { runId_kind_targetId: { runId, kind: 'NAME', targetId: '200' } },
      data: { availableAt: new Date(0) },
    });
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [{ HotelCode: '200', CityId: '100', HotelName: '' }],
    });
    await step();
    expect((await sync.status()).run?.unavailableHotelNames).toBe(1);
    await database.tboCatalogSyncTask.update({
      where: secondCity,
      data: { availableAt: new Date(0) },
    });
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      Hotels: [{ HotelCode: '200', HotelName: 'Newly named hotel' }],
    });
    expect((await finish()).run).toMatchObject({ status: 'SUCCEEDED', unavailableHotelNames: 0 });
    expect(read.mock.calls.filter(([operation]) => operation === 'HotelDetails')).toHaveLength(1);
    for (const id of ['100', '101'])
      expect((await catalog.getCityHotels(id)).map((h) => h.name)).toEqual(['Newly named hotel']);
  });

  it('requires matching property identity before accepting a supplier name or an empty name', async () => {
    const { read, catalog, finish, step } = fixture();
    await step();
    await step();
    read.mockResolvedValueOnce({ Status: { Code: 200 }, Hotels: [{ HotelCode: '200' }] });
    await step();
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      HotelDetails: [{ HotelCode: '201', HotelName: '', CityId: '0' }],
    });
    expect((await finish()).run).toMatchObject({
      status: 'FAILED',
      lastError: 'INVALID_SUPPLIER_RESPONSE',
      unavailableHotelNames: 0,
    });
    expect(await database.tboHotel.count({ where: { scope: catalog.scope } })).toBe(0);
  });

  it('reassigns a property when a verified full run retains only its other listing', async () => {
    const { finish, read, catalog, sync } = fixture({
      TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED: true,
    });
    let retiredCity = '';
    read.mockImplementation(async (operation, body) => {
      if (operation === 'CountryList')
        return { Status: { Code: 200 }, CountryList: [{ Code: 'ES', Name: 'Spain' }] };
      if (operation === 'CityList')
        return {
          Status: { Code: 200 },
          CityList: [
            { Code: '100', Name: 'First city' },
            { Code: '101', Name: 'Second city' },
          ],
        };
      if (operation === 'TBOHotelCodeList')
        return {
          Status: { Code: 200 },
          Hotels:
            body.CityCode === retiredCity
              ? []
              : [{ HotelCode: '200', HotelName: 'Shared', CountryCode: 'ES' }],
        };
      throw Error('Unexpected operation');
    });
    await finish();
    const where = { scope_id: { scope: catalog.scope, id: '200' } };
    retiredCity = (await database.tboHotel.findUniqueOrThrow({ where })).destinationId;
    const retainedCity = retiredCity === '100' ? '101' : '100';
    expect((await catalog.getCityHotels(retiredCity)).length).toBe(1);
    expect((await catalog.getCityHotels(retainedCity)).length).toBe(1);
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextRunAt: new Date() },
    });
    await finish(sync);
    const hotel = await database.tboHotel.findUniqueOrThrow({ where });
    expect(hotel).toMatchObject({
      active: true,
      destinationId: retainedCity,
      content: { city: retainedCity === '100' ? 'First city' : 'Second city' },
    });
    expect(await catalog.getCityHotels(retiredCity)).toEqual([]);
    expect((await catalog.getCityHotels(retainedCity)).map((h) => h.id)).toEqual(['200']);
  });

  it('reclaims expired work and fences a late response from the old process', async () => {
    const { sync, worker, read, catalog } = fixture();
    let release: (value: unknown) => void = () => undefined;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await sync.tick();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const run = await database.tboCatalogSyncRun.findFirstOrThrow({
      where: { scope: catalog.scope },
    });
    await database.tboCatalogSyncTask.updateMany({
      where: { runId: run.id },
      data: { leaseExpiresAt: new Date(0) },
    });
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextDispatchAt: new Date(0) },
    });
    const replacement = worker();
    await replacement.tick();
    await replacement.drain();
    release({ Status: { Code: 200 }, CountryList: [{ Code: 'FR', Name: 'Stale response' }] });
    await sync.drain();
    expect(
      await database.tboCountry.findMany({
        where: { scope: catalog.scope },
        select: { code: true },
      }),
    ).toEqual([{ code: 'ES' }]);
    const task = await database.tboCatalogSyncTask.findUniqueOrThrow({
      where: { runId_kind_targetId: { runId: run.id, kind: 'DIRECTORY', targetId: 'all' } },
    });
    expect(task.status).toBe('SUCCEEDED');
    expect(task.attempts).toBe(2);
  });

  it('enforces shared pacing and concurrency across replicas', async () => {
    const { sync, worker, read, catalog, step } = fixture({ TBO_CATALOG_SYNC_CONCURRENCY: 1 });
    read.mockResolvedValueOnce({
      Status: { Code: 200 },
      CountryList: [
        { Code: 'ES', Name: 'Spain' },
        { Code: 'FR', Name: 'France' },
      ],
    });
    await step();
    const replica = worker();
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextDispatchAt: new Date(Date.now() + 60_000) },
    });
    await replica.tick();
    expect(read).toHaveBeenCalledTimes(1);
    let release: (value: unknown) => void = () => undefined;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextDispatchAt: new Date(0) },
    });
    await sync.tick();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await database.tboCatalogSyncSchedule.update({
      where: { scope: catalog.scope },
      data: { nextDispatchAt: new Date(0) },
    });
    await replica.tick();
    expect(read).toHaveBeenCalledTimes(2);
    release({ Status: { Code: 200 }, CityList: [] });
    await sync.drain();
  });

  it('retains failed work after bounded retries and never treats an empty global directory as success', async () => {
    const { sync, read, catalog, step } = fixture();
    read.mockRejectedValue(new DomainError('SUPPLIER_UNAVAILABLE', 'Unavailable', 503));
    for (let attempt = 0; attempt < 6; attempt++) {
      await step();
      await database.tboCatalogSyncTask.updateMany({
        where: { run: { scope: catalog.scope }, status: 'PENDING' },
        data: { availableAt: new Date(0) },
      });
    }
    expect((await sync.status()).run).toMatchObject({ status: 'FAILED', tasks: { failed: 1 } });
    await step();
    expect(read).toHaveBeenCalledTimes(6);
    const other = fixture();
    other.read.mockResolvedValue({ Status: { Code: 200 }, CountryList: [] });
    await other.step();
    expect((await other.sync.status()).run).toMatchObject({
      status: 'FAILED',
      lastError: 'INVALID_SUPPLIER_RESPONSE',
    });
  });
});
