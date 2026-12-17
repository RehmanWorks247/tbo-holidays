import { type HotelSearchRequest, quoteResponseSchema } from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import type { RedisService } from '../../infrastructure/redis/redis.service';
import type { HotelSupplier, SupplierRate } from '../hotels/hotel-supplier';
import type { PricingService } from '../pricing/pricing.service';
import { hotelSearchQuerySchema } from './search.schemas';
import { SearchService } from './search.service';

const criteria: HotelSearchRequest = {
  destination: '100',
  checkIn: '2100-01-01',
  checkOut: '2100-01-03',
  nationality: 'PK',
  currency: 'USD',
  rooms: [{ adults: 2, childrenAges: [] }],
};
const hotel = { id: '123', name: 'Test fixture hotel', images: [], facilities: [] };
const rate: SupplierRate = {
  hotelId: hotel.id,
  supplierRateId: 'private-supplier-reference',
  roomName: 'Double',
  mealType: 'Room_Only',
  refundable: false,
  price: { currency: 'USD', baseAmount: 10000, taxAmount: 1000, feeAmount: 0 },
  cancellationPolicies: [],
  terms: {
    roomNames: ['Double'],
    amenities: ['Wi-Fi'],
    promotions: [],
    rateConditions: ['Photo identification required at check-in.'],
    supplements: [
      {
        payment: 'at-property',
        description: 'City fee',
        amount: 2000,
        currency: 'AED',
        roomIndex: 0,
      },
    ],
  },
};
const price = { ...rate.price, markupAmount: 1000, discountAmount: 0, totalAmount: 12000 };

function setup(cacheScope?: string, readsEnabled = true) {
  const set = vi.fn();
  const get = vi.fn();
  const saveInventory = vi.fn().mockResolvedValue('OK');
  const exec = vi.fn().mockResolvedValue([[null, 'OK']]);
  const redis = {
    client: { get, set: saveInventory, pipeline: () => ({ set, exec }) },
  } as unknown as RedisService;
  const recheckPrice = vi.fn().mockResolvedValue(rate);
  const searchMapPrices = vi.fn<NonNullable<HotelSupplier['searchMapPrices']>>().mockResolvedValue([
    {
      hotel: { ...hotel, latitude: 0, longitude: 45 },
      rates: [rate, { ...rate, mealType: 'Breakfast' }, { ...rate, mealType: 'Breakfast' }],
    },
  ]);
  const supplier = {
    name: 'TBO',
    ...(cacheScope ? { cacheScope } : {}),
    searchHotels: vi.fn().mockResolvedValue([{ hotel, rates: [rate] }]),
    searchMapPrices,
    recheckPrice,
  } as unknown as HotelSupplier;
  const createQuote = vi.fn().mockResolvedValue({
    id: 'a3bcf14e-6f75-4cc1-90c2-9c91bf225def',
    expiresAt: new Date('2100-01-01'),
  });
  const pricing = { calculateBookingTotal: () => price, createQuote } as unknown as PricingService;
  const service = new SearchService(
    supplier,
    pricing,
    redis,
    new ConfigService<Environment, true>({ MAX_STAY_NIGHTS: 30, TBO_READS_ENABLED: readsEnabled }),
  );
  return {
    service,
    get,
    set,
    createQuote,
    recheckPrice,
    supplier,
    saveInventory,
    exec,
    searchMapPrices,
  };
}

