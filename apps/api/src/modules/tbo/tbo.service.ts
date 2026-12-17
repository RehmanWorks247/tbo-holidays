import { createHash } from 'node:crypto';

import {
  type Hotel,
  type HotelMapPricesRequest,
  hotelMapPricesRequestSchema,
  type HotelSearchRequest,
  hotelSearchRequestSchema,
  supplierCurrencyMismatchDetailsSchema,
} from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import type {
  HotelSupplier,
  SupplierBookingLookup,
  SupplierBookingRequest,
  SupplierBookingResult,
  SupplierFunding,
  SupplierRate,
  SupplierSearchResult,
} from '../hotels/hotel-supplier';
import { assertMinorAmount, CurrencyService } from '../pricing/currency.service';
import {
  tboHotelCodeSchema,
  tboPreBookResponseSchema,
  tboSearchResponseSchema,
} from './dto/tbo.schemas';
import { tboBookResponseSchema, tboCancelResponseSchema } from './dto/tbo-booking.schemas';
import { mapHotelRate } from './mappers/tbo-hotel.mapper';
import { TboClient } from './tbo.client';
import { bookingRequest, configuredBookingEndpoint } from './tbo-booking.transport';
import { getTboBooking } from './tbo-booking-lookup';
import { TboCatalogService } from './tbo-catalog.service';
import {
  bookPayment,
  fundingSource,
  fundingUnavailable,
  paymentMode,
  quoteFunding,
} from './tbo-hotel-settlement';

function parseResponse<T>(schema: z.ZodType<T>, response: unknown): T {
  const parsed = schema.safeParse(response);
  if (!parsed.success) {
    throw new DomainError(
      'INVALID_SUPPLIER_RESPONSE',
      'The supplier returned an unsupported response.',
      502,
    );
  }
  return parsed.data;
}

@Injectable()
export class TboService implements HotelSupplier {
  readonly name = 'TBO';
  readonly cacheScope: string;

  constructor(
    private readonly client: TboClient,
    private readonly money: CurrencyService,
    private readonly catalog: TboCatalogService,
    private readonly config: ConfigService<Environment, true>,
  ) {
    this.cacheScope = createHash('sha256')
      .update(
        JSON.stringify([
          config.get('TBO_BASE_URL', { infer: true }),
          config.get('TBO_USERNAME', { infer: true }),
        ]),
      )
      .digest('hex');
  }

  async searchHotels(input: HotelSearchRequest): Promise<SupplierSearchResult[]> {
    this.assertCriteria(input);
    const deadline = Date.now() + this.config.get('TBO_SEARCH_TIMEOUT_MS', { infer: true });
    const selectedCode = input.hotelId
      ? this.parseCode(input.hotelId, 'INVALID_HOTEL_ID')
      : undefined;
    const catalog = await this.catalog.getSearchHotels(input.destination, selectedCode, deadline);
    return this.searchCatalog(catalog, input, deadline, selectedCode);
  }

  async searchMapPrices(input: HotelMapPricesRequest): Promise<SupplierSearchResult[]> {
    if (!hotelMapPricesRequestSchema.safeParse(input).success)
      throw new DomainError('INVALID_SEARCH', 'The hotel price check is invalid.', 400);
    const deadline = Date.now() + this.config.get('TBO_SEARCH_TIMEOUT_MS', { infer: true });
    const catalog = await this.catalog.getMapHotels(input.hotelIds);
    if (catalog.some((hotel) => !input.hotelIds.includes(hotel.id))) throw this.invalidResponse();
    return this.searchCatalog(catalog, input, deadline);
  }

  private async searchCatalog(
    catalog: Hotel[],
    input: HotelSearchRequest | HotelMapPricesRequest,
    deadline: number,
    selectedCode?: string,
  ): Promise<SupplierSearchResult[]> {
    const hotels = new Map(catalog.map((hotel) => [hotel.id, hotel]));
    if (hotels.size !== catalog.length) throw this.invalidResponse();
    if (selectedCode && !hotels.has(selectedCode)) {
      throw new DomainError(
        'HOTEL_NOT_AVAILABLE',
        'This hotel is not available in the selected destination.',
        404,
      );
    }
    const codes = selectedCode ? [selectedCode] : [...hotels.keys()];
    const results: SupplierSearchResult[] = [];
    const seenRates = new Set<string>();
    // Bound concurrent requests; do not flood the supplier for a large destination.
    for (let offset = 0; offset < codes.length; offset += 300) {
      const batches: string[][] = [];
      for (let start = offset; start < Math.min(offset + 300, codes.length); start += 100) {
        batches.push(codes.slice(start, start + 100));
      }
      const responses = await Promise.all(
        batches.map((batch) =>
          this.searchCodes(batch, input, deadline, batch.length === codes.length),
        ),
      );
      for (const response of responses) {
        for (const hotel of response.HotelResult) {
          const details = hotels.get(hotel.HotelCode);
          if (!details) throw this.invalidResponse();
          if (hotel.Rooms.length === 0) continue;
          for (const room of hotel.Rooms) {
            if (seenRates.has(room.BookingCode)) throw this.invalidResponse();
            seenRates.add(room.BookingCode);
          }
          results.push({
            hotel: details,
            rates: hotel.Rooms.map((room) =>
              mapHotelRate(room, hotel.HotelCode, hotel.Currency, this.money, hotel.RateConditions),
            ),
          });
        }
      }
    }
    return results;
  }

