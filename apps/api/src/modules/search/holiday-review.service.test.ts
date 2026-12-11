import type { FlightQuoteResponse, QuoteResponse } from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import type { DatabaseService } from '../../database/database.service';
import type { RedisService } from '../../infrastructure/redis/redis.service';
import type { FlightSupplier } from '../flights/flight-supplier';
import { FlightsService } from '../flights/flights.service';
import type { HotelSupplier } from '../hotels/hotel-supplier';
import type { PricingService } from '../pricing/pricing.service';
import { combineHolidayQuotes, HolidayReviewService } from './holiday-review.service';
import { SearchService } from './search.service';

const price = {
  currency: 'GBP' as const,
  totalAmount: 12000,
  baseAmount: 12000,
  feeAmount: 0,
  markupAmount: 0,
  discountAmount: 0,
  taxAmount: 0,
};
function selection() {
  const hotel: QuoteResponse = {
    id: '45c5ccab-7ee1-423e-8abd-b1ff88a52d52',
    hotel: {
      id: '100',
      name: 'Example hotel',
      city: 'Dubai',
      countryCode: 'AE',
      images: [],
      facilities: [],
    },
    checkIn: '2030-01-11',
    checkOut: '2030-01-17',
    rooms: [{ adults: 1, childrenAges: [1, 8, 12] }],
    price,
    expiresAt: new Date(Date.now() + 240000).toISOString(),
  };
  const flight: FlightQuoteResponse = {
    environment: 'staging',
    quoteId: 'f85d4009-02e1-4777-91fa-e48c4553b79b',
    segments: [
      [
        {
          origin: 'LHR',
          destination: 'DXB',
          departure: '2030-01-10T23:00:00',
          arrival: '2030-01-11T08:00:00',
          airline: 'Test',
          flightNumber: '1',
        },
      ],
      [
        {
          origin: 'DXB',
          destination: 'LHR',
          departure: '2030-01-17T10:00:00',
          arrival: '2030-01-17T16:00:00',
          airline: 'Test',
          flightNumber: '2',
        },
      ],
    ],
    criteria: {
      origin: 'LHR',
      destination: 'DXB',
      departureDate: '2030-01-10',
      returnDate: '2030-01-17',
      adults: 2,
      children: 1,
      infants: 1,
      currency: 'GBP',
      cabinClass: 'economy',
    },
    price: { ...price, totalAmount: 13000, baseAmount: 13000 },
    isLcc: false,
    refundable: false,
    expiresAt: new Date(Date.now() + 180000).toISOString(),
    fareRules: [],
    services: [],
    passportRequired: false,
    bookingAvailable: false,
  };
  return { hotel, flight };
}

describe('combined room and return flight price review', () => {
  it('uses local arrival day for an overnight flight, airline age bands and the earliest expiry', () => {
    const { hotel, flight } = selection();
    expect(combineHolidayQuotes(hotel, flight)).toMatchObject({
      currency: 'GBP',
      totalAmount: 25000,
      expiresAt: flight.expiresAt,
    });
  });
  it('requires the same destination gateway, nights and party, and both flight directions', () => {
    const { hotel, flight } = selection();
    for (const change of [
      { hotel: { ...hotel.hotel, city: 'Makkah', countryCode: 'SA' } },
      { checkIn: '2030-01-10' },
      { checkOut: '2030-01-19' },
      { rooms: [{ adults: 4, childrenAges: [] }] },
    ])
      expect(() => combineHolidayQuotes({ ...hotel, ...change }, flight)).toThrowError(
        expect.objectContaining({ code: 'HOLIDAY_ITINERARY_MISMATCH' }),
      );
    expect(() =>
      combineHolidayQuotes(hotel, { ...flight, segments: [flight.segments[0]!] }),
    ).toThrowError(expect.objectContaining({ code: 'HOLIDAY_ITINERARY_MISMATCH' }));
  });
  it('rejects expired quotes, currency differences and out-of-range amounts', () => {
    const { hotel, flight } = selection();
    expect(() =>
      combineHolidayQuotes({ ...hotel, expiresAt: new Date(0).toISOString() }, flight),
    ).toThrowError(expect.objectContaining({ code: 'HOLIDAY_REVIEW_EXPIRED' }));
    expect(() =>
      combineHolidayQuotes(hotel, { ...flight, price: { ...price, currency: 'USD' } }),
    ).toThrowError(expect.objectContaining({ code: 'HOLIDAY_CURRENCY_MISMATCH' }));
    expect(() =>
      combineHolidayQuotes(hotel, { ...flight, price: { ...price, totalAmount: 2000000000 } }),
    ).toThrowError(expect.objectContaining({ code: 'INVALID_MONEY' }));
  });
});

