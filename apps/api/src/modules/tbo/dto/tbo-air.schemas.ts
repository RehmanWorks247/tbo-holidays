import { z } from 'zod';

import { tboDecimalSchema as decimal } from './tbo.schemas';

const airport = z.string().regex(/^[A-Z]{3}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const token = z.string().min(1).max(65536);
export const traceId = z.uuid();
const time = z.iso.datetime({ local: true, offset: true });
const airlineCode = z.string().regex(/^[A-Z0-9]{2,3}$/);
const location = z
  .object({
    AirportCode: airport,
    CityCode: airport.optional(),
    CountryCode: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
  })
  .passthrough();
export const wireCabin = z.union([z.number().int().nonnegative(), z.string().max(32)]).nullish();
export const wireBaggage = z.string().max(500).nullish();
export const wireFareClass = z.string().max(40).nullish();
export const airSegment = z
  .object({
    CabinClass: wireCabin,
    Baggage: wireBaggage,
    CabinBaggage: wireBaggage,
    Airline: z
      .object({
        AirlineCode: airlineCode,
        FlightNumber: z.string().trim().min(1).max(20),
        FareClass: wireFareClass,
      })
      .passthrough(),
    Origin: z.object({ Airport: location, DepTime: time }).passthrough(),
    Destination: z.object({ Airport: location, ArrTime: time }).passthrough(),
  })
  .passthrough();
const fare = z
  .object({ Currency: currency, BaseFare: decimal, Tax: decimal, PublishedFare: decimal })
  .passthrough();
export const airOffer = z.object({
  ResultIndex: token,
  IsLCC: z.boolean(),
  IsRefundable: z.boolean(),
  Fare: fare,
  Segments: z.array(z.array(airSegment).min(1).max(12)).min(1).max(2),
});
export type AirOffer = z.infer<typeof airOffer>;
export const airSearch = z.object({
  Response: z.object({
    TraceId: traceId,
    Results: z.array(z.array(airOffer)).nullable(),
    Origin: airport,
    Destination: airport,
  }),
});
const rule = z.object({
  Origin: airport,
  Destination: airport,
  Airline: airlineCode,
  FareRuleDetail: z.string().max(119000),
  FareBasisCode: z.string().max(100).nullish(),
});
export const airRules = z.object({
  Response: z.object({ TraceId: traceId, FareRules: z.array(rule) }),
});
export const quoteOffer = airOffer.extend({
  Source: z.number().int().optional(),
  ValidatingAirline: airlineCode.nullish(),
  ResultFareType: z.string().max(100).nullish(),
  LastTicketDate: z.string().max(80).nullish(),
  FareRules: z.array(z.record(z.string(), z.unknown())).nullish(),
  IsPanRequiredAtBook: z.boolean().optional(),
  IsPanRequiredAtTicket: z.boolean().optional(),
  IsPassportRequiredAtBook: z.boolean().optional(),
  IsPassportRequiredAtTicket: z.boolean().optional(),
  IsPassportFullDetailRequiredAtBook: z.boolean().optional(),
  IsPassportFullDetailRequiredAtTicket: z.boolean().optional(),
  IsGSTMandatory: z.boolean().optional(),
  IsHoldMandatoryWithSSR: z.boolean().optional(),
  IsHoldAllowed: z.boolean().optional(),
  IsBaggageRequired: z.boolean().optional(),
  IsMealRequired: z.boolean().optional(),
  IsSeatRequired: z.boolean().optional(),
  IsDocumentDetailsRequired: z.boolean().optional(),
  AirlineRemark: z.string().max(10000).nullish(),
  TicketAdvisory: z.string().max(10000).nullish(),
});
export type AirQuotedOffer = z.infer<typeof quoteOffer>;
export const airQuote = z.object({
  Response: z.object({
    TraceId: traceId,
    Results: quoteOffer,
    IsPriceChanged: z.boolean(),
    FlightDetailChangeInfo: z.unknown(),
  }),
});
const ancillary = z.object({
  Code: z.string().max(130),
  Currency: currency,
  Price: decimal,
  Origin: airport,
  Destination: airport,
});
const dynamic = ancillary.extend({
  AirlineCode: airlineCode,
  FlightNumber: z.string().trim().min(1).max(20),
  WayType: z.number().int(),
  Description: z.union([z.number().int(), z.string().regex(/^\d$/)]),
});
const baggage = dynamic.extend({
  Weight: z.number().nonnegative().max(1000),
  Text: z.string().max(500).nullish(),
});
const meal = dynamic.extend({
  AirlineDescription: z.string().max(500).nullish(),
  Quantity: z.number().int().nonnegative(),
});
const seat = ancillary.extend({
  AvailablityType: z.number().int(),
  RowNo: z.string().max(6),
  SeatNo: z.string().max(6).nullable(),
});
const preference = z.object({ Description: z.string().max(500), Code: z.string().max(100) });
export const airServices = z.object({
  Response: z.object({
    TraceId: traceId,
    Meal: z.array(preference).nullish(),
    SeatPreference: z.array(preference).nullish(),
    Baggage: z.array(z.array(baggage)).nullish(),
    MealDynamic: z.array(z.array(meal)).nullish(),
    SeatDynamic: z
      .array(
        z.object({
          SegmentSeat: z.array(z.object({ RowSeats: z.array(z.object({ Seats: z.array(seat) })) })),
        }),
      )
      .nullish(),
  }),
});
export const privateReference = z.object({
  trace: traceId,
  index: token,
  session: z.hash('sha256'),
  scope: z.hash('sha256'),
  endUserIp: z.union([z.ipv4(), z.ipv6()]),
  expires: z.number().int().positive(),
  snapshot: z.uuid().optional(),
  selections: z
    .array(
      z.object({
        passengerIndex: z.number().int().nonnegative().max(8),
        optionId: z.hash('sha256'),
      }),
    )
    .max(216)
    .optional(),
});
export type PrivateReference = z.infer<typeof privateReference>;
