import {
  type HotelMapResponse,
  hotelMapResponseSchema,
  type HotelSearchRequest,
  type HotelSearchResponse,
  type HotelSearchResult,
  hotelSuggestionImageSchema,
} from '@hotel/contracts';

import { DomainError } from '../../common/errors/domain-error';
import { averagePerTraveller } from '../pricing/currency.service';

function counts(values: string[][]): { value: string; count: number }[] {
  const totals = new Map<string, number>();
  for (const entries of values) {
    for (const value of new Set(entries)) totals.set(value, (totals.get(value) ?? 0) + 1);
  }
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([value, count]) => ({ value, count }));
}

// Each result's eligible rates are sorted once before hotel sorting.
const minimumPrice = (result: HotelSearchResult) => result.rates[0]?.price.totalAmount ?? Infinity;

type ResultCriteria = Pick<HotelSearchRequest, 'filters' | 'sort' | 'page' | 'pageSize'> &
  Partial<Pick<HotelSearchRequest, 'rooms'>>;

/** The list and the map share the same eligible room combinations and budget basis. */
function matchingHotels(inventory: HotelSearchResult[], input: ResultCriteria) {
  const filters = input.filters ?? {};
  const travellers = input.rooms?.reduce(
    (count, room) => count + room.adults + room.childrenAges.length,
    0,
  );
  if (
    (travellers !== undefined && (!Number.isSafeInteger(travellers) || travellers < 1)) ||
    (filters.priceBasis === 'per-traveller' && travellers === undefined)
  )
    throw new DomainError(
      'INVALID_SEARCH',
      'Select guests before comparing a per-traveller budget.',
      400,
    );
  const budgetAmount = (total: number) =>
    filters.priceBasis === 'per-traveller' && travellers !== undefined
      ? averagePerTraveller(total, travellers)
      : total;
  const available = inventory.filter((result) => result.rates.length > 0);
  const name = filters.name?.trim().toLocaleLowerCase('en');
  const hotels = available.flatMap((result) => {
    const { hotel } = result;
    if (name && !hotel.name.toLocaleLowerCase('en').includes(name)) return [];
    if (filters.starRatings?.length && !filters.starRatings.includes(hotel.starRating ?? 0))
      return [];
    if (
      filters.minReviewScore !== undefined &&
      (hotel.reviewScore === undefined || hotel.reviewScore < filters.minReviewScore)
    )
      return [];
    if (filters.facilities?.some((facility) => !hotel.facilities.includes(facility))) return [];
    if (filters.propertyTypes?.length && !filters.propertyTypes.includes(hotel.propertyType ?? ''))
      return [];
    if (
      filters.neighbourhoods?.length &&
      !filters.neighbourhoods.includes(hotel.neighbourhood ?? '')
    )
      return [];
    if (
      filters.maxBeachDistance !== undefined &&
      (hotel.beachDistanceMeters === undefined ||
        hotel.beachDistanceMeters > filters.maxBeachDistance)
    )
      return [];
    const rates = result.rates
      .filter(
        (rate) =>
          (filters.mealTypes?.length ? filters.mealTypes.includes(rate.mealType ?? '') : true) &&
          (filters.refundable === undefined || rate.refundable === filters.refundable) &&
          (!filters.transfersIncluded || rate.terms?.withTransfers === true) &&
          (!filters.specialOffers || Boolean(rate.terms?.promotions.length)) &&
          !filters.roomAmenities?.some((amenity) => !rate.terms?.amenities.includes(amenity)) &&
          (filters.minPrice === undefined ||
            budgetAmount(rate.price.totalAmount) >= filters.minPrice) &&
          (filters.maxPrice === undefined ||
            budgetAmount(rate.price.totalAmount) <= filters.maxPrice),
      )
      .sort((a, b) => a.price.totalAmount - b.price.totalAmount);
    return rates.length ? [{ hotel, rates }] : [];
  });
  const sort = input.sort ?? 'recommended';
  hotels.sort((a, b) => {
    let comparison = 0;
    if (sort === 'price-asc') comparison = minimumPrice(a) - minimumPrice(b);
    if (sort === 'price-desc') comparison = minimumPrice(b) - minimumPrice(a);
    if (sort === 'rating') comparison = (b.hotel.reviewScore ?? 0) - (a.hotel.reviewScore ?? 0);
    if (sort === 'stars') comparison = (b.hotel.starRating ?? 0) - (a.hotel.starRating ?? 0);
    if (sort === 'name')
      comparison = a.hotel.name.localeCompare(b.hotel.name, 'en', { sensitivity: 'base' });
    if (sort === 'beach-distance')
      comparison =
        (a.hotel.beachDistanceMeters ?? Infinity) - (b.hotel.beachDistanceMeters ?? Infinity);
    // Recommended preserves provider ranking, including deterministic fixture curation.
    return comparison || (sort === 'recommended' ? 0 : a.hotel.id.localeCompare(b.hotel.id));
  });
  return { available, hotels, travellers };
}