describe('read-only holiday estimate', () => {
  const ids = {
    rateId: '7019ca48-92dd-45bf-9bef-57552efc6080',
    offerId: 'a7149f3a-ada0-43ae-b4ae-cdb59bbdc018',
  };
  function setup(hotelChange = {}, flightChange = {}, environment = 'staging') {
    const { hotel, flight } = selection();
    const hotelCache = {
      hotel: hotel.hotel,
      criteria: {
        destination: hotel.hotel.id,
        checkIn: hotel.checkIn,
        checkOut: hotel.checkOut,
        nationality: 'GB',
        rooms: [{ adults: 2, childrenAges: [1, 8] }],
        currency: 'GBP',
      },
      currency: 'GBP',
      roomName: 'Double',
      supplier: 'TBO',
      supplierScope: 'hotel-account',
      supplierEnvironment: 'staging',
      supplierRateId: 'private-room',
      price: hotel.price,
      expiresAt: hotel.expiresAt,
      ...hotelChange,
    };
    const flightCache = {
      scope: 'air-account',
      reference: 'private-air',
      reconciliationReference: 'private-trace',
      criteria: flight.criteria,
      price: { ...flight.price, totalAmount: 13002 },
      segments: flight.segments,
      expiresAt: flight.expiresAt,
      ...flightChange,
    };
    const records = new Map([
      ['hotel-rate:' + ids.rateId, JSON.stringify(hotelCache)],
      ['flight-offer:' + ids.offerId, JSON.stringify(flightCache)],
    ]);
    const get = vi.fn(async (key: string) => records.get(key) ?? null);
    const redis = { client: { get } } as unknown as RedisService;
    const config = new ConfigService<Environment, true>({
      TBO_SUPPLIER_ENVIRONMENT: 'staging',
      TBO_AIR_ENVIRONMENT: environment,
      MAX_STAY_NIGHTS: 30,
    });
    // These test doubles intentionally have no supplier I/O, quote writes or pricing methods.
    const pricing = {} as PricingService;
    const hotels = new SearchService(
      { name: 'TBO', cacheScope: 'hotel-account' } as HotelSupplier,
      pricing,
      redis,
      config,
    );
    const flights = new FlightsService(
      { cacheScope: 'air-account' } as FlightSupplier,
      pricing,
      redis,
      {} as DatabaseService,
      config,
    );
    return { service: new HolidayReviewService(hotels, flights, config), get, flight };
  }

  it('combines the cached retail prices, rounds the per-person average and returns only display data', async () => {
    const { service, get, flight } = setup();
    expect(await service.estimate(ids)).toEqual({
      currency: 'GBP',
      totalAmount: 25002,
      averagePerTraveller: 6251,
      expiresAt: flight.expiresAt,
    });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('requires current prices in both supplier scopes and rejects incompatible stays and currencies', async () => {
    for (const [hotelChange, flightChange, code] of [
      [{ supplierScope: 'old-account' }, {}, 'RATE_EXPIRED'],
      [{ supplierEnvironment: 'production' }, {}, 'RATE_EXPIRED'],
      [{ price: undefined }, {}, 'RATE_EXPIRED'],
      [{}, { scope: 'old-account' }, 'FLIGHT_OFFER_EXPIRED'],
      [{}, { price: undefined }, 'FLIGHT_OFFER_EXPIRED'],
      [{}, { expiresAt: new Date(0).toISOString() }, 'FLIGHT_OFFER_EXPIRED'],
      [
        { hotel: { ...selection().hotel.hotel, city: 'Jeddah', countryCode: 'SA' } },
        {},
        'HOLIDAY_ITINERARY_MISMATCH',
      ],
      [
        {},
        {
          price: { ...price, currency: 'USD' },
          criteria: { ...selection().flight.criteria, currency: 'USD' },
        },
        'HOLIDAY_CURRENCY_MISMATCH',
      ],
    ] as const)
      await expect(setup(hotelChange, flightChange).service.estimate(ids)).rejects.toMatchObject({
        code,
      });
    const mismatch = setup({}, {}, 'production');
    await expect(mismatch.service.estimate(ids)).rejects.toMatchObject({
      code: 'HOLIDAY_REVIEW_UNAVAILABLE',
    });
    expect(mismatch.get).not.toHaveBeenCalled();
  });
});
