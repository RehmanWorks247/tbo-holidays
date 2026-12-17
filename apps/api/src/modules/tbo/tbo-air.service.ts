import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import { currencySchema, type FlightSearchRequest } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import { RedisService } from '../../infrastructure/redis/redis.service';
import type {
  FlightDispatchInput,
  FlightLookupInput,
  FlightSupplier,
  SupplierFlightRefundQuote,
  SupplierFlightReview,
} from '../flights/flight-supplier';
import { assertMinorAmount, CurrencyService } from '../pricing/currency.service';
import {
  type AirOffer,
  airQuote,
  type AirQuotedOffer,
  airRules,
  airSearch,
  airServices,
  type PrivateReference,
  privateReference,
  quoteOffer,
} from './dto/tbo-air.schemas';
import { airCabin, publicAirSegment } from './mappers/tbo-air-segment';
import { airExpired, airFingerprint, airInvalid, TboAirClient } from './tbo-air.client';
import {
  airBookingBody,
  airBookingReceipt,
  airLookupResult,
  canBookAirOffer,
} from './tbo-air-booking';
import {
  creditQuote,
  refundReceipt,
  refundRequest,
  refundUnavailable,
  type TicketRefundInput,
} from './tbo-air-refunds';
import { mapAirServices } from './tbo-air-services';
import { plainText } from './tbo-text';

function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) throw airInvalid();
  return result.data;
}

function readReference(reference: string, scope: string) {
  let data: unknown;
  try {
    data = JSON.parse(reference) as unknown;
  } catch {
    throw airExpired();
  }
  const parsed = privateReference.safeParse(data);
  if (!parsed.success || parsed.data.scope !== scope) throw airExpired();
  return parsed.data;
}

const cabin = { economy: 2, premium_economy: 3, business: 4 };
function requestSegment(
  origin: string,
  destination: string,
  date: string,
  cabinClass: FlightSearchRequest['cabinClass'],
) {
  const time = date + 'T00:00:00';
  return {
    Origin: origin,
    Destination: destination,
    PreferredDepartureTime: time,
    PreferredArrivalTime: time,
    FlightCabinClass: cabin[cabinClass],
  };
}

@Injectable()
export class TboAirService implements FlightSupplier {
  constructor(
    private readonly client: TboAirClient,
    private readonly redis: RedisService,
    private readonly money: CurrencyService,
  ) {}

  get cacheScope() {
    return this.client.cacheScope;
  }

  async search(input: FlightSearchRequest, endUserIp: string) {
    if (!privateReference.shape.endUserIp.safeParse(endUserIp).success)
      throw new DomainError(
        'FLIGHT_SEARCH_UNAVAILABLE',
        'The flight search session could not be established.',
        503,
      );
    const token = await this.client.token();
    const expires = Date.now() + 15 * 60 * 1000;
    const outbound = requestSegment(
      input.origin,
      input.destination,
      input.departureDate,
      input.cabinClass,
    );
    const segments = input.returnDate
      ? [
          outbound,
          requestSegment(input.destination, input.origin, input.returnDate, input.cabinClass),
        ]
      : [outbound];
    const wire = await this.client.read('Search', token, {
      AdultCount: input.adults,
      ChildCount: input.children,
      InfantCount: input.infants,
      BookingMode: 5,
      DirectFlight: false,
      JourneyType: input.returnDate ? 2 : 1,
      PreferredCurrency: input.currency,
      Segments: segments,
      EndUserIp: endUserIp,
    });
    const { Response } = parse(airSearch, wire);
    const results = (Response.Results ?? []).flat();
    const complete = results.filter((offer) => offer.Segments.length === segments.length);
    const full = complete.filter((offer) =>
      segments.every((requested, i) => {
        const leg = offer.Segments[i];
        const first = leg?.[0],
          last = leg?.at(-1);
        return (
          first?.Origin.Airport.AirportCode === requested.Origin &&
          last?.Destination.Airport.AirportCode === requested.Destination &&
          first.Origin.DepTime.slice(0, 10) === requested.PreferredDepartureTime.slice(0, 10)
        );
      }),
    );
    if (
      !full.length &&
      (Response.Origin !== input.origin || Response.Destination !== input.destination)
    )
      throw airInvalid();
    // A city-level response can contain another airport. The public search promises the requested airport pair.
    if (results.length && !complete.length && input.returnDate) {
      throw new DomainError(
        'FLIGHT_SPLIT_FARE',
        'The supplier returned separate one-way fares. Search each direction separately.',
        409,
      );
    }
    const candidates = full.filter((offer) =>
      offer.Segments.flat().every((s) => {
        const cabin = airCabin(s.CabinClass);
        return cabin === 'unknown' || cabin === input.cabinClass;
      }),
    );
    const currencies = new Set(candidates.map((offer) => offer.Fare.Currency));
    if (currencies.size && !currencies.has(input.currency)) this.currencyMismatch(currencies);
    const indices = new Set<string>();
    const matching = candidates.filter((offer) => offer.Fare.Currency === input.currency);
    const offers = matching.flatMap((offer) => {
      if (indices.has(offer.ResultIndex)) throw airInvalid();
      indices.add(offer.ResultIndex);
      const reference: PrivateReference = {
        trace: Response.TraceId,
        index: offer.ResultIndex,
        session: airFingerprint(token),
        scope: this.cacheScope,
        endUserIp,
        expires,
      };
      // A single fare with a rounding discrepancy must not hide valid alternatives.
      // Never repair supplier prices or expose an unbalanced offer for selection.
      return this.mapOffer(offer, reference) ?? [];
    });
    if (matching.length && !offers.length) throw airInvalid();
    return offers;
  }

