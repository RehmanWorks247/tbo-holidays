import { describe, expect, it } from 'vitest';

import { createBookingRequestSchema, updateBookingGuestsRequestSchema } from './bookings';
import { currencyMinorDigits, currencySchema, formatMinorAmount } from './common';
import {
  cancellationPolicySchema,
  hotelCatalogQuerySchema,
  hotelCatalogResponseSchema,
  hotelMapPricesRequestSchema,
  hotelSearchRequestSchema,
  hotelSearchSuggestionSchema,
  mockHotelSearchRequestSchema,
  validateStay,
} from './hotels';

describe('public input contracts', () => {
  it('allows a single optional hotel preference and rejects arbitrary booking notes', () => {
    const input = {
      contactEmail: 'guest@example.test',
      contactPhone: '+12025550123',
      guests: [
        {
          roomIndex: 0,
          title: 'Ms',
          firstName: 'Test',
          lastName: 'Guest',
          type: 'ADULT',
          leadGuest: true,
        },
      ],
    };
    expect(updateBookingGuestsRequestSchema.parse(input)).toEqual(input);
    for (const specialRequest of ['Quiet room', 'High floor', 'Low floor']) {
      const request = { ...input, specialRequest };
      expect(updateBookingGuestsRequestSchema.parse(request)).toEqual(request);
    }
    for (const specialRequest of [
      '',
      'Quiet room 123',
      '<b>High floor</b>',
      'a@example.test',
      ['Low floor'],
    ])
      expect(updateBookingGuestsRequestSchema.safeParse({ ...input, specialRequest }).success).toBe(
        false,
      );
    expect(updateBookingGuestsRequestSchema.safeParse({ ...input, PaymentInfo: {} }).success).toBe(
      false,
    );
  });

  it('formats supplier charges with the ISO minor unit and keeps checkout currencies separate', () => {
    expect(formatMinorAmount(1400, 'CHF', 'en-GB', 'code')).toBe('CHF 14.00');
    expect(formatMinorAmount(1500, 'ISK', 'en-GB', 'code')).toBe('ISK 1500');
    expect(formatMinorAmount(1500, 'JOD', 'en-GB', 'code')).toBe('JOD 1.500');
    expect(formatMinorAmount(1500, 'CLF', 'en-GB', 'code')).toBe('CLF 0.1500');
    for (const invalid of ['ZZZ', 'XXX', 'XAU', 'XTS', 'chf', 'constructor']) {
      expect(currencyMinorDigits(invalid)).toBeUndefined();
    }
    expect(currencySchema.options).toEqual(['USD', 'EUR', 'GBP', 'AED', 'PKR', 'INR']);
  });

  it('allows a bounded real catalogue browse without claiming stay availability or accepting browser prices', () => {
    expect(hotelCatalogQuerySchema.parse({ query: '  tUrKeY ' })).toEqual({
      query: 'tUrKeY',
      page: 1,
      pageSize: 20,
    });
    expect(hotelCatalogQuerySchema.safeParse({ pageSize: 51 }).success).toBe(false);
    expect(hotelCatalogQuerySchema.parse({ page: 10_001 }).page).toBe(10_001);
    expect(mockHotelSearchRequestSchema.parse({ page: 10_001 }).page).toBe(10_001);
    expect(hotelCatalogQuerySchema.safeParse({ page: 1_000_001 }).success).toBe(false);
    expect(hotelCatalogQuerySchema.safeParse({ totalAmount: 1 }).success).toBe(false);
    expect(
      hotelCatalogResponseSchema.safeParse({
        source: 'live',
        hotels: [],
        total: 0,
        page: 1,
        pageSize: 20,
        totalPages: 0,
        syncing: true,
      }).success,
    ).toBe(true);
    expect(
      hotelSearchSuggestionSchema.safeParse({
        id: 'country:TR',
        type: 'country',
        name: 'Turkey',
        destinationId: 'country:TR',
        destinationName: 'Turkey',
        countryCode: 'TR',
      }).success,
    ).toBe(true);
  });

  it('allows omitted mock criteria without weakening live search requirements', () => {
    expect(mockHotelSearchRequestSchema.parse({})).toEqual({ currency: 'USD' });
    expect(
      mockHotelSearchRequestSchema.parse({
        destination: ' ',
        checkIn: ' ',
        checkOut: ' ',
        nationality: ' ',
        currency: ' ',
      }),
    ).toMatchObject({
      destination: undefined,
      checkIn: undefined,
      checkOut: undefined,
      nationality: undefined,
      currency: 'USD',
    });
    expect(
      mockHotelSearchRequestSchema.parse({
        destination: '',
        checkIn: '',
        checkOut: '',
        nationality: '',
      }),
    ).toMatchObject({
      destination: undefined,
      checkIn: undefined,
      checkOut: undefined,
      nationality: undefined,
      currency: 'USD',
    });
    expect(mockHotelSearchRequestSchema.parse({ filters: { starRatings: [2] } })).toEqual({
      currency: 'USD',
      filters: { starRatings: [2] },
    });
    expect(hotelSearchRequestSchema.safeParse({}).success).toBe(false);
    expect(hotelSearchRequestSchema.safeParse({ filters: {} }).success).toBe(false);
    for (const invalid of [
      { checkIn: 'not-a-date' },
      { checkIn: '2100-11-08', checkOut: '2100-11-01' },
      { nationality: 'invalid' },
      { rooms: [] },
      { currency: 'XXX' },
      { filters: { minPrice: 100, maxPrice: 50 } },
      { totalAmount: 1 },
    ])
      expect(mockHotelSearchRequestSchema.safeParse(invalid).success).toBe(false);
  });

  it('accepts only a bounded explicit dated map price check', () => {
    const input = {
      hotelIds: Array.from({ length: 25 }, (_, i) => String(i + 1)),
      checkIn: '2099-01-01',
      checkOut: '2099-01-08',
      rooms: [{ adults: 2, childrenAges: [6] }],
      nationality: 'GB',
      currency: 'GBP',
      filters: { starRatings: [5] },
    };
    expect(hotelMapPricesRequestSchema.parse(input)).toEqual(input);
    for (const invalid of [
      { hotelIds: [] },
      { hotelIds: ['1', '1'] },
      { hotelIds: ['0'] },
      { hotelIds: ['01'] },
      { hotelIds: ['mock-city-01'] },
      { hotelIds: [...input.hotelIds, '26'] },
      { rooms: [] },
      { currency: undefined },
      { nationality: undefined },
      { nationality: 'GBR' },
      { checkOut: input.checkIn },
      { totalAmount: 1 },
    ])
      expect(hotelMapPricesRequestSchema.safeParse({ ...input, ...invalid }).success).toBe(false);
  });

  it('rejects browser supplied authoritative prices', () => {
    expect(
      createBookingRequestSchema.safeParse({
        quoteId: crypto.randomUUID(),
        idempotencyKey: crypto.randomUUID(),
        totalAmount: 1,
      }).success,
    ).toBe(false);
  });
  it('validates leap days, range order, past dates and maximum stay', () => {
    expect(
      hotelSearchRequestSchema.safeParse({
        destination: '1',
        checkIn: '2027-02-29',
        checkOut: '2027-03-03',
        nationality: 'PK',
        rooms: [{ adults: 2, childrenAges: [] }],
      }).success,
    ).toBe(false);
    const now = new Date('2027-01-01T00:00:00Z');
    expect(validateStay('2026-12-31', '2027-01-02', 30, now)).toContain('past');
    expect(validateStay('2027-01-02', '2027-01-02', 30, now)).toContain('after');
    expect(validateStay('2027-01-02', '2027-02-02', 30, now)).toContain('30');
    expect(validateStay('2027-01-02', '2027-01-03', 30, now)).toBeUndefined();
  });
  it('keeps property-local policy time and percentage charges distinct from money', () => {
    const policy = {
      from: '2030-02-28T12:00:00',
      timeBasis: 'property-local',
      chargeType: 'percentage',
      percentageBasisPoints: 5000,
    };
    expect(cancellationPolicySchema.safeParse(policy).success).toBe(true);
    expect(cancellationPolicySchema.safeParse({ ...policy, from: `${policy.from}Z` }).success).toBe(
      false,
    );
    expect(
      cancellationPolicySchema.safeParse({ ...policy, percentageBasisPoints: 10001 }).success,
    ).toBe(false);
    expect(cancellationPolicySchema.safeParse({ ...policy, chargeType: 'fixed' }).success).toBe(
      false,
    );
  });
});
