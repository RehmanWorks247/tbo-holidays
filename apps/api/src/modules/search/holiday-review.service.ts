import { readFileSync } from 'node:fs';

import {
  type FlightQuoteResponse,
  type HolidayEstimate,
  type HolidayEstimateRequest,
  holidayFlightParty,
  type HolidayReview,
  type HolidayReviewRequest,
  parseFlightAirports,
  type QuoteResponse,
  resolveHolidayArrival,
} from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { FlightsService } from '../flights/flights.service';
import { assertMinorAmount } from '../pricing/currency.service';
import { averagePerTraveller } from './hotel-results';
import { SearchService } from './search.service';

const airports = parseFlightAirports(
  readFileSync(require.resolve('@hotel/contracts/flight-airports.tsv'), 'utf8'),
);

function combinedPrice(
  hotel: Pick<QuoteResponse, 'rooms' | 'hotel' | 'checkIn' | 'checkOut' | 'price' | 'expiresAt'>,
  flight: Pick<FlightQuoteResponse, 'criteria' | 'segments' | 'price' | 'expiresAt'>,
) {
  const party = holidayFlightParty(hotel.rooms);
  const { criteria, segments } = flight;
  if (
    criteria.adults !== party.adults ||
    criteria.children !== party.children ||
    criteria.infants !== party.infants ||
    segments.length !== 2 ||
    segments[0]?.at(-1)?.arrival.slice(0, 10) !== hotel.checkIn ||
    segments[1]?.[0]?.departure.slice(0, 10) !== hotel.checkOut ||
    resolveHolidayArrival(hotel.hotel, airports) !== criteria.destination
  )
    throw new DomainError(
      'HOLIDAY_ITINERARY_MISMATCH',
      'Choose return flights that match the hotel, stay dates and travellers.',
      409,
    );
  if (hotel.price.currency !== flight.price.currency)
    throw new DomainError(
      'HOLIDAY_CURRENCY_MISMATCH',
      'Choose a room and flights priced in the same currency.',
      409,
    );
  const totalAmount = hotel.price.totalAmount + flight.price.totalAmount;
  assertMinorAmount(totalAmount);
  const deadline = Math.min(Date.parse(hotel.expiresAt), Date.parse(flight.expiresAt));
  if (deadline <= Date.now())
    throw new DomainError(
      'HOLIDAY_REVIEW_EXPIRED',
      'Your selection expired. Return to the holiday to choose current prices.',
      409,
    );
  return {
    totalAmount,
    currency: hotel.price.currency,
    expiresAt: new Date(deadline).toISOString(),
  };
}

export function combineHolidayQuotes(
  hotel: QuoteResponse,
  flight: FlightQuoteResponse,
): HolidayReview {
  return { hotel, flight, ...combinedPrice(hotel, flight) };
}

@Injectable()
export class HolidayReviewService {
  constructor(
    private readonly hotels: SearchService,
    private readonly flights: FlightsService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  private assertSameEnvironment() {
    const hotelMode = this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true });
    const flightMode = this.config.get('TBO_AIR_ENVIRONMENT', { infer: true }) ?? 'staging';
    if (!hotelMode || hotelMode !== flightMode)
      throw new DomainError(
        'HOLIDAY_REVIEW_UNAVAILABLE',
        'Combined price review is unavailable for these suppliers.',
        503,
      );
  }

  async estimate(input: HolidayEstimateRequest): Promise<HolidayEstimate> {
    this.assertSameEnvironment();
    const [hotel, flight] = await Promise.all([
      this.hotels.hotelPriceForEstimate(input.rateId),
      this.flights.flightPriceForEstimate(input.offerId),
    ]);
    const price = combinedPrice(hotel, flight);
    const { adults, children, infants } = flight.criteria;
    return {
      ...price,
      averagePerTraveller: averagePerTraveller(price.totalAmount, adults + children + infants),
    };
  }

  async review(userId: string, input: HolidayReviewRequest): Promise<HolidayReview> {
    this.assertSameEnvironment();
    const [hotel, flight] = await Promise.all([
      this.hotels.recheckHotelRate(input.rateId, userId),
      this.flights.review(userId, input.offerId, input.selections),
    ]);
    return combineHolidayQuotes(hotel, flight);
  }
}