  async review(
    reference: string,
    criteria: FlightSearchRequest,
    selections?: PrivateReference['selections'],
  ): Promise<SupplierFlightReview> {
    const ref = readReference(reference, this.cacheScope);
    const token = await this.activeToken(ref);
    const query = { TraceId: ref.trace, ResultIndex: ref.index, EndUserIp: ref.endUserIp };
    let rules = parse(airRules, await this.client.read('FareRule', token, query)).Response;
    const quote = parse(airQuote, await this.client.read('FareQuote', token, query)).Response;
    if (
      quote.TraceId.toLowerCase() !== ref.trace.toLowerCase() ||
      rules.TraceId.toLowerCase() !== ref.trace.toLowerCase()
    )
      throw airInvalid();
    if (quote.Results.Fare.Currency !== criteria.currency)
      this.currencyMismatch(new Set([quote.Results.Fare.Currency]));
    if (
      quote.Results.Segments.flat().some((s) => {
        const cabin = airCabin(s.CabinClass);
        return cabin !== 'unknown' && cabin !== criteria.cabinClass;
      })
    )
      throw new DomainError(
        'FLIGHT_OFFER_CHANGED',
        'The airline returned a different cabin. Search again to review the fare.',
        409,
      );
    // Reload the associated rules when FareQuote rotates the selection token.
    if (quote.Results.ResultIndex !== ref.index) {
      query.ResultIndex = quote.Results.ResultIndex;
      rules = parse(airRules, await this.client.read('FareRule', token, query)).Response;
      if (rules.TraceId.toLowerCase() !== ref.trace.toLowerCase()) throw airInvalid();
    }
    const ssr = parse(airServices, await this.client.read('SSR', token, query)).Response;
    if (ssr.TraceId.toLowerCase() !== ref.trace.toLowerCase()) throw airInvalid();
    const snapshot = randomUUID();
    const current = {
      ...ref,
      index: query.ResultIndex,
      snapshot,
      selections: selections ?? ref.selections ?? [],
    };
    const review = this.normalizedReview(current, quote.Results, ssr, rules, criteria);
    if (review.bookingSupported) {
      const remaining = ref.expires - Date.now();
      if (remaining <= 0) throw airExpired();
      await this.redis.client.set(
        this.snapshotKey(snapshot),
        JSON.stringify({ quote: quote.Results, services: ssr, rules }),
        'PX',
        remaining,
      );
    }
    return review;
  }

  async reviewHeld(reference: string, criteria: FlightSearchRequest) {
    const ref = readReference(reference, this.cacheScope);
    if (!ref.snapshot) throw airExpired();
    await this.activeToken(ref);
    const { quote, services, rules } = await this.snapshot(ref.snapshot);
    if (
      quote.ResultIndex !== ref.index ||
      quote.IsLCC ||
      services.TraceId.toLowerCase() !== ref.trace.toLowerCase() ||
      rules.TraceId.toLowerCase() !== ref.trace.toLowerCase()
    )
      throw airExpired();
    // The durable worker independently verified the hold's identity, itinerary and fare in GetBookingDetails.
    // A held GDS PNR can consume the search trace; repricing that trace is not a valid ticket preflight.
    return this.normalizedReview(ref, quote, services, rules, criteria);
  }