export function mapHotelResults(
  inventory: HotelSearchResult[],
  input: ResultCriteria,
  source: 'mock' | 'live',
): HotelMapResponse {
  const { hotels, travellers } = matchingHotels(inventory, input);
  const markers = hotels.flatMap(({ hotel, rates }) => {
    const rate = rates[0];
    if (!rate || hotel.latitude === undefined || hotel.longitude === undefined) return [];
    return [
      {
        ...hotel,
        image: hotel.images.find((value) => hotelSuggestionImageSchema.safeParse(value).success),
        price: rate.price,
        averagePerTraveller:
          travellers === undefined
            ? undefined
            : averagePerTraveller(rate.price.totalAmount, travellers),
        mealType: rate.mealType,
        mealTypes: [...new Set(rates.flatMap((item) => (item.mealType ? [item.mealType] : [])))],
        hasPropertyCharges: rate.terms?.supplements.some((item) => item.payment === 'at-property'),
      },
    ];
  });
  return hotelMapResponseSchema.parse({
    source,
    total: hotels.length,
    located: markers.length,
    hotels: markers,
    clusters: [],
  });
}

/** Reuse the same dated inventory for both budget bases. Checkout always uses the full rate. */
export function browseHotelResults(
  inventory: HotelSearchResult[],
  input: ResultCriteria,
  source: 'mock' | 'live',
  destination: string,
): HotelSearchResponse {
  const { available, hotels, travellers } = matchingHotels(inventory, input);
  let minPrice = Infinity;
  let maxPrice = 0;
  for (const { rates } of available) {
    for (const { price } of rates) {
      minPrice = Math.min(minPrice, price.totalAmount);
      maxPrice = Math.max(maxPrice, price.totalAmount);
    }
  }
  const pageSize = input.pageSize ?? 12;
  const totalPages = Math.ceil(hotels.length / pageSize);
  const page = input.page ?? 1;
  return {
    hotels: hotels.slice((page - 1) * pageSize, page * pageSize).map((result) =>
      travellers === undefined
        ? result
        : {
            ...result,
            rates: result.rates.map((rate) => ({
              ...rate,
              averagePerTraveller: averagePerTraveller(rate.price.totalAmount, travellers),
            })),
          },
    ),
    metadata: {
      source,
      total: hotels.length,
      page,
      pageSize,
      totalPages,
      destination,
      facets: {
        minPrice: Number.isFinite(minPrice) ? minPrice : 0,
        maxPrice,
        ...(travellers === undefined
          ? {}
          : {
              minAveragePerTraveller: averagePerTraveller(
                Number.isFinite(minPrice) ? minPrice : 0,
                travellers,
              ),
              maxAveragePerTraveller: averagePerTraveller(maxPrice, travellers),
            }),
        starRatings: [5, 4, 3, 2, 1]
          .map((value) => ({
            value,
            count: available.filter(({ hotel }) => hotel.starRating === value).length,
          }))
          .filter(({ count }) => count > 0),
        reviewScores: [9, 8, 7, 6].map((value) => ({
          value,
          count: available.filter(({ hotel }) => (hotel.reviewScore ?? 0) >= value).length,
        })),
        facilities: counts(available.map(({ hotel }) => hotel.facilities)),
        roomAmenities: counts(
          available.map(({ rates }) =>
            rates.flatMap(
              (rate) => rate.terms?.amenities.filter((amenity) => amenity.length <= 80) ?? [],
            ),
          ),
        ),
        transfersCount: available.filter(({ rates }) =>
          rates.some((rate) => rate.terms?.withTransfers === true),
        ).length,
        specialOfferCount: available.filter(({ rates }) =>
          rates.some((rate) => rate.terms?.promotions.length),
        ).length,
        beachDistances: [100, 500, 1000, 5000].map((value) => ({
          value,
          count: available.filter(
            ({ hotel }) =>
              hotel.beachDistanceMeters !== undefined && hotel.beachDistanceMeters <= value,
          ).length,
        })),
        mealTypes: counts(
          available.map(({ rates }) =>
            rates.flatMap((rate) => (rate.mealType ? [rate.mealType] : [])),
          ),
        ),
        propertyTypes: counts(
          available.map(({ hotel }) => (hotel.propertyType ? [hotel.propertyType] : [])),
        ),
        neighbourhoods: counts(
          available.map(({ hotel }) => (hotel.neighbourhood ? [hotel.neighbourhood] : [])),
        ),
        refundableCount: available.filter(({ rates }) => rates.some((rate) => rate.refundable))
          .length,
      },
    },
  };
}
