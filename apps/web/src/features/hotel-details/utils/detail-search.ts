import type { Hotel, HotelRate, MockHotelSearchRequest } from '@hotel/contracts';

import { holidayDealResultsParams } from '@/features/holidays/holiday-results-query';

export function hotelResultsHref(params: URLSearchParams) {
  const carried = new URLSearchParams(params.get('fromHolidays') ?? '');
  if (carried.size) return '/holidays?' + holidayDealResultsParams(carried).resultsQuery;
  const backQuery = new URLSearchParams(params);
  for (const key of ['board', 'fromHolidays', 'fromHolidayDeal', 'nationality', 'dealNationality'])
    backQuery.delete(key);
  return '/hotels' + (backQuery.size ? '?' + backQuery : '');
}

/** Result-list filters and pagination must never hide the selected hotel's rooms. */
export function hotelDetailsSearch(
  request: MockHotelSearchRequest | null,
  hotel: Hotel | undefined,
): MockHotelSearchRequest | null {
  if (!request || !hotel) return null;
  return {
    destination: request.destination,
    checkIn: request.checkIn,
    checkOut: request.checkOut,
    nationality: request.nationality,
    rooms: request.rooms,
    currency: request.currency,
    ...(hotel.source === 'mock'
      ? { filters: { name: hotel.name.slice(0, 100) } }
      : { hotelId: hotel.id }),
    page: 1,
    pageSize: 50,
  };
}

export function lowestRoomRate(rates: HotelRate[], board: string) {
  return rates.reduce<HotelRate | undefined>((lowest, rate) => {
    if (board && rate.mealType !== board) return lowest;
    return !lowest || rate.price.totalAmount < lowest.price.totalAmount ? rate : lowest;
  }, undefined);
}