  private normalizedReview(
    ref: PrivateReference,
    quote: AirQuotedOffer,
    ssr: z.infer<typeof airServices>['Response'],
    rules: z.infer<typeof airRules>['Response'],
    criteria: FlightSearchRequest,
  ) {
    const { options, charge, missingRequired } = mapAirServices(
      ssr,
      quote,
      criteria,
      ref.selections ?? [],
      this.cacheScope,
      this.money,
    );
    const offer = this.offer(quote, ref);
    offer.price.feeAmount += charge;
    assertMinorAmount(offer.price.baseAmount + offer.price.taxAmount + offer.price.feeAmount);
    const rulesText = rules.FareRules.map((rule) => {
      const detail = plainText(rule.FareRuleDetail);
      return detail ? rule.Airline + ' ' + rule.Origin + '–' + rule.Destination + ' ' + detail : '';
    }).filter(Boolean);
    const remarks = [quote.AirlineRemark, quote.TicketAdvisory]
      .flatMap((v) => (v ? [plainText(v)] : []))
      .filter(Boolean);
    return {
      ...offer,
      rules: [...new Set([...rulesText, ...remarks])],
      services: options,
      bookingSupported:
        canBookAirOffer(quote, criteria.cabinClass) && rulesText.length > 0 && !missingRequired,
      passportRequired:
        quote.IsPassportRequiredAtBook === true ||
        quote.IsPassportRequiredAtTicket === true ||
        this.isInternational(quote),
    };
  }

  private async snapshot(id: string) {
    const raw = await this.redis.client.get(this.snapshotKey(id));
    if (!raw) throw airExpired();
    let data: unknown;
    try {
      data = JSON.parse(raw) as unknown;
    } catch {
      throw airInvalid();
    }
    return parse(
      z.object({
        quote: quoteOffer,
        services: airServices.shape.Response,
        rules: airRules.shape.Response,
      }),
      data,
    );
  }

  async dispatch(input: FlightDispatchInput, operation: 'book' | 'ticket') {
    const send = await this.prepareDispatch(input, operation);
    return send();
  }

  async prepareDispatch(input: FlightDispatchInput, operation: 'book' | 'ticket') {
    this.client.assertBookingAvailable();
    const ref = readReference(input.review.reference, this.cacheScope);
    if (!ref.snapshot || !input.review.bookingSupported) throw airExpired();
    const token = await this.activeToken(ref);
    const { quote, services } = await this.snapshot(ref.snapshot);
    const { extras, charge, missingRequired } = mapAirServices(
      services,
      quote,
      input.criteria,
      ref.selections ?? [],
      this.cacheScope,
      this.money,
    );
    const verified = this.offer(quote, ref);
    if (
      missingRequired ||
      !canBookAirOffer(quote, input.criteria.cabinClass) ||
      quote.ResultIndex !== ref.index ||
      !isDeepStrictEqual(verified.segments, input.review.segments) ||
      verified.price.currency !== input.review.price.currency ||
      verified.price.baseAmount !== input.review.price.baseAmount ||
      verified.price.taxAmount !== input.review.price.taxAmount ||
      verified.price.feeAmount + charge !== input.review.price.feeAmount
    )
      throw airExpired();
    const body = airBookingBody(input, operation, quote, token, ref, extras);
    return async () =>
      airBookingReceipt(
        await this.client.mutate(operation === 'book' ? 'Book' : 'Ticket', body),
        operation,
        ref.trace,
        input.hold,
      );
  }

  async getBooking(input: FlightLookupInput) {
    const ref = readReference(input.reference, this.cacheScope);
    // TraceId remains usable for lookup after the search and its token expire.
    const lead = input.travellers[0];
    const wire = await this.client.lookup(
      input.pnr
        ? { PNR: input.pnr, FirstName: lead?.firstName, LastName: lead?.lastName }
        : { TrackingId: ref.trace },
    );
    return airLookupResult(wire, input, ref, this.money);
  }

