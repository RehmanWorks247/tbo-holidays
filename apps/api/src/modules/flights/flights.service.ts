import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import {
  type CreateFlightBooking,
  flightBookingPageSize,
  type FlightBookingResponse,
  flightCancellationViewSchema,
  type FlightQuoteResponse,
  flightQuoteResponseSchema,
  type FlightSearchRequest,
  flightSearchRequestSchema,
  type FlightSearchResponse,
  type FlightSegment,
  flightSegmentsSchema,
  type FlightServiceSelection,
  flightTravellerSchema,
  priceBreakdownSchema,
} from '@hotel/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type FlightBooking,
  type FlightCancellation,
  type FlightQuote,
  Prisma,
  type Refund,
} from '@prisma/client';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { averagePerTraveller } from '../pricing/currency.service';
import { PricingService } from '../pricing/pricing.service';
import { flightDocument, verifiedTickets } from './flight-documents';
import { canRequestFlightCancellation, flightQuoteMatchesCabin } from './flight-lookup';
import { FLIGHT_SUPPLIER, type FlightSupplier } from './flight-supplier';

const offerTtlMs = 15 * 60_000;
const searchTtlMs = 30_000;
const maxCachedSearches = 64;
const maxSearchBytes = 256 * 1024;
const cachedOfferSchema = z.object({
  scope: z.string().min(1),
  reference: z.string().min(1),
  price: priceBreakdownSchema.optional(),
  reconciliationReference: z.string().min(1),
  criteria: flightSearchRequestSchema,
  segments: flightSegmentsSchema,
  expiresAt: z.iso.datetime(),
});

function assertItinerary(itinerary: FlightSegment[][], criteria: FlightSearchRequest) {
  const expected = [
    { from: criteria.origin, to: criteria.destination, date: criteria.departureDate },
  ];
  if (criteria.returnDate)
    expected.push({ from: criteria.destination, to: criteria.origin, date: criteria.returnDate });
  if (
    itinerary.length !== expected.length ||
    expected.some(({ from, to, date }, index) => {
      const leg = itinerary[index];
      return (
        !leg?.length ||
        leg[0]?.origin !== from ||
        leg.at(-1)?.destination !== to ||
        leg[0]?.departure.slice(0, 10) !== date
      );
    })
  )
    throw new DomainError(
      'FLIGHT_ITINERARY_MISMATCH',
      'The supplier returned a different itinerary.',
      502,
    );
}

function sameFlights(a: FlightSegment[][], b: FlightSegment[][]) {
  const schedule = (legs: FlightSegment[][]) =>
    legs.map((leg) =>
      leg.map(({ origin, destination, airline, flightNumber, departure, arrival }) => ({
        origin,
        destination,
        airline,
        flightNumber,
        departure,
        arrival,
      })),
    );
  return isDeepStrictEqual(schedule(a), schedule(b));
}

