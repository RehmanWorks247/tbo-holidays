import {
  currencyMinorDigits,
  type HotelMapMarker,
  type HotelPreviewStay,
  type HotelSearchResult,
  type MockHotelSearchRequest,
} from '@hotel/contracts';

import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { formatDate } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import type { SiteLocale } from '@/lib/site-preferences';

import { serializeHotelLink } from './search-params';

export type MapArea = { south: number; north: number; west: number; east: number };

export function inMapArea(
  { latitude, longitude }: Pick<MapPlace, 'latitude' | 'longitude'>,
  area?: MapArea,
) {
  return (
    !area ||
    (latitude >= area.south &&
      latitude <= area.north &&
      longitude >= area.west &&
      longitude <= area.east)
  );
}

export type MapAreaResults = {
  bounds?: MapArea;
  count: number;
  hotels: MapPlace[];
  clustered: boolean;
  starCounts?: Record<string, number>;
};

export type MapPlace = {
  id: string;
  latitude: number;
  longitude: number;
  name: string;
  location?: string;
  address?: string;
  stars?: number;
  reviewScore?: number;
  reviewCount?: number;
  image?: string;
  href: string;
  price?: string;
  priceAmount?: number;
  mealTypes?: string[];
  neighbourhood?: string;
  stay?: string;
  flightsIncluded?: boolean;
  board?: string;
  hasPropertyCharges?: boolean;
};

export type MapSearch = {
  search: MockHotelSearchRequest;
  results: HotelSearchResult[];
  catalog?: boolean;
  previewStay?: HotelPreviewStay;
  holidayQuery?: string;
  sample?: boolean;
};

export function lowestHotelRate(rates: HotelSearchResult['rates']) {
  return rates.reduce<HotelSearchResult['rates'][number] | undefined>(
    (lowest, rate) =>
      !lowest || rate.price.totalAmount < lowest.price.totalAmount ? rate : lowest,
    undefined,
  );
}

export function hotelResultHref(id: string, search: MockHotelSearchRequest, holidayQuery?: string) {
  const params = new URLSearchParams(serializeHotelLink(search));
  if (holidayQuery) params.set('fromHolidays', holidayQuery);
  return `/hotels/${encodeURIComponent(id)}?${params}`;
}

// Small result sets need neither a second search nor a separate details request.
export function pageMarkers(results: HotelSearchResult[]): HotelMapMarker[] {
  return results.flatMap(({ hotel, rates }) => {
    const { latitude, longitude } = hotel;
    if (latitude === undefined || longitude === undefined) return [];
    const rate = lowestHotelRate(rates);
    return [
      {
        ...hotel,
        latitude,
        longitude,
        image: hotel.images[0],
        price: rate?.price,
        averagePerTraveller: rate?.averagePerTraveller,
        mealType: rate?.mealType,
        mealTypes: [...new Set(rates.flatMap(({ mealType }) => (mealType ? [mealType] : [])))],
        hasPropertyCharges: rate?.terms?.supplements.some((item) => item.payment === 'at-property'),
      },
    ];
  });
}

export function markerPlaces(
  markers: HotelMapMarker[],
  { search, previewStay, holidayQuery, sample }: MapSearch,
  locale: SiteLocale,
): MapPlace[] {
  const { checkIn, checkOut } = previewStay ?? search;
  const nights =
    checkIn && checkOut ? Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000) : 0;
  const stay =
    checkIn && nights
      ? `${formatDate(checkIn, locale)} · ${nights} ${nights === 1 ? 'night' : 'nights'}`
      : undefined;
  const query = holidayQuery ?? serializeHotelLink(search);
  // Reuse formatters for the entire search, including pages beyond the list.
  // Whole prices fit in a compact pin. Fractional prices keep every minor unit.
  const formats = new Map<string, Intl.NumberFormat>();
  function label(price: NonNullable<HotelMapMarker['price']>, average?: number) {
    const { currency } = price;
    const totalAmount = average ?? price.totalAmount;
    const suffix = average === undefined ? '' : ' pp';
    const digits = currencyMinorDigits(currency);
    if (digits === undefined) return formatMoney({ currency, totalAmount }, locale) + suffix;
    const scale = 10 ** digits;
    const decimals = totalAmount % scale === 0 ? 0 : digits;
    const key = currency + decimals;
    let formatter = formats.get(key);
    if (!formatter) {
      formatter = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });
      formats.set(key, formatter);
    }
    return formatter.format(totalAmount / scale) + suffix;
  }
  return markers.map((hotel) => {
    const { id, city, countryCode, price } = hotel;
    const average =
      search.filters?.priceBasis === 'per-traveller' ? hotel.averagePerTraveller : undefined;
    const href =
      holidayQuery && sample
        ? hotelResultHref(
            id,
            { ...search, hotelId: id, destination: search.destination || city || id },
            holidayQuery,
          )
        : `/${holidayQuery ? 'holidays' : 'hotels'}/${encodeURIComponent(id)}?${query}`;
    return {
      id,
      name: hotel.name,
      latitude: hotel.latitude,
      longitude: hotel.longitude,
      location:
        [hotel.neighbourhood, city, countryCode].filter(Boolean).join(', ') || hotel.address,
      address: hotel.address,
      image: hotel.image,
      stars: hotel.starRating,
      reviewScore: hotel.reviewScore,
      reviewCount: hotel.reviewCount,
      href,
      stay,
      mealTypes: hotel.mealTypes,
      neighbourhood: hotel.neighbourhood,
      priceAmount: average ?? price?.totalAmount,
      board: boardLabel(hotel.mealType),
      hasPropertyCharges: hotel.hasPropertyCharges,
      price: price && label(price, average),
    };
  });
}