  assertRefundAvailable() {
    this.client.assertRefundAvailable();
  }

  private async refundTerms(input: TicketRefundInput) {
    this.assertRefundAvailable();
    const ref = readReference(input.reference, this.cacheScope);
    const lead = input.travellers[0];
    const detail = await this.client.lookup({
      PNR: input.pnr,
      FirstName: lead?.firstName,
      LastName: lead?.lastName,
    });
    if (airLookupResult(detail, input, ref, this.money).status !== 'ticketed')
      throw refundUnavailable();
    const request = refundRequest(detail, input, ref.endUserIp);
    const terms = creditQuote(
      input,
      request,
      await this.client.refundQuote(request),
      this.money,
      this.cacheScope,
    );
    return { request, terms };
  }

  async quoteTicketRefund(input: TicketRefundInput) {
    return (await this.refundTerms(input)).terms;
  }

  async submitTicketRefund(input: TicketRefundInput, accepted: SupplierFlightRefundQuote) {
    const { request, terms } = await this.refundTerms(input);
    if (
      terms.reference !== accepted.reference ||
      terms.currency !== accepted.currency ||
      terms.creditAmount !== accepted.creditAmount
    )
      throw refundUnavailable();
    // Exactly one TaskType 2 call. A missing receipt, asynchronous queue or changed amount needs wallet reconciliation.
    const wire = await this.client.refund(request);
    return refundReceipt(wire, input, terms, this.money);
  }

  assertReleaseAvailable() {
    this.client.assertReleaseAvailable();
  }

  async releaseHold(input: FlightLookupInput & { pnr: string; bookingId: string }) {
    const ref = readReference(input.reference, this.cacheScope);
    const lead = input.travellers[0];
    this.assertReleaseAvailable();
    if (!lead) throw airInvalid();
    await this.client.release({
      PNR: input.pnr,
      LastName: lead.lastName,
      Remarks: 'RELEASE PNR',
      IPAddress: ref.endUserIp,
    });
  }

  private async activeToken(ref: PrivateReference) {
    if (ref.expires <= Date.now()) throw airExpired();
    const token = await this.client.token();
    if (airFingerprint(token) !== ref.session) throw airExpired();
    return token;
  }

  private currencyMismatch(currencies: Set<string>): never {
    const [single] = currencies;
    const available = currencySchema.safeParse(single);
    throw new DomainError(
      'SUPPLIER_CURRENCY_MISMATCH',
      'The supplier returned flight fares in a different currency.',
      409,
      currencies.size === 1 && available.success
        ? { availableCurrency: available.data }
        : undefined,
    );
  }

  private snapshotKey(snapshot: string) {
    return 'tbo-air:' + this.cacheScope + ':quote:' + snapshot;
  }

  private offer(wire: AirOffer, ref: PrivateReference) {
    const offer = this.mapOffer(wire, ref);
    if (!offer) throw airInvalid();
    return offer;
  }

  private mapOffer(wire: AirOffer, ref: PrivateReference) {
    const currency = wire.Fare.Currency;
    const baseAmount = this.money.toMinorUnits(wire.Fare.BaseFare, currency);
    const taxAmount = this.money.toMinorUnits(wire.Fare.Tax, currency);
    const total = this.money.toMinorUnits(wire.Fare.PublishedFare, currency);
    const feeAmount = total - baseAmount - taxAmount;
    if (total > 0 && feeAmount === -1) return null;
    if (feeAmount < 0 || total <= 0) throw airInvalid();
    return {
      reference: JSON.stringify(ref),
      reconciliationReference: airFingerprint(this.cacheScope + ref.trace.toLowerCase()),
      segments: wire.Segments.map((leg) => leg.map(publicAirSegment)),
      price: { baseAmount, taxAmount, feeAmount, currency },
      isLcc: wire.IsLCC,
      refundable: wire.IsRefundable,
    };
  }

  private isInternational(quote: AirQuotedOffer) {
    const countries = new Set(
      quote.Segments.flat().flatMap((s) => [
        s.Origin.Airport.CountryCode,
        s.Destination.Airport.CountryCode,
      ]),
    );
    return countries.size > 1 || countries.has(undefined);
  }
}
