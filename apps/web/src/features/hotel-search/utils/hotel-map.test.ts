import type { HotelRate, HotelSearchResult } from '@hotel/contracts';
import { describe, expect, it } from 'vitest';

import { hotelResultHref, markerPlaces, pageMarkers } from './hotel-map';

const rate: HotelRate = {
  rateId: 'opaque-id',
  price: {
    currency: 'GBP',
    baseAmount: 12345,
    feeAmount: 0,
    taxAmount: 0,
    markupAmount: 0,
    discountAmount: 0,
    totalAmount: 12345,
  },
  roomName: 'Double',
  mealType: 'Room_only',
  refundable: false,
  averagePerTraveller: 6173,
  expiresAt: '2030-03-20T00:00:00Z',
};
const hotel = { id: '101', name: 'Example', latitude: 0, longitude: 0, images: [], facilities: [] };
const results: HotelSearchResult[] = [
  {
    hotel,
    rates: [
      { ...rate, price: { ...rate.price, totalAmount: 18000 }, averagePerTraveller: 9000 },
      rate,
    ],
  },
];
const search = {
  currency: 'GBP' as const,
  checkIn: '2030-03-21',
  checkOut: '2030-03-28',
  page: 2,
  filters: { priceBasis: 'per-traveller' as const },
};

describe('hotel map previews', () => {
  it('shows the lowest eligible rate and backend average with the same hotel link as the list', () => {
    const [pin] = markerPlaces(pageMarkers(results), { results, search }, 'en-GB');
    expect(pin).toMatchObject({
      name: 'Example',
      href: hotelResultHref(hotel.id, search),
      stay: '21 Mar 2030 · 7 nights',
      board: 'Room only',
      price: '£61.73 pp',
    });
    expect(JSON.stringify(pin)).not.toContain(rate.rateId);
  });
  it('discards incomplete locations and keeps unpriced holiday links usable', () => {
    const markers = pageMarkers([
      { hotel: { ...hotel, latitude: undefined }, rates: [] },
      { hotel: { ...hotel, longitude: undefined }, rates: [] },
      { hotel, rates: [] },
    ]);
    const pins = markerPlaces(
      markers,
      { results, search, holidayQuery: 'rooms=2&nights=7', catalog: true },
      'en-GB',
    );
    expect(pins).toHaveLength(1);
    expect(pins[0]?.price).toBeUndefined();
    expect(pins[0]?.href).toBe('/holidays/101?rooms=2&nights=7');
  });
});
