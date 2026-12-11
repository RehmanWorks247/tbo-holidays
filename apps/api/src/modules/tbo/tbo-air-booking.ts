import { isDeepStrictEqual } from 'node:util';

import type { FlightSearchRequest } from '@hotel/contracts';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { FlightDispatchInput, FlightLookupInput } from '../flights/flight-supplier';
import type { CurrencyService } from '../pricing/currency.service';
import { tboDecimalSchema } from './dto/tbo.schemas';
import {
  type AirQuotedOffer,
  airSegment,
  type PrivateReference,
  wireBaggage,
  wireCabin,
  wireFareClass,
} from './dto/tbo-air.schemas';
import { airCabin, airTerms,publicAirSegment } from './mappers/tbo-air-segment';
import { corroboratesServices, type mapAirServices } from './tbo-air-services';

const unsupported = () =>
  new DomainError('FLIGHT_BOOKING_UNSUPPORTED', 'This fare requires assistance to reserve.', 409);

const domestic = (offer: AirQuotedOffer) => {
  const countries = new Set(
    offer.Segments.flat().flatMap((s) => [
      s.Origin.Airport.CountryCode,
      s.Destination.Airport.CountryCode,
    ]),
  );
  return countries.size === 1 && !countries.has(undefined);
};

export function canBookAirOffer(offer: AirQuotedOffer, cabin: FlightSearchRequest['cabinClass']) {
  return (
    offer.Segments.flat().every((s) => airCabin(s.CabinClass) === cabin) &&
    (offer.IsLCC || offer.IsHoldAllowed !== false) &&
    offer.ResultFareType === 'RegularFare' &&
    Boolean(offer.Source && offer.ValidatingAirline) &&
    offer.IsPanRequiredAtBook === false &&
    offer.IsPanRequiredAtTicket === false &&
    offer.IsPassportRequiredAtBook !== undefined &&
    offer.IsPassportRequiredAtTicket !== undefined &&
    offer.IsPassportFullDetailRequiredAtBook === false &&
    !offer.IsPassportFullDetailRequiredAtTicket &&
    offer.IsGSTMandatory === false &&
    !offer.IsHoldMandatoryWithSSR &&
    !offer.IsDocumentDetailsRequired &&
    !offer.IsSeatRequired &&
    offer.Segments.flat().every(
      (s) => s.Origin.Airport.CountryCode && s.Destination.Airport.CountryCode,
    )
  );
}

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
export function airBookingBody(
  input: FlightDispatchInput,
  operation: 'book' | 'ticket',
  offer: AirQuotedOffer,
  token: string,
  ref: PrivateReference,
  extras: ReturnType<typeof mapAirServices>['extras'],
) {
  if (
    !canBookAirOffer(offer, input.criteria.cabinClass) ||
    (operation === 'book' && (offer.IsLCC || input.hold)) ||
    (operation === 'ticket' && offer.IsLCC === Boolean(input.hold))
  )
    throw unsupported();
  const { criteria, contact, travellers } = input;
  const first = offer.Segments[0]?.[0];
  if (!first || travellers.length !== criteria.adults + criteria.children + criteria.infants)
    throw unsupported();
  const pax = travellers.map((p, index) => {
    if (input.review.passportRequired && (!p.passportNumber || !p.passportExpiry))
      throw unsupported();
    return {
      Title: p.title === 'Master' ? 'Mstr' : p.title,
      FirstName: p.firstName,
      LastName: p.lastName,
      Type: { adult: 1, child: 2, infant: 3 }[p.type],
      IsLeadPax: index === 0,
      Gender: p.gender === 'male' ? 1 : 2,
      DateOfBirth: p.dateOfBirth + 'T00:00:00',
      Nationality: { CountryCode: p.nationality, CountryName: countryNames.of(p.nationality) },
      Country: { CountryCode: contact.countryCode, CountryName: contact.countryName },
      City: { CityName: contact.city },
      Email: contact.email,
      Mobile1: contact.phone,
      Mobile1CountryCode: contact.dialCode.slice(1),
      AddressLine1: contact.address,
      ...(p.passportNumber && p.passportExpiry
        ? { PassportNo: p.passportNumber, PassportExpiry: p.passportExpiry + 'T00:00:00' }
        : {}),
      // The method-specific guide and downloadable multi-passenger cases echo the complete fare for each passenger.
      Fare_BE: offer.Fare,
      ...extras[index],
      PaxSeat: [],
      SavePaxDetails: false,
    };
  });
  const pnr = input.hold?.pnr ?? '';
  return {
    ResultId: ref.index,
    PointOfSale: first.Origin.Airport.CountryCode,
    RequestOrigin: countryNames.of(first.Origin.Airport.CountryCode ?? ''),
    UserData: [travellers[0]?.firstName, travellers[0]?.lastName].join(' '),
    EndUserBrowserAgent: 'Best Holidays booking server',
    TokenId: token,
    TrackingId: ref.trace,
    IPAddress: ref.endUserIp,
    PNR: pnr,
    BookingId: input.hold?.bookingId ?? '',
    IsPriceChangeAccepted: false,
    ConfirmPriceChangeTicket: false,
    IsTimeChanged: false,
    Itinerary: {
      Segments_BE: offer.Segments.flat(),
      Passenger: pax,
      FareRules: offer.FareRules ?? [],
      BookingMode: 5,
      SearchType: criteria.returnDate ? 2 : 1,
      Origin: criteria.origin,
      Destination: criteria.destination,
      TravelDate: first.Origin.DepTime,
      LastTicketDate: offer.LastTicketDate,
      FlightBookingSource: offer.Source,
      ValidatingAirlineCode: offer.ValidatingAirline,
      FareType: offer.ResultFareType,
      IsLcc: offer.IsLCC,
      IsDomestic: domestic(offer),
      IsHoldEligibleForLcc: false,
      NonRefundable: !offer.IsRefundable,
      TrackingId: ref.trace,
      TokenId: token,
      AgentRefNo: input.clientReference,
      PNR: pnr,
      PaymentMode: 0,
    },
  };
}