function ageOn(birth: string, day: string): number {
  return (
    Number(day.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(day.slice(5) < birth.slice(5))
  );
}

function assertParty(
  request: CreateFlightBooking,
  criteria: FlightSearchRequest,
  passportRequired: boolean,
) {
  const counts = { adult: 0, child: 0, infant: 0 };
  const end = criteria.returnDate ?? criteria.departureDate;
  for (const passenger of request.travellers) {
    counts[passenger.type]++;
    const startAge = ageOn(passenger.dateOfBirth, criteria.departureDate);
    const endAge = ageOn(passenger.dateOfBirth, end);
    const typeForAge = (age: number) => (age < 2 ? 'infant' : age < 12 ? 'child' : 'adult');
    if (
      (passportRequired && !passenger.passportNumber) ||
      startAge < 0 ||
      passenger.dateOfBirth > new Date().toISOString().slice(0, 10) ||
      startAge > 120 ||
      typeForAge(startAge) !== passenger.type ||
      typeForAge(endAge) !== passenger.type ||
      (passenger.passportExpiry && passenger.passportExpiry < end)
    )
      throw new DomainError(
        'INVALID_FLIGHT_TRAVELLER',
        'Check each traveller’s age and passport dates for this itinerary.',
        422,
      );
  }
  if (
    counts.adult !== criteria.adults ||
    counts.child !== criteria.children ||
    counts.infant !== criteria.infants ||
    request.travellers.some(
      (p, i) =>
        p.type !==
        (i < criteria.adults
          ? 'adult'
          : i < criteria.adults + criteria.children
            ? 'child'
            : 'infant'),
    )
  )
    throw new DomainError(
      'FLIGHT_PARTY_MISMATCH',
      'Enter the quoted adults first, followed by children and infants.',
      422,
    );
}

@Injectable()
export class FlightsService {
  private readonly pendingSearches = new Map<string, Promise<FlightSearchResponse>>();
  private readonly recentSearches = new Map<
    string,
    { until: number; response: FlightSearchResponse }
  >();

  constructor(
    @Inject(FLIGHT_SUPPLIER) private readonly supplier: FlightSupplier,
    private readonly pricing: PricingService,
    private readonly redis: RedisService,
    private readonly db: DatabaseService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  async search(
    criteria: FlightSearchRequest,
    endUserIp: string,
    searchSessionId?: string,
  ): Promise<FlightSearchResponse> {
    if (criteria.departureDate < new Date().toISOString().slice(0, 10))
      throw new DomainError('DEPARTURE_PASSED', 'Choose a current or future departure date.', 422);

    // A booking can consume an Air trace. Only coalesce retries of one browser search,
    // never unrelated customers sharing an IP or a new search after a manual refresh.
    if (!searchSessionId || !this.config.get('TBO_AIR_READS_ENABLED', { infer: true }))
      return this.loadOffers(criteria, endUserIp);

    const key = createHash('sha256')
      .update(
        JSON.stringify([
          this.supplier.cacheScope,
          this.config.get('TBO_AIR_ENVIRONMENT', { infer: true }),
          this.config.get('TBO_AIR_SERVER_IP', { infer: true }),
          this.config.get('MARKUP_BASIS_POINTS', { infer: true }),
          endUserIp,
          searchSessionId,
          criteria,
        ]),
      )
      .digest('hex');
    const recent = this.recentSearches.get(key);
    if (recent && recent.until > Date.now()) return recent.response;
    const pending = this.pendingSearches.get(key);
    if (pending) return pending;

    const request = this.loadOffers(criteria, endUserIp);
    this.pendingSearches.set(key, request);
    try {
      const response = await request;
      // Retain only the public result after Redis has accepted every private offer.
      if (Buffer.byteLength(JSON.stringify(response)) <= maxSearchBytes) {
        const now = Date.now();
        for (const [id, entry] of this.recentSearches) {
          if (entry.until <= now || this.recentSearches.size >= maxCachedSearches)
            this.recentSearches.delete(id);
        }
        this.recentSearches.set(key, {
          until: Math.min(now + searchTtlMs, Date.parse(response.expiresAt)),
          response,
        });
      }
      return response;
    } finally {
      this.pendingSearches.delete(key);
    }
  }

  private async loadOffers(
    criteria: FlightSearchRequest,
    endUserIp: string,
  ): Promise<FlightSearchResponse> {
    const deadline = Date.now() + offerTtlMs;
    const expiresAt = new Date(deadline).toISOString();
    const travellers = criteria.adults + criteria.children + criteria.infants;
    const results = await this.supplier.search(criteria, endUserIp);
    if (deadline <= Date.now()) throw this.expired();
    const entries = results
      .filter((result) =>
        result.segments.every((leg) =>
          leg.every((segment) => !segment.cabinClass || segment.cabinClass === criteria.cabinClass),
        ),
      )
      .map((result) => {
        const price = this.pricing.calculateBookingTotal(result.price);
        if (price.currency !== criteria.currency)
          throw new DomainError(
            'SUPPLIER_CURRENCY_MISMATCH',
            'The flight fare uses another currency.',
            422,
            { availableCurrency: price.currency },
          );
        const cache = cachedOfferSchema.parse({
          scope: this.supplier.cacheScope,
          price,
          criteria,
          segments: result.segments,
          expiresAt,
          reference: result.reference,
          reconciliationReference: result.reconciliationReference,
        });
        assertItinerary(cache.segments, criteria);
        return {
          offer: {
            offerId: randomUUID(),
            segments: cache.segments,
            price,
            averagePerTraveller: averagePerTraveller(price.totalAmount, travellers),
            isLcc: result.isLcc,
            refundable: result.refundable,
          },
          cache,
        };
      });
    for (let offset = 0; offset < entries.length; offset += 100) {
      const pipeline = this.redis.client.pipeline();
      const part = entries.slice(offset, offset + 100);
      for (const { offer, cache } of part)
        pipeline.set('flight-offer:' + offer.offerId, JSON.stringify(cache), 'PXAT', deadline);
      try {
        const writes = await pipeline.exec();
        if (
          writes?.length !== part.length ||
          writes.some(([error, value]) => error || value !== 'OK')
        )
          throw new Error();
      } catch {
        throw new DomainError(
          'FLIGHT_SEARCH_UNAVAILABLE',
          'Flight availability could not be saved. Search again.',
          503,
        );
      }
    }
    if (deadline <= Date.now()) throw this.expired();
    return {
      environment: this.config.get('TBO_AIR_ENVIRONMENT', { infer: true }) ?? 'staging',
      offers: entries
        .map(({ offer }) => offer)
        .sort((a, b) => a.price.totalAmount - b.price.totalAmount),
      expiresAt,
    };
  }

  private async cachedOffer(offerId: string) {
    let raw: string | null;
    try {
      raw = await this.redis.client.get('flight-offer:' + offerId);
    } catch {
      throw new DomainError(
        'FLIGHT_SEARCH_UNAVAILABLE',
        'Flight search is temporarily unavailable.',
        503,
      );
    }
    if (!raw) throw this.expired();
    let cached: z.infer<typeof cachedOfferSchema>;
    try {
      cached = cachedOfferSchema.parse(JSON.parse(raw) as unknown);
    } catch {
      throw this.expired();
    }
    if (cached.scope !== this.supplier.cacheScope || Date.parse(cached.expiresAt) <= Date.now())
      throw this.expired();
    return cached;
  }

  async flightPriceForEstimate(offerId: string) {
    const { criteria, segments, price, expiresAt } = await this.cachedOffer(offerId);
    if (!price || price.currency !== criteria.currency) throw this.expired();
    assertItinerary(segments, criteria);
    return { criteria, segments, price, expiresAt };
  }

  async review(
    userId: string,
    offerId: string,
    selections?: FlightServiceSelection[],
  ): Promise<FlightQuoteResponse> {
    const cached = await this.cachedOffer(offerId);
    const partySize = cached.criteria.adults + cached.criteria.children + cached.criteria.infants;
    if (selections?.some((s) => s.passengerIndex >= partySize))
      throw new DomainError(
        'INVALID_FLIGHT_SERVICE',
        'The selected traveller is outside the quoted party.',
        422,
      );
    const review = await this.supplier.review(cached.reference, cached.criteria, selections);
    const returned = review.services
      .flatMap((service) =>
        (service.selectedPassengers ?? []).map((index) => service.id + ':' + index),
      )
      .sort();
    const requested = (selections ?? []).map((s) => s.optionId + ':' + s.passengerIndex).sort();
    if (!isDeepStrictEqual(returned, requested))
      throw new DomainError(
        'FLIGHT_SERVICE_UNAVAILABLE',
        'The selected flight services have changed. Review the current options.',
        409,
      );
    if (
      review.reconciliationReference !== cached.reconciliationReference ||
      !sameFlights(review.segments, cached.segments) ||
      review.segments.some((leg) =>
        leg.some((s) => s.cabinClass && s.cabinClass !== cached.criteria.cabinClass),
      ) ||
      review.price.currency !== cached.criteria.currency
    )
      throw new DomainError(
        'FLIGHT_OFFER_CHANGED',
        'The flight itinerary or currency changed. Search again.',
        409,
      );
    const expiresAt = new Date(
      Math.min(
        Date.parse(cached.expiresAt),
        Date.now() + this.config.get('QUOTE_TTL_SECONDS', { infer: true }) * 1000,
      ),
    );
    if (expiresAt.getTime() <= Date.now()) throw this.expired();
    const bookingSupported =
      review.bookingSupported && flightQuoteMatchesCabin(review.segments, cached.criteria);
    const quote = flightQuoteResponseSchema.parse({
      quoteId: randomUUID(),
      environment: this.config.get('TBO_AIR_ENVIRONMENT', { infer: true }) ?? 'staging',
      criteria: cached.criteria,
      segments: review.segments,
      price: this.pricing.calculateBookingTotal(review.price),
      isLcc: review.isLcc,
      refundable: review.refundable,
      expiresAt: expiresAt.toISOString(),
      fareRules: review.rules,
      services: review.services,
      passportRequired: review.passportRequired,
      bookingAvailable: bookingSupported && this.salesEnabled(),
    });
    await this.db.flightQuote.create({
      data: {
        id: quote.quoteId,
        userId,
        supplierScope: cached.scope,
        supplierEnvironment: quote.environment,
        supplierReference: review.reference,
        reconciliationReference: review.reconciliationReference,
        criteria: cached.criteria,
        itinerary: quote.segments,
        pricingSnapshot: quote.price,
        fareRules: quote.fareRules,
        services: quote.services,
        isLcc: quote.isLcc,
        refundable: quote.refundable,
        passportRequired: review.passportRequired,
        bookingSupported,
        expiresAt,
      },
    });
    return quote;
  }

  async createBooking(
    userId: string,
    request: CreateFlightBooking,
  ): Promise<FlightBookingResponse> {
    const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    const replay = async () => {
      const existing = await this.db.flightBooking.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey: request.idempotencyKey } },
        include: { quote: true, refunds: true, cancellation: true },
      });
      if (!existing) return null;
      if (existing.requestHash !== requestHash)
        throw new DomainError(
          'IDEMPOTENCY_CONFLICT',
          'This request key was already used with different details.',
          409,
        );
      return this.presentBooking(existing);
    };
    const existing = await replay();
    if (existing) return existing;
    try {
      const booking = await this.db.$transaction(async (tx) => {
        const quote = await tx.flightQuote.findFirst({ where: { id: request.quoteId, userId } });
        if (!quote) throw new DomainError('FLIGHT_QUOTE_NOT_FOUND', 'Flight quote not found.', 404);
        if (
          !quote.bookingSupported ||
          !this.salesEnabled() ||
          quote.supplierScope !== this.supplier.cacheScope
        )
          throw new DomainError(
            'FLIGHT_BOOKING_UNAVAILABLE',
            'Ticketing is unavailable for this fare.',
            503,
          );
        if (quote.expiresAt.getTime() <= Date.now()) throw this.expired();
        const criteria = flightSearchRequestSchema.parse(quote.criteria);
        if (!flightQuoteMatchesCabin(quote.itinerary, criteria))
          throw new DomainError(
            'FLIGHT_BOOKING_UNAVAILABLE',
            'The cabin could not be verified for every flight.',
            409,
          );
        assertParty(request, criteria, quote.passportRequired);
        const used = await tx.flightQuote.updateMany({
          where: { id: quote.id, userId, consumedAt: null, expiresAt: { gt: new Date() } },
          data: { consumedAt: new Date() },
        });
        if (!used.count)
          throw new DomainError(
            'FLIGHT_QUOTE_USED',
            'This quote is no longer available for booking.',
            409,
          );
        const price = priceBreakdownSchema.parse(quote.pricingSnapshot);
        return tx.flightBooking.create({
          data: {
            quoteId: quote.id,
            userId,
            idempotencyKey: request.idempotencyKey,
            requestHash,
            reconciliationReference: quote.reconciliationReference,
            currency: price.currency,
            totalAmount: price.totalAmount,
            travellers: request.travellers,
            contact: request.contact,
          },
          include: { quote: true, refunds: true, cancellation: true },
        });
      });
      return this.presentBooking(booking);
    } catch (error) {
      if (
        (error instanceof DomainError && error.code === 'FLIGHT_QUOTE_USED') ||
        (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      ) {
        const concurrent = await replay();
        if (concurrent) return concurrent;
        throw new DomainError(
          'FLIGHT_QUOTE_USED',
          'This flight search has already been used for a booking. Search again.',
          409,
        );
      }
      throw error;
    }
  }

  async getBooking(userId: string, id: string) {
    const row = await this.db.flightBooking.findFirst({
      where: { id, userId },
      include: { quote: true, refunds: true, cancellation: true },
    });
    if (!row) throw new DomainError('FLIGHT_BOOKING_NOT_FOUND', 'Flight booking not found.', 404);
    return this.presentBooking(row);
  }

  async document(userId: string, id: string, type: 'ticket' | 'receipt') {
    const row = await this.db.flightBooking.findFirst({
      where: { id, userId },
      include: { quote: true, refunds: true, cancellation: true },
    });
    if (!row) throw new DomainError('FLIGHT_BOOKING_NOT_FOUND', 'Flight booking not found.', 404);
    const booking = this.presentBooking(row);
    const passengers = flightTravellerSchema.array().parse(row.travellers);
    if (type === 'receipt' && booking.receiptAvailable)
      return flightDocument(booking, null, passengers);
    const tickets = verifiedTickets(row.tickets, passengers.length);
    if (type === 'ticket' && booking.ticketAvailable && tickets)
      return flightDocument(booking, tickets, passengers);
    throw new DomainError(
      'FLIGHT_DOCUMENT_PENDING',
      'This document is unavailable for this booking.',
      409,
    );
  }

  async listBookings(userId: string, page: number) {
    const [rows, total] = await this.db.$transaction([
      this.db.flightBooking.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * flightBookingPageSize,
        take: flightBookingPageSize,
        include: { quote: true, refunds: true, cancellation: true },
      }),
      this.db.flightBooking.count({ where: { userId } }),
    ]);
    return { items: rows.map((row) => this.presentBooking(row)), page, total };
  }

  private presentBooking(
    row: FlightBooking & {
      quote: FlightQuote;
      refunds: Refund[];
      cancellation: FlightCancellation | null;
    },
  ): FlightBookingResponse {
    const q = row.quote;
    const quote = flightQuoteResponseSchema.parse({
      quoteId: q.id,
      environment: q.supplierEnvironment,
      criteria: q.criteria,
      segments: q.itinerary,
      expiresAt: q.expiresAt.toISOString(),
      price: q.pricingSnapshot,
      isLcc: q.isLcc,
      refundable: q.refundable,
      fareRules: q.fareRules,
      services: q.services,
      passportRequired: q.passportRequired,
      bookingAvailable: false,
    });
    const refunds = row.refunds.map((r) => ({
      amount: r.amount,
      currency: priceBreakdownSchema.shape.currency.parse(r.currency),
      status: r.status,
      createdAt: r.createdAt.toISOString(),
    }));
    const c = row.cancellation;
    const cancellation = c
      ? flightCancellationViewSchema.parse({
          status: c.status,
          quoteId: c.quoteId ?? undefined,
          penaltyAmount: c.penaltyAmount ?? undefined,
          expiresAt: c.expiresAt?.toISOString(),
          refundAmount: c.refundAmount ?? undefined,
        })
      : undefined;
    return {
      receiptAvailable: ['PAYMENT_SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'].includes(
        row.paymentStatus,
      ),
      ticketAvailable:
        row.status === 'TICKETED' &&
        Boolean(
          row.pnr &&
          Array.isArray(row.travellers) &&
          verifiedTickets(row.tickets, row.travellers.length),
        ),
      cancellationAvailable: !c && canRequestFlightCancellation(row),
      ...(cancellation ? { cancellation } : {}),
      refunds,
      refundedAmount: refunds.reduce(
        (sum, r) => sum + (r.status === 'SUCCEEDED' ? r.amount : 0),
        0,
      ),
      id: row.id,
      status: row.status,
      paymentStatus: row.paymentStatus,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      quote,
      ...(row.status === 'TICKETED' && row.pnr ? { pnr: row.pnr } : {}),
    };
  }

  private salesEnabled() {
    return (
      this.config.get('TBO_AIR_BOOKINGS_ENABLED', { infer: true }) &&
      this.config.get('JOBS_ENABLED', { infer: true })
    );
  }
  private expired() {
    return new DomainError(
      'FLIGHT_OFFER_EXPIRED',
      'This fare has expired. Search again for current availability.',
      409,
    );
  }
}
