import { createHash } from 'node:crypto';

import {
  type CancellationPolicy,
  type Hotel,
  type HotelRoomType,
  hotelSchema,
} from '@hotel/contracts';

import { DomainError } from '../../../common/errors/domain-error';
import type { SupplierRate } from '../../hotels/hotel-supplier';
import type { CurrencyService } from '../../pricing/currency.service';
import type { TboCatalogHotel, TboDetails, TboRoom } from '../dto/tbo.schemas';
import { tboPolicyLocalDate, tboRoomSchema } from '../dto/tbo.schemas';
import { plainText } from '../tbo-text';

function imageUrls(images: string[]): string[] {
  return images.flatMap((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.username === '' && url.password === ''
        ? [url.href]
        : [];
    } catch {
      return [];
    }
  });
}

export function requiredText(value: string): string {
  const normalized = plainText(value);
  if (!normalized) throw invalidResponse();
  return normalized;
}

function invalidResponse(): DomainError {
  return new DomainError(
    'INVALID_SUPPLIER_RESPONSE',
    'The supplier returned invalid hotel data.',
    502,
  );
}

const STAR_RATINGS = { OneStar: 1, TwoStar: 2, ThreeStar: 3, FourStar: 4, FiveStar: 5 } as const;

function mapCoordinates(hotel: TboCatalogHotel): Pick<Hotel, 'latitude' | 'longitude'> {
  const pairs = [hotel.Map, `${hotel.Latitude ?? ''}|${hotel.Longitude ?? ''}`];
  for (const value of pairs) {
    const coordinates = /^\s*([+-]?\d+(?:\.\d+)?)\s*\|\s*([+-]?\d+(?:\.\d+)?)\s*$/.exec(
      value ?? '',
    );
    if (!coordinates) continue;
    const latitude = Number(coordinates[1]);
    const longitude = Number(coordinates[2]);
    if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) return { latitude, longitude };
  }
  return {};
}

export function mapCatalogHotel(hotel: TboCatalogHotel): Hotel {
  const rating = hotel.HotelRating;
  return {
    id: hotel.HotelCode,
    name: requiredText(hotel.HotelName ?? ''),
    ...mapCoordinates(hotel),
    ...(hotel.Description ? { description: plainText(hotel.Description) } : {}),
    ...(hotel.Address ? { address: plainText(hotel.Address) } : {}),
    ...(hotel.CityName ? { city: plainText(hotel.CityName) } : {}),
    ...(hotel.CountryCode ? { countryCode: hotel.CountryCode } : {}),
    ...(rating !== undefined
      ? { starRating: typeof rating === 'number' ? rating : STAR_RATINGS[rating] }
      : {}),
    images: imageUrls(hotel.Images ?? []),
    facilities: (hotel.HotelFacilities ?? []).map(plainText).filter(Boolean),
  };
}

export function mapCityCatalog(
  rows: TboCatalogHotel[],
  destination: { id: string; name: string; countryCode: string; country?: { name: string } },
  deferLocationChecks = false,
): { hotels: Hotel[]; unnamedHotelIds: string[]; disputedHotelIds: string[] } {
  const countryName = destination.country?.name.trim().toUpperCase();
  const seen = new Set<string>();
  const hotels: Hotel[] = [];
  const unnamedHotelIds: string[] = [];
  const disputedHotelIds: string[] = [];
  for (const row of rows) {
    if (seen.has(row.HotelCode)) throw invalidResponse();
    seen.add(row.HotelCode);
    if (
      (row.CountryCode &&
        row.CountryCode !== destination.countryCode &&
        row.CountryCode !== countryName) ||
      (row.CityId && row.CityId !== destination.id)
    ) {
      if (!deferLocationChecks) throw invalidResponse();
      disputedHotelIds.push(row.HotelCode);
      continue;
    }
    if (!row.HotelName) {
      unnamedHotelIds.push(row.HotelCode);
      continue;
    }
    const hotel = hotelSchema.parse({
      ...mapCatalogHotel(row),
      city: destination.name,
      countryCode: destination.countryCode,
      source: 'live',
    });
    if (hotel.name.length > 500) throw invalidResponse();
    hotels.push(hotel);
  }
  return { hotels, unnamedHotelIds, disputedHotelIds };
}

function roomTypeKey(hotelId: string, roomId: string): string {
  return createHash('sha256')
    .update(JSON.stringify(['hotel-room', hotelId, roomId]))
    .digest('hex')
    .slice(0, 32);
}