  async getHotelDetails(hotelId: string): Promise<Hotel> {
    const code = this.parseCode(hotelId, 'INVALID_HOTEL_ID');
    return this.catalog.getHotelDetails(code, true);
  }

  async getAvailability(hotelId: string, input: HotelSearchRequest): Promise<SupplierRate[]> {
    this.assertCriteria(input);
    const code = this.parseCode(hotelId, 'INVALID_HOTEL_ID');
    const response = await this.searchCodes([code], input);
    const hotel = response.HotelResult.find((item) => item.HotelCode === code);
    return (
      hotel?.Rooms.map((room) =>
        mapHotelRate(room, hotel.HotelCode, hotel.Currency, this.money, hotel.RateConditions),
      ) ?? []
    );
  }

  async recheckPrice(supplierRateId: string): Promise<SupplierRate> {
    if (!supplierRateId || supplierRateId.length > 4096)
      throw new DomainError('RATE_EXPIRED', 'Please search again to refresh this room.', 409);
    const source = fundingSource(this.config, this.cacheScope);
    const result = parseResponse(
      tboPreBookResponseSchema,
      await this.client.read('PreBook', {
        BookingCode: supplierRateId,
        PaymentMode: paymentMode[source.method],
      }),
    );
    const candidates = result.HotelResult.flatMap((hotel) =>
      hotel.Rooms.map((room) => ({ hotel, room })),
    );
    // Never silently substitute a different room if a response is ambiguous.
    if (candidates.length !== 1 || !candidates[0]) {
      throw new DomainError(
        'HOTEL_NOT_AVAILABLE',
        'Please search again to select an available room.',
        409,
      );
    }
    // The supplied specification does not establish token rotation at PreBook.
    // Never accept a different unit just because it is the only result.
    if (candidates[0].room.BookingCode !== supplierRateId)
      throw new DomainError(
        'HOTEL_RATE_CHANGED',
        'The selected room has changed. Please search again.',
        409,
      );
    const rate = mapHotelRate(
      candidates[0].room,
      candidates[0].hotel.HotelCode,
      candidates[0].hotel.Currency,
      this.money,
      candidates[0].hotel.RateConditions,
    );
    return {
      ...rate,
      funding: await quoteFunding(this.config, this.money, source, rate.price, candidates[0].hotel),
    };
  }

  matchesFunding(funding: SupplierFunding | undefined): boolean {
    const source = fundingSource(this.config, this.cacheScope);
    if (!funding) return source.method === 'credit';
    return (
      funding.method === source.method &&
      funding.accountScope === source.accountScope &&
      funding.sourceScope === source.sourceScope
    );
  }

  async createBooking(input: SupplierBookingRequest): Promise<SupplierBookingResult> {
    if (!this.config.get('TBO_BOOKINGS_ENABLED', { infer: true }))
      throw new DomainError(
        'SUPPLIER_INTEGRATION_REQUIRED',
        'Supplier booking requires verified account configuration.',
        503,
      );
    if (!input.bookingReference)
      throw new DomainError(
        'SUPPLIER_REFERENCE_REQUIRED',
        'A durable lookup reference is required.',
        500,
      );
    const total =
      input.expectedPrice.baseAmount +
      input.expectedPrice.taxAmount +
      input.expectedPrice.feeAmount;
    assertMinorAmount(total);
    if (
      !this.matchesFunding(input.funding) ||
      (input.funding &&
        (input.funding.amount !== total ||
          input.funding.currency !== input.expectedPrice.currency ||
          input.funding.feeAmount !== 0))
    )
      throw fundingUnavailable();
    configuredBookingEndpoint(this.config, 'Book');
    const digits = this.money.digits(input.expectedPrice.currency);
    const result = parseResponse(
      tboBookResponseSchema,
      await bookingRequest(this.config, 'Book', {
        BookingCode: input.supplierRateId,
        ClientReferenceId: input.clientReference,
        BookingReferenceId: input.bookingReference,
        TotalFare: total / 10 ** digits,
        EmailId: input.contact.email,
        PhoneNumber: input.contact.phone,
        BookingType: 'Voucher',
        ...(input.specialRequest ? { SpecialRequest: input.specialRequest } : {}),
        ...(await bookPayment(this.config, input.funding, digits)),
        CustomerDetails: input.rooms.map((_room, index) => ({
          CustomerNames: input.guests
            .filter((guest) => guest.roomIndex === index)
            .map((guest) => ({
              Title:
                guest.title === 'Mrs'
                  ? 'Mrs'
                  : guest.title === 'Ms' || guest.title === 'Miss'
                    ? 'Ms'
                    : 'Mr',
              FirstName: guest.firstName,
              LastName: guest.lastName,
              Type: guest.type === 'ADULT' ? 'Adult' : 'Child',
            })),
        })),
      }),
    );
    if (result.ClientReferenceId && result.ClientReferenceId !== input.clientReference)
      throw this.invalidResponse();
    if (
      result.Status.Code === 200 &&
      result.ClientReferenceId === input.clientReference &&
      result.ConfirmationNumber
    )
      return {
        status: 'confirmed',
        supplierBookingId: result.ConfirmationNumber,
        requiresVerification: true,
        confirmationNumber: result.ConfirmationNumber,
      };
    // HTTP/body errors do not prove rejection under the supplied account contract.
    return { status: 'pending' };
  }