describe('opaque hotel rates', () => {
  afterEach(() => vi.useRealTimers());
  it('coalesces equivalent map checks, applies retail filters and never creates room references', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2099-12-01T00:00:00Z'));
    const { service, get, set, saveInventory, searchMapPrices, supplier, createQuote } = setup();
    const inventory = new Map<string, string>();
    get.mockImplementation(async (key: string) => inventory.get(key) ?? null);
    saveInventory.mockImplementation(async (key: string, value: string) => {
      inventory.set(key, value);
      return 'OK';
    });
    const { destination, ...stay } = criteria;
    const input = { ...stay, hotelIds: [hotel.id, destination] };
    const [all, board] = await Promise.all([
      service.searchMapPrices(input),
      service.searchMapPrices({
        ...input,
        hotelIds: [destination, hotel.id],
        filters: { mealTypes: ['Breakfast'] },
      }),
    ]);
    expect(searchMapPrices).toHaveBeenCalledOnce();
    expect(supplier.searchHotels).not.toHaveBeenCalled();
    expect(all.hotels).toHaveLength(1);
    expect(all.hotels[0]).toMatchObject({
      id: hotel.id,
      price: { currency: 'USD', totalAmount: 12000 },
      averagePerTraveller: 6000,
      mealTypes: ['Room_Only', 'Breakfast'],
      hasPropertyCharges: true,
    });
    expect(board.hotels[0]?.mealTypes).toEqual(['Breakfast']);
    expect(JSON.stringify(all)).not.toMatch(/rateId|supplier|markupAmount|supplements|expiresAt/i);
    expect(saveInventory.mock.calls[0]?.slice(2)).toEqual(['EX', 30]);
    expect([...inventory.values()].join('')).not.toContain(rate.supplierRateId);
    const filtered = await service.searchMapPrices({ ...input, filters: { maxPrice: 11999 } });
    expect(filtered.total).toBe(0);
    expect(searchMapPrices).toHaveBeenCalledOnce();
    await service.searchMapPrices({ ...input, nationality: 'GB' });
    await service.searchMapPrices({ ...input, rooms: [{ adults: 1, childrenAges: [] }] });
    await service.searchMapPrices({ ...input, checkOut: '2100-01-04' });
    await service.searchMapPrices({ ...input, hotelIds: [hotel.id] });
    expect(searchMapPrices).toHaveBeenCalledTimes(5);
    vi.advanceTimersByTime(31_000);
    await service.searchMapPrices(input);
    expect(searchMapPrices).toHaveBeenCalledTimes(6);
    expect(set).not.toHaveBeenCalled();
    expect(createQuote).not.toHaveBeenCalled();
    await service.searchHotels(criteria);
    expect(supplier.searchHotels).toHaveBeenCalledOnce();
    expect(set).toHaveBeenCalledOnce();
  });

  it('checks the read gate and stay before any map cache or supplier access', async () => {
    const { destination, ...stay } = criteria;
    const input = { ...stay, hotelIds: [destination] };
    const off = setup(undefined, false);
    await expect(off.service.searchMapPrices(input)).rejects.toMatchObject({
      code: 'SUPPLIER_NOT_CONFIGURED',
    });
    expect(off.get).not.toHaveBeenCalled();
    expect(off.searchMapPrices).not.toHaveBeenCalled();
    const enabled = setup();
    await expect(
      enabled.service.searchMapPrices({ ...input, checkIn: '2000-01-01' }),
    ).rejects.toMatchObject({ code: 'INVALID_STAY' });
    expect(enabled.get).not.toHaveBeenCalled();
    expect(enabled.searchMapPrices).not.toHaveBeenCalled();
  });

  it('returns the available rate’s opaque static room references through the public inventory', async () => {
    const { service, supplier } = setup();
    const roomTypeKeys = ['6c223bc6c9556f27b8235cc14827305f'];
    vi.mocked(supplier.searchHotels).mockResolvedValue([
      {
        hotel: { ...hotel, roomTypes: [{ key: roomTypeKeys[0]!, name: 'Double', images: [] }] },
        rates: [{ ...rate, roomTypeKeys }],
      },
    ]);
    const result = await service.searchHotels(criteria);
    expect(result.hotels[0]?.rates[0]?.roomTypeKeys).toEqual(roomTypeKeys);
    expect(result.hotels[0]?.hotel).not.toHaveProperty('roomTypes');
  });

  it('shares inventory across capitalization, accents and whitespace without relabeling a country as its first city', async () => {
    const { service, get, saveInventory, supplier } = setup();
    const inventory = new Map<string, string>();
    get.mockImplementation(async (key: string) => inventory.get(key) ?? null);
    saveInventory.mockImplementation(async (key: string, value: string) => {
      inventory.set(key, value);
      return 'OK';
    });
    vi.mocked(supplier.searchHotels).mockResolvedValue([
      { hotel: { ...hotel, city: 'Istanbul' }, rates: [rate] },
    ]);
    const first = await service.searchHotels({ ...criteria, destination: 'Turkey' });
    const second = await service.searchHotels({ ...criteria, destination: '  T\u00dcRKEY  ' });
    expect(second.hotels).toEqual(first.hotels);
    expect(supplier.searchHotels).toHaveBeenCalledTimes(1);
    expect(first.metadata?.destination).toBe('Turkey');
    const country = await service.searchHotels({ ...criteria, destination: 'country:TR' });
    expect(country.metadata?.destination).not.toContain('Istanbul');
    expect(country.metadata?.destination).not.toContain('country:');
  });

  it('reuses validated unfiltered inventory for filter, sort and page changes without extending rates', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2099-12-01T00:00:00Z'));
    const { service, get, saveInventory, supplier, set } = setup();
    const inventory = new Map<string, string>();
    get.mockImplementation(async (key: string) => inventory.get(key) ?? null);
    saveInventory.mockImplementation(async (key: string, value: string) => {
      inventory.set(key, value);
      return 'OK';
    });
    const first = await service.searchHotels(criteria);
    vi.setSystemTime(new Date('2099-12-01T00:00:20Z'));
    const filtered = await service.searchHotels({
      ...criteria,
      filters: { name: 'Test' },
      sort: 'price-asc',
      page: 1,
      pageSize: 5,
    });
    expect(filtered.hotels).toEqual(first.hotels);
    expect(filtered.metadata).toMatchObject({ pageSize: 5, total: 1 });
    expect(supplier.searchHotels).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledTimes(1);
    expect(saveInventory).toHaveBeenCalledTimes(1);
    expect(saveInventory.mock.calls[0]?.slice(2)).toEqual(['EX', 30]);
    const absent = await service.searchHotels({ ...criteria, filters: { maxPrice: 1 } });
    expect(absent.hotels).toEqual([]);
    expect(absent.metadata?.facets.minPrice).toBe(12000);
    vi.setSystemTime(new Date('2099-12-01T00:00:31Z'));
    const fresh = await service.searchHotels(criteria);
    expect(supplier.searchHotels).toHaveBeenCalledTimes(2);
    expect(fresh.hotels[0]?.rates[0]?.rateId).not.toBe(first.hotels[0]?.rates[0]?.rateId);
  });

  it('projects cached public map results after filters without duplicating supplier or rate writes', async () => {
    const { service, get, set, saveInventory, supplier, exec } = setup();
    vi.mocked(supplier.searchHotels).mockResolvedValue([
      { hotel: { ...hotel, latitude: 0, longitude: -1 }, rates: [rate] },
      { hotel: { ...hotel, id: '456' }, rates: [{ ...rate, hotelId: '456' }] },
    ]);
    exec.mockResolvedValue([
      [null, 'OK'],
      [null, 'OK'],
    ]);
    await service.searchHotels(criteria);
    get.mockResolvedValue(saveInventory.mock.calls[0]![1]);
    const result = await service.searchMap({ ...criteria, page: 2, pageSize: 1 });
    expect(result).toMatchObject({
      source: 'live',
      total: 2,
      located: 1,
      clusters: [],
      hotels: [
        {
          id: hotel.id,
          latitude: 0,
          longitude: -1,
          price: { currency: 'USD', totalAmount: price.totalAmount },
          averagePerTraveller: 6000,
          hasPropertyCharges: true,
          mealType: 'Room_Only',
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/rateId|supplier|markupAmount|supplements/i);
    const filtered = await service.searchMap({ ...criteria, filters: { refundable: true } });
    expect(filtered).toMatchObject({ total: 0, located: 0, hotels: [] });
    expect(supplier.searchHotels).toHaveBeenCalledTimes(1);
    expect(saveInventory).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledTimes(2);
  });

  it('does not share cached inventory across hotel, stay, occupancy, nationality or currency changes', async () => {
    const { service, get, saveInventory, supplier } = setup();
    const inventory = new Map<string, string>();
    get.mockImplementation(async (key: string) => inventory.get(key) ?? null);
    saveInventory.mockImplementation(async (key: string, value: string) => {
      inventory.set(key, value);
      return 'OK';
    });
    for (const input of [
      criteria,
      { ...criteria, hotelId: '123' },
      { ...criteria, checkOut: '2100-01-04' },
      { ...criteria, nationality: 'GB' },
      { ...criteria, currency: 'GBP' as const },
      { ...criteria, rooms: [{ adults: 3, childrenAges: [] }] },
    ])
      await service.searchHotels(input);
    expect(supplier.searchHotels).toHaveBeenCalledTimes(6);
    expect(inventory.size).toBe(6);
    expect(supplier.searchHotels).toHaveBeenCalledWith({ ...criteria, hotelId: '123' });
  });

  it('isolates inventory and rate references across supplier account scopes', async () => {
    const first = setup('account-one');
    const second = setup('account-two');
    await first.service.searchHotels(criteria);
    await second.service.searchHotels(criteria);
    expect(first.saveInventory.mock.calls[0]?.[0]).not.toBe(
      second.saveInventory.mock.calls[0]?.[0],
    );
    const savedRate = String(first.set.mock.calls[0]?.[1]);
    expect(JSON.parse(savedRate)).toMatchObject({ supplierScope: 'account-one' });
    second.get.mockResolvedValue(savedRate);
    await expect(second.service.recheckHotelRate('opaque-reference', 'user')).rejects.toMatchObject(
      {
        code: 'RATE_EXPIRED',
      },
    );
    expect(second.recheckPrice).not.toHaveBeenCalled();
  });

  it('coalesces concurrent identical searches and removes failed pending work for a later retry', async () => {
    const { service, supplier } = setup();
    await Promise.all([
      service.searchHotels(criteria),
      service.searchHotels({ ...criteria, sort: 'stars' }),
    ]);
    expect(supplier.searchHotels).toHaveBeenCalledTimes(1);
    vi.mocked(supplier.searchHotels).mockRejectedValueOnce(new Error('supplier unavailable'));
    await expect(service.searchHotels(criteria)).rejects.toThrow('supplier unavailable');
    await expect(service.searchHotels(criteria)).resolves.toHaveProperty('hotels');
    expect(supplier.searchHotels).toHaveBeenCalledTimes(3);
  });

  it('refreshes malformed, stale or expired-reference cache entries', async () => {
    for (const raw of [
      '{',
      '{}',
      JSON.stringify({ expiresAt: '2000-01-01T00:00:00Z', hotels: [] }),
      JSON.stringify({
        expiresAt: '2200-01-01T00:00:00Z',
        hotels: [
          {
            hotel,
            rates: [
              {
                rateId: 'old',
                roomName: 'Double',
                refundable: false,
                price,
                expiresAt: '2000-01-01T00:00:00Z',
              },
            ],
          },
        ],
      }),
    ]) {
      const { service, get, supplier } = setup();
      get.mockResolvedValue(raw);
      const result = await service.searchHotels(criteria);
      expect(supplier.searchHotels).toHaveBeenCalledTimes(1);
      expect(result.hotels[0]?.rates[0]?.rateId).not.toBe('old');
    }
  });

  it('does not publish cached inventory if rate references failed to persist', async () => {
    const { service, exec, saveInventory } = setup();
    exec.mockResolvedValue([[new Error('cache unavailable'), null]]);
    await expect(service.searchHotels(criteria)).rejects.toMatchObject({
      code: 'SEARCH_UNAVAILABLE',
    });
    expect(saveInventory).not.toHaveBeenCalled();
  });

  it('persists large rate inventories in bounded batches before publishing inventory', async () => {
    const { service, supplier, set, exec, saveInventory } = setup();
    vi.mocked(supplier.searchHotels).mockResolvedValue([
      {
        hotel,
        rates: Array.from({ length: 1201 }, (_, index) => ({
          ...rate,
          supplierRateId: `private-${index}`,
        })),
      },
    ]);
    let persisted = 0;
    const batchSizes: number[] = [];
    exec.mockImplementation(async () => {
      expect(saveInventory).not.toHaveBeenCalled();
      const batchSize = set.mock.calls.length - persisted;
      batchSizes.push(batchSize);
      persisted = set.mock.calls.length;
      return Array.from({ length: batchSize }, () => [null, 'OK']);
    });
    const result = await service.searchHotels(criteria);
    expect(batchSizes).toEqual([500, 500, 201]);
    expect(result.hotels[0]?.rates).toHaveLength(1201);
    expect(saveInventory).toHaveBeenCalledTimes(1);
    expect(new Set(set.mock.calls.map(([key]) => key)).size).toBe(1201);
  });

  it.each([{ acknowledgment: null }, { acknowledgment: [] }, { acknowledgment: [[null, null]] }])(
    'does not publish inventory when Redis returns an incomplete acknowledgment: $acknowledgment',
    async ({ acknowledgment }) => {
      const { service, exec, saveInventory } = setup();
      exec.mockResolvedValue(acknowledgment);
      await expect(service.searchHotels(criteria)).rejects.toMatchObject({
        code: 'SEARCH_UNAVAILABLE',
      });
      expect(saveInventory).not.toHaveBeenCalled();
    },
  );

  it('anchors rate expiry before slow supplier batches and stores an absolute Redis expiry', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2099-12-01T00:00:00Z'));
    const { service, supplier, set } = setup();
    vi.mocked(supplier.searchHotels).mockImplementation(async () => {
      vi.setSystemTime(new Date('2099-12-01T00:02:00Z'));
      return [{ hotel, rates: [rate] }];
    });
    const result = await service.searchHotels(criteria);
    expect(result.hotels[0]?.rates[0]?.expiresAt).toBe('2099-12-01T00:15:00.000Z');
    expect(set.mock.calls[0]?.slice(2)).toEqual(['PXAT', Date.parse('2099-12-01T00:15:00.000Z')]);
  });

  it('rejects supplier results that arrive after the original rate lifetime', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2099-12-01T00:00:00Z'));
    const { service, supplier, set, saveInventory } = setup();
    vi.mocked(supplier.searchHotels).mockImplementation(async () => {
      vi.setSystemTime(new Date('2099-12-01T00:15:01Z'));
      return [{ hotel, rates: [rate] }];
    });
    await expect(service.searchHotels(criteria)).rejects.toMatchObject({ code: 'RATE_EXPIRED' });
    expect(set).not.toHaveBeenCalled();
    expect(saveInventory).not.toHaveBeenCalled();
  });

  it('does not publish inventory if its references expire while Redis is persisting them', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2099-12-01T00:00:00Z'));
    const { service, exec, saveInventory } = setup();
    exec.mockImplementation(async () => {
      vi.setSystemTime(new Date('2099-12-01T00:15:01Z'));
      return [[null, 'OK']];
    });
    await expect(service.searchHotels(criteria)).rejects.toMatchObject({ code: 'RATE_EXPIRED' });
    expect(saveInventory).not.toHaveBeenCalled();
  });

  it('normalizes cache read and inventory write failures', async () => {
    const read = setup();
    read.get.mockRejectedValue(new Error('redis private endpoint'));
    await expect(read.service.searchHotels(criteria)).rejects.toMatchObject({
      code: 'SEARCH_UNAVAILABLE',
    });
    expect(read.supplier.searchHotels).not.toHaveBeenCalled();
    const write = setup();
    write.saveInventory.mockRejectedValue(new Error('redis private endpoint'));
    await expect(write.service.searchHotels(criteria)).rejects.toMatchObject({
      code: 'SEARCH_UNAVAILABLE',
    });
  });

  it('keeps supplier tokens on the server and returns an opaque public reference', async () => {
    const { service, set } = setup();
    const response = await service.searchHotels(criteria);
    const publicRate = response.hotels[0]?.rates[0];
    expect(publicRate?.rateId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(response)).not.toContain('private-supplier-reference');
    expect(set.mock.calls[0]?.[1]).toContain('private-supplier-reference');
    expect(publicRate?.price.totalAmount).toBe(12000);
    expect(publicRate?.terms?.supplements).toEqual(rate.terms?.supplements);
    expect(JSON.parse(String(set.mock.calls[0]?.[1]))).toMatchObject({
      roomNames: ['Double'],
      price: publicRate?.price,
    });
  });

  it('binds refreshed quotes to the authenticated user using stored criteria', async () => {
    const { service, get, createQuote } = setup();
    get.mockResolvedValue(
      JSON.stringify({
        supplier: 'TBO',
        hotel,
        criteria,
        supplierRateId: rate.supplierRateId,
        roomName: rate.roomName,
        roomNames: ['Double'],
        currency: 'USD',
        expiresAt: '2100-01-01T00:00:00.000Z',
      }),
    );
    const result = await service.recheckHotelRate('opaque-reference', 'authenticated-user-id');
    expect(createQuote).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'authenticated-user-id', criteria, hotel, rate }),
    );
    expect(result).not.toHaveProperty('supplierRateId');
    const publicQuote = quoteResponseSchema.parse(result);
    expect(publicQuote.rateCountry).toBe(criteria.nationality);
    expect(publicQuote.terms).toEqual(rate.terms);
    expect(publicQuote.cancellationPolicies).toEqual([]);
    expect(publicQuote.refundable).toBe(false);
    expect(publicQuote.mealType).toBe('Room_Only');
    expect(JSON.stringify(publicQuote)).not.toContain(rate.supplierRateId);
    expect(createQuote).toHaveBeenCalledWith(
      expect.objectContaining({ expiresAt: new Date('2100-01-01T00:00:00.000Z') }),
    );
  });

  it('rejects unavailable cache references before calling the supplier', async () => {
    const { service, get, recheckPrice } = setup();
    get.mockResolvedValue(null);
    await expect(service.recheckHotelRate('missing', 'user')).rejects.toMatchObject({
      code: 'RATE_EXPIRED',
    });
    expect(recheckPrice).not.toHaveBeenCalled();
  });

  it('rejects preview references before cache, supplier or quote work in live mode', async () => {
    const { service, get, recheckPrice, createQuote } = setup();
    await expect(service.recheckHotelRate('mock:preview-rate', 'user')).rejects.toMatchObject({
      code: 'MOCK_BOOKING_DISABLED',
    });
    expect(get).not.toHaveBeenCalled();
    expect(recheckPrice).not.toHaveBeenCalled();
    expect(createQuote).not.toHaveBeenCalled();
  });

  it('parses room arrays from a query and rejects browser-provided totals', () => {
    expect(
      hotelSearchQuerySchema.parse({ ...criteria, rooms: JSON.stringify(criteria.rooms) }),
    ).toEqual(criteria);
    expect(hotelSearchQuerySchema.safeParse({ ...criteria, totalAmount: 1 }).success).toBe(false);
  });

  it('rejects substituted hotel, currency or room combinations before persisting a quote', async () => {
    for (const replacement of [
      { ...rate, hotelId: '456' },
      { ...rate, price: { ...rate.price, currency: 'EUR' } },
      { ...rate, terms: { ...rate.terms!, roomNames: ['Other'] } },
      { ...rate, terms: { ...rate.terms!, roomNames: ['Double', 'Double'] } },
    ]) {
      const { service, get, createQuote, recheckPrice } = setup();
      get.mockResolvedValue(
        JSON.stringify({
          supplier: 'TBO',
          hotel,
          criteria,
          supplierRateId: rate.supplierRateId,
          roomName: rate.roomName,
          roomNames: ['Double'],
          currency: 'USD',
          expiresAt: '2100-01-01T00:00:00.000Z',
        }),
      );
      recheckPrice.mockResolvedValue(replacement);
      await expect(service.recheckHotelRate('opaque-reference', 'user')).rejects.toMatchObject({
        code: 'HOTEL_RATE_CHANGED',
      });
      expect(createQuote).not.toHaveBeenCalled();
    }
  });

  it('does not extend a cached rate that expires while PreBook is running', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2099-12-01T00:00:00Z'));
    const { service, get, createQuote, recheckPrice } = setup();
    get.mockResolvedValue(
      JSON.stringify({
        supplier: 'TBO',
        hotel,
        criteria,
        supplierRateId: rate.supplierRateId,
        roomName: rate.roomName,
        roomNames: ['Double'],
        currency: 'USD',
        expiresAt: '2099-12-01T00:00:01Z',
      }),
    );
    recheckPrice.mockImplementation(async () => {
      vi.setSystemTime(new Date('2099-12-01T00:00:02Z'));
      return rate;
    });
    await expect(service.recheckHotelRate('opaque-reference', 'user')).rejects.toMatchObject({
      code: 'RATE_EXPIRED',
    });
    expect(createQuote).not.toHaveBeenCalled();
  });
});