export function mapHotelRoomTypes(hotel: TboDetails): HotelRoomType[] {
  const rooms = new Map<string, HotelRoomType | null>();
  for (const row of hotel.RoomDetails ?? []) {
    if (!row || row.RoomId === '0') continue;
    const name = plainText(row.RoomName);
    if (!name) continue;
    const key = roomTypeKey(hotel.HotelCode, row.RoomId);
    if (rooms.has(key)) {
      // Repeated identifiers cannot unambiguously identify a single room.
      rooms.set(key, null);
      continue;
    }
    const description = plainText(row.RoomDescription ?? '');
    const size = plainText(row.RoomSize ?? '');
    rooms.set(key, {
      key,
      name,
      images: [...new Set(imageUrls(row.imageURL ?? []))],
      ...(description ? { description } : {}),
      ...(size && !/^0+(?:[.,]0+)?(?:\s|$)/.test(size) ? { size } : {}),
    });
  }
  return [...rooms.values()].filter((room): room is HotelRoomType => room !== null);
}

export function mapHotelDetails(hotel: TboDetails, existing?: Hotel): Hotel {
  const mapped = mapCatalogHotel(hotel);
  if (!existing) return mapped;
  return {
    ...existing,
    ...mapped,
    // Without a detail city ID, keep the catalogue's verified destination.
    ...(!hotel.CityId && existing.city ? { city: existing.city } : {}),
    images: hotel.Images === undefined ? existing.images : mapped.images,
    facilities: hotel.HotelFacilities === undefined ? existing.facilities : mapped.facilities,
  };
}

export function mapHotelRate(
  room: TboRoom,
  hotelId: string,
  currency: string,
  money: CurrencyService,
  rateConditions: string[] = [],
): SupplierRate {
  const parsed = tboRoomSchema.safeParse(room);
  if (!parsed.success) throw invalidResponse();
  const source = parsed.data;
  const totalAmount = money.toMinorUnits(source.TotalFare, currency);
  const taxAmount = money.toMinorUnits(source.TotalTax, currency);
  const extraGuestAmount =
    source.ExtraGuestCharges === undefined
      ? undefined
      : money.toMinorUnits(source.ExtraGuestCharges, currency);
  if (
    taxAmount > totalAmount ||
    (extraGuestAmount !== undefined && extraGuestAmount > totalAmount)
  ) {
    throw new DomainError(
      'INVALID_SUPPLIER_PRICE',
      'The supplier returned inconsistent pricing.',
      502,
    );
  }
  const cancellationPolicies: CancellationPolicy[] = (source.CancelPolicies ?? []).map((policy) => {
    const from = tboPolicyLocalDate(policy.FromDate);
    if (!from) throw invalidResponse();
    const common = {
      from,
      timeBasis: 'property-local' as const,
      ...(policy.Index !== undefined ? { roomIndex: policy.Index - 1 } : {}),
    };
    if (policy.ChargeType === 'Fixed') {
      return {
        ...common,
        chargeType: 'fixed',
        amount: money.toMinorUnits(policy.CancellationCharge, currency),
        currency,
      };
    }
    // Percentages are represented exactly in hundredths of one percent.
    const [whole = '0', fraction = ''] = String(policy.CancellationCharge).split('.');
    return {
      ...common,
      chargeType: 'percentage',
      percentageBasisPoints: Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2)),
    };
  });
  const roomNames = source.Name.map(requiredText);
  return {
    hotelId,
    supplierRateId: source.BookingCode,
    roomName: roomNames.join(' + '),
    ...(source.RoomID?.length && source.RoomID.every((id) => id !== '0')
      ? { roomTypeKeys: source.RoomID.map((id) => roomTypeKey(hotelId, id)) }
      : {}),
    ...(source.MealType ? { mealType: plainText(source.MealType) } : {}),
    refundable: source.IsRefundable ?? false,
    // Candidate account contract: the combination fare already includes tax and extra guests.
    price: {
      currency,
      baseAmount: totalAmount - taxAmount,
      taxAmount,
      feeAmount: 0,
      ...(source.RecommendedSellingRate !== undefined
        ? {
            minimumSellingAmount: money.toMinorUnits(source.RecommendedSellingRate, currency, 'up'),
          }
        : {}),
    },
    cancellationPolicies,
    terms: {
      roomNames,
      ...(source.Inclusion !== undefined ? { inclusion: plainText(source.Inclusion) } : {}),
      amenities: (source.Amenities ?? []).map(plainText).filter(Boolean),
      promotions: (source.RoomPromotion ?? []).flat().map(plainText).filter(Boolean),
      ...(source.WithTransfers !== undefined ? { withTransfers: source.WithTransfers } : {}),
      rateConditions: rateConditions.map(plainText).filter(Boolean),
      supplements: (source.Supplements ?? []).flat().map((supplement) => ({
        ...(supplement.Index !== undefined ? { roomIndex: supplement.Index - 1 } : {}),
        payment: supplement.Type === 'Included' ? ('included' as const) : ('at-property' as const),
        description: plainText(supplement.Description),
        amount: money.toMinorUnits(supplement.Price, supplement.Currency),
        currency: supplement.Currency,
      })),
      ...(extraGuestAmount === undefined ? {} : { extraGuestAmount }),
    },
  };
}
