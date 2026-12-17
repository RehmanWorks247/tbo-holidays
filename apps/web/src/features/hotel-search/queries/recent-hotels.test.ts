import { describe, expect, it } from 'vitest';

import { readHolidayResults } from '@/features/holidays/holiday-results-query';

import { parseHotelSearch } from '../utils/search-params';
import { type RecentHotel, recentHotelHref } from './recent-hotels';

const item: RecentHotel = {
  id: '1287473',
  name: 'JAZ Aquamarine',
  city: 'Hurghada',
  destination: '121580',
  images: [],
  checkIn: '2027-01-12',
  nights: 2,
  rooms: [{ adults: 2, childrenAges: [] }],
  currency: 'GBP',
};
describe('recent hotel search links', () => {
  it('reopens a stay without copying the guest market, price or offer', () => {
    const search = {
      ...item,
      nationality: 'PK',
      rateId: 'abc',
      dealRoom: 'old',
      dealOffer: 'expired',
      price: 1,
    };
    const url = new URL(recentHotelHref(search), 'https://example.org');
    expect(url.pathname).toBe('/hotels/1287473');
    expect([...url.searchParams.keys()].sort()).toEqual([
      'checkIn',
      'checkOut',
      'currency',
      'destination',
      'hotelId',
      'rooms',
    ]);
    expect(parseHotelSearch(url.searchParams, 'mock')).toMatchObject({
      hotelId: item.id,
      checkIn: item.checkIn,
      checkOut: '2027-01-14',
      rooms: item.rooms,
    });
  });
  it('reopens a package with its dates, room mix and airport choices intact', () => {
    const search = {
      ...item,
      airport: 'LGW' as const,
      additionalAirports: ['MAN' as const],
      rooms: [{ adults: 1, childrenAges: [8] }],
      dealOffer: 'old',
    };
    const url = new URL(recentHotelHref(search), 'https://example.org');
    expect(url.pathname).toBe('/holidays/1287473');
    expect(url.searchParams.has('dealOffer')).toBe(false);
    expect(readHolidayResults(url.searchParams)).toMatchObject({
      invalid: false,
      draft: {
        destination: item.destination,
        hotelId: item.id,
        airport: 'LGW',
        additionalAirports: ['MAN'],
        checkIn: item.checkIn,
        checkOut: '2027-01-14',
        rooms: search.rooms,
      },
    });
  });
});