  getBooking(reference: SupplierBookingLookup): Promise<SupplierBookingResult> {
    return getTboBooking(this.config, this.money, reference);
  }

  assertCancellationAvailable(): void {
    configuredBookingEndpoint(this.config, 'Cancel');
  }

  async cancelBooking(input: {
    clientReference: string;
    supplierBookingId: string;
  }): Promise<{ status: 'cancelled' | 'pending' }> {
    const result = parseResponse(
      tboCancelResponseSchema,
      await bookingRequest(this.config, 'Cancel', { ConfirmationNumber: input.supplierBookingId }),
    );
    if (result.ConfirmationNumber && result.ConfirmationNumber !== input.supplierBookingId)
      throw this.invalidResponse();
    return {
      status:
        result.Status.Code === 200 && result.ConfirmationNumber === input.supplierBookingId
          ? 'cancelled'
          : 'pending',
    };
  }

  private async searchCodes(
    codes: string[],
    input: HotelSearchRequest | HotelMapPricesRequest,
    deadline?: number,
    entireSearch = true,
  ) {
    const body = {
      CheckIn: input.checkIn,
      CheckOut: input.checkOut,
      HotelCodes: codes.join(','),
      GuestNationality: input.nationality,
      PaxRooms: input.rooms.map((room) => ({
        Adults: room.adults,
        Children: room.childrenAges.length,
        ChildrenAges: room.childrenAges,
      })),
      ResponseTime: 23,
      IsDetailedResponse: false,
      Filters: { MealType: 'All' },
    };
    // A requested map check is always one batch and one HTTP attempt.
    const result = parseResponse(
      tboSearchResponseSchema,
      'hotelIds' in input
        ? await this.client.read('Search', body, deadline, { retry: false })
        : await this.client.read('Search', body, deadline),
    );
    const seenHotels = new Set<string>();
    const seenRates = new Set<string>();
    for (const hotel of result.HotelResult) {
      if (!codes.includes(hotel.HotelCode) || seenHotels.has(hotel.HotelCode))
        throw this.invalidResponse();
      seenHotels.add(hotel.HotelCode);
      for (const room of hotel.Rooms) {
        if (room.Name.length !== input.rooms.length || seenRates.has(room.BookingCode))
          throw this.invalidResponse();
        seenRates.add(room.BookingCode);
      }
    }
    const returnedCurrencies = new Set(
      result.HotelResult.filter((hotel) => hotel.Rooms.length > 0).map((hotel) => hotel.Currency),
    );
    if ([...returnedCurrencies].some((currency) => currency !== input.currency)) {
      const suggestion = supplierCurrencyMismatchDetailsSchema.safeParse({
        availableCurrency:
          entireSearch && returnedCurrencies.size === 1 ? [...returnedCurrencies][0] : undefined,
      });
      throw new DomainError(
        'SUPPLIER_CURRENCY_MISMATCH',
        'The supplier account does not return the requested currency.',
        422,
        suggestion.success ? suggestion.data : undefined,
      );
    }
    return result;
  }

  private assertCriteria(input: HotelSearchRequest): void {
    if (!hotelSearchRequestSchema.safeParse(input).success)
      throw new DomainError('INVALID_SEARCH', 'The hotel search criteria are invalid.', 400);
  }

  private parseCode(value: string, errorCode: string): string {
    const parsed = tboHotelCodeSchema.safeParse(value);
    if (!parsed.success)
      throw new DomainError(
        errorCode,
        'A valid supplier destination or hotel code is required.',
        400,
      );
    return parsed.data;
  }

  private invalidResponse(): DomainError {
    return new DomainError(
      'INVALID_SUPPLIER_RESPONSE',
      'The supplier returned an unsupported response.',
      502,
    );
  }
}