const pnr = z.string().regex(/^[A-Z0-9]{4,12}$/);
const bookingId = z
  .union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,15}$/)])
  .transform(String);
const change = z
  .object({
    IsPriceChanged: z.boolean().optional(),
    IsTimeChanged: z.boolean().optional(),
    IsArrivalTimeChanged: z.boolean().optional(),
    IsDepartureTimeChanged: z.boolean().optional(),
  })
  .passthrough()
  .nullish();
const ack = z.object({
  IsSuccess: z.literal(true),
  Status: z.literal(1),
  TrackingId: z.uuid(),
  PNR: pnr,
  BookingId: bookingId.optional(),
  Itinerary: z.object({ BookingId: bookingId }).nullish(),
  Errors: z.array(z.unknown()).max(0),
  ChangeInItinerary: change,
  SSRDenied: z.boolean().optional(),
  IsBaggageChangeAtTicket: z.boolean().optional(),
});
function singleton(value: unknown): unknown {
  return Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;
}
const pending = { status: 'pending' } as const;
const changed = (flags: z.infer<typeof change>) =>
  flags && Object.values(flags).some((v) => v !== false && v !== null);
export function airBookingReceipt(
  wire: unknown,
  operation: 'book' | 'ticket',
  trace: string,
  hold?: { pnr: string; bookingId: string },
) {
  const result = ack.safeParse(singleton(wire));
  if (!result.success) return pending;
  const v = result.data;
  const id = v.BookingId ?? v.Itinerary?.BookingId;
  if (
    v.TrackingId.toLowerCase() !== trace.toLowerCase() ||
    v.SSRDenied ||
    v.IsBaggageChangeAtTicket ||
    changed(v.ChangeInItinerary) ||
    !id ||
    (v.BookingId && v.Itinerary?.BookingId && v.BookingId !== v.Itinerary.BookingId) ||
    (hold && (v.PNR !== hold.pnr || id !== hold.bookingId))
  )
    return pending;
  return {
    status: operation === 'book' ? ('held' as const) : ('pending' as const),
    pnr: v.PNR,
    bookingId: id,
  };
}

const time = z.iso.datetime({ local: true, offset: true });
const plainSegment = z.object({
  CabinClass: wireCabin,
  IncludedBaggage: wireBaggage,
  CabinBaggage: wireBaggage,
  BookingClass: wireFareClass,
  Origin: z.object({ AirportCode: z.string() }),
  Destination: z.object({ AirportCode: z.string() }),
  DepartureTime: time,
  ArrivalTime: time,
  Airline: z.string(),
  FlightNumber: z.string(),
});
const lookupFare = z.object({ Currency: z.string(), PublishedFare: tboDecimalSchema });
const lookup = z.object({
  IsSuccess: z.literal(true),
  Status: z.union([z.literal(1), z.literal(6), z.literal(7), z.literal(10)]),
  TrackingId: z.uuid(),
  Errors: z.array(z.unknown()).max(0),
  ChangeInItinerary: change,
  Itinerary: z.object({
    AgentRefNo: z.string().nullish(),
    BookingId: bookingId,
    PNR: pnr,
    Ticketed: z.boolean(),
    Fare: lookupFare.nullish(),
    Segments: z.array(plainSegment).nullish(),
    Segments_BE: z.array(airSegment).nullish(),
    Passenger: z
      .array(
        z.object({
          Meal: z.unknown().optional(),
          PaxBaggage: z.unknown().optional(),
          PaxMeal: z.unknown().optional(),
          FirstName: z.string(),
          LastName: z.string(),
          Fare_BE: lookupFare.nullish(),
          Fare: lookupFare.nullish(),
          Ticket: z.object({ TicketNumber: z.string().min(1), Status: z.string() }).nullish(),
        }),
      )
      .min(1),
  }),
});

/** Supplier distributes fractional minor units over passengers. Sum exactly before rounding the itinerary. */
function sumPublishedFare(
  fares: z.infer<typeof lookupFare>[],
  money: CurrencyService,
  currency: string,
) {
  const parts = fares.map((f) => String(f.PublishedFare).split('.'));
  const precision = Math.max(0, ...parts.map(([, fraction]) => fraction?.length ?? 0));
  const scaled = parts.reduce(
    (sum, [whole, fraction]) =>
      sum + BigInt((whole ?? '0') + (fraction ?? '').padEnd(precision, '0')),
    0n,
  );
  const digits = scaled.toString().padStart(precision + 1, '0');
  const major = precision ? digits.slice(0, -precision) + '.' + digits.slice(-precision) : digits;
  return money.toMinorUnits(major, currency);
}

export function airLookupResult(
  wire: unknown,
  input: FlightLookupInput,
  ref: PrivateReference,
  money: CurrencyService,
) {
  const result = lookup.safeParse(singleton(wire));
  if (!result.success || changed(result.data.ChangeInItinerary)) return pending;
  const { Itinerary: it, TrackingId } = result.data;
  if (
    (input.pnr && it.PNR !== input.pnr) ||
    (input.bookingId && it.BookingId !== input.bookingId) ||
    (it.AgentRefNo && it.AgentRefNo !== input.clientReference) ||
    (!input.pnr &&
      !input.bookingId &&
      it.AgentRefNo !== input.clientReference &&
      TrackingId.toLowerCase() !== ref.trace.toLowerCase())
  )
    return pending;

  const actual = it.Segments_BE?.length
    ? it.Segments_BE.map(publicAirSegment)
    : it.Segments?.map((s) => ({
        origin: s.Origin.AirportCode,
        destination: s.Destination.AirportCode,
        departure: s.DepartureTime,
        arrival: s.ArrivalTime,
        airline: s.Airline,
        flightNumber: s.FlightNumber,
        ...airTerms(s.CabinClass, s.BookingClass, s.IncludedBaggage, s.CabinBaggage),
      }));
  if (
    !isDeepStrictEqual(actual, input.segments.flat()) ||
    it.Passenger.length !== input.travellerCount ||
    input.travellers.length !== input.travellerCount
  )
    return pending;
  const name = (first: string, last: string) =>
    JSON.stringify([first.trim().toUpperCase(), last.trim().toUpperCase()]);
  if (
    !isDeepStrictEqual(
      it.Passenger.map((p) => name(p.FirstName, p.LastName)).sort(),
      input.travellers.map((p) => name(p.firstName, p.lastName)).sort(),
    )
  )
    return pending;
  const tickets = it.Passenger.map((p) => p.Ticket);
  if (result.data.Status === 10) {
    if (!input.pnr || !input.bookingId || it.Ticketed || tickets.some(Boolean)) return pending;
    return { status: 'released' as const, pnr: it.PNR, bookingId: it.BookingId };
  }
  const names = input.travellers.map((p) => name(p.firstName, p.lastName));
  if (
    ref.selections?.length &&
    (new Set(names).size !== names.length ||
      it.Passenger.some(
        (p) =>
          !corroboratesServices(
            p,
            input.segments,
            ref,
            names.indexOf(name(p.FirstName, p.LastName)),
          ),
      ))
  )
    return pending;
  const { expectedPrice } = input;
  const expectedTotal =
    expectedPrice.baseAmount + expectedPrice.taxAmount + expectedPrice.feeAmount;
  const fares = it.Fare ? [it.Fare] : it.Passenger.map((p) => p.Fare_BE ?? p.Fare);
  const comparable = fares.filter((f): f is z.infer<typeof lookupFare> =>
    Boolean(f && f.Currency === expectedPrice.currency),
  );
  if (comparable.length !== fares.length) return pending;
  const total = sumPublishedFare(comparable, money, expectedPrice.currency);
  if (total !== expectedTotal) return pending;
  if (!it.Ticketed) {
    if (tickets.some(Boolean) || result.data.Status !== 1) return pending;
    return { status: 'held' as const, pnr: it.PNR, bookingId: it.BookingId };
  }
  const issued: { passengerIndex: number; number: string }[] = [];
  if (new Set(names).size !== names.length) return pending;
  for (const p of it.Passenger) {
    const ticket = p.Ticket;
    if (
      ticket?.Status !== 'OK' ||
      !/^(?:[0-9]{3}-)?[0-9]{8,16}$/.test(ticket.TicketNumber) ||
      ticket.TicketNumber === it.PNR ||
      issued.some((previous) => previous.number === ticket.TicketNumber)
    )
      return pending;
    issued.push({
      passengerIndex: names.indexOf(name(p.FirstName, p.LastName)),
      number: ticket.TicketNumber,
    });
  }
  return {
    status: 'ticketed' as const,
    pnr: it.PNR,
    bookingId: it.BookingId,
    tickets: issued.sort((a, b) => a.passengerIndex - b.passengerIndex),
  };
}
