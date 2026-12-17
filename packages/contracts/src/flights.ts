import { z } from 'zod';

import { paymentStatusSchema } from './bookings';
import { amountSchema, currencySchema, priceBreakdownSchema } from './common';

const airport = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/);
const country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/);
const cabin = z.enum(['economy', 'premium_economy', 'business']);

export const flightSearchRequestSchema = z
  .strictObject({
    origin: airport,
    destination: airport,
    departureDate: z.iso.date(),
    returnDate: z.iso.date().optional(),
    adults: z.number().int().min(1).max(9),
    children: z.number().int().min(0).max(8),
    infants: z.number().int().min(0).max(9),
    cabinClass: cabin,
    currency: currencySchema,
  })
  .superRefine((value, ctx) => {
    if (value.origin === value.destination)
      ctx.addIssue({
        code: 'custom',
        path: ['destination'],
        message: 'Choose different airports.',
      });
    if (value.returnDate && value.returnDate < value.departureDate)
      ctx.addIssue({
        code: 'custom',
        path: ['returnDate'],
        message: 'Return must be on or after departure.',
      });
    if (value.adults + value.children + value.infants > 9 || value.infants > value.adults)
      ctx.addIssue({
        code: 'custom',
        path: ['infants'],
        message: 'A booking supports nine travellers and one infant per adult.',
      });
  });
export type FlightSearchRequest = z.infer<typeof flightSearchRequestSchema>;

// Identifies retries of the same search, separate from supplier and quote criteria.
export const flightSearchQuerySchema = z.strictObject({ searchSessionId: z.uuid().optional() });
export type FlightSearchQuery = z.infer<typeof flightSearchQuerySchema>;

// Supplier schedules use local airport times. Preserve an explicit offset when one is supplied.
const flightTime = z.iso.datetime({ local: true, offset: true });
export const flightSegmentSchema = z.object({
  origin: airport,
  destination: airport,
  departure: flightTime,
  arrival: flightTime,
  airline: z.string().trim().min(1).max(100),
  flightNumber: z.string().trim().min(1).max(20),
  cabinClass: cabin.optional(),
  fareClass: z.string().trim().min(1).max(40).optional(),
  checkedBaggage: z.string().trim().min(1).max(500).optional(),
  cabinBaggage: z.string().trim().min(1).max(500).optional(),
});
export type FlightSegment = z.infer<typeof flightSegmentSchema>;
export const flightSegmentsSchema = z
  .array(z.array(flightSegmentSchema).min(1).max(12))
  .min(1)
  .max(2);
const optionId = z.string().regex(/^[a-f0-9]{64}$/);
const passengerIndex = z.number().int().min(0).max(8);
export const flightServiceSelectionSchema = z.strictObject({ optionId, passengerIndex });
export type FlightServiceSelection = z.infer<typeof flightServiceSelectionSchema>;
export const flightServiceOptionSchema = z
  .object({
    id: optionId.optional(),
    selectedPassengers: z.array(passengerIndex).max(9).optional(),
    category: z.enum(['baggage', 'meal', 'seat']),
    description: z.string().min(1).max(500),
    origin: airport.optional(),
    destination: airport.optional(),
    amount: amountSchema.optional(),
    currency: currencySchema.optional(),
  })
  .refine((value) => (value.amount === undefined) === (value.currency === undefined));
export type FlightServiceOption = z.infer<typeof flightServiceOptionSchema>;

export const flightOfferSchema = z.object({
  offerId: z.uuid(),
  segments: flightSegmentsSchema,
  price: priceBreakdownSchema,
  averagePerTraveller: amountSchema.optional(),
  isLcc: z.boolean(),
  refundable: z.boolean(),
});
export type FlightOffer = z.infer<typeof flightOfferSchema>;
const flightEnvironment = z.enum(['staging', 'production']);
export const flightSearchResponseSchema = z.object({
  environment: flightEnvironment.default('staging'),
  offers: z.array(flightOfferSchema),
  expiresAt: z.iso.datetime(),
});
export type FlightSearchResponse = z.infer<typeof flightSearchResponseSchema>;
export const flightReviewRequestSchema = z
  .strictObject({
    offerId: z.uuid(),
    selections: z
      .array(flightServiceSelectionSchema)
      .max(9 * 24 * 3)
      .optional(),
  })
  .refine(
    ({ selections = [] }) =>
      new Set(selections.map((s) => s.optionId + ':' + s.passengerIndex)).size ===
      selections.length,
    { message: 'Select each service only once per traveller.' },
  );
export type FlightReviewRequest = z.infer<typeof flightReviewRequestSchema>;
export const flightQuoteResponseSchema = flightOfferSchema
  .omit({ offerId: true, averagePerTraveller: true })
  .extend({
    environment: flightEnvironment,
    quoteId: z.uuid(),
    expiresAt: z.iso.datetime(),
    criteria: flightSearchRequestSchema,
    fareRules: z.array(z.string().min(1).max(120000)),
    services: z.array(flightServiceOptionSchema),
    passportRequired: z.boolean(),
    bookingAvailable: z.boolean(),
  });
export type FlightQuoteResponse = z.infer<typeof flightQuoteResponseSchema>;

export const flightTravellerSchema = z
  .strictObject({
    type: z.enum(['adult', 'child', 'infant']),
    title: z.enum(['Mr', 'Mrs', 'Ms', 'Master', 'Miss']),
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().min(1).max(60),
    gender: z.enum(['male', 'female']),
    dateOfBirth: z.iso.date(),
    nationality: country,
    passportNumber: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9]{3,20}$/)
      .optional(),
    passportExpiry: z.iso.date().optional(),
  })
  .refine((p) => Boolean(p.passportNumber) === Boolean(p.passportExpiry), {
    message: 'Provide both passport number and expiry.',
  });
export type FlightTraveller = z.infer<typeof flightTravellerSchema>;
export const flightContactSchema = z.strictObject({
  email: z.email().max(254),
  dialCode: z.string().regex(/^\+[1-9]\d{0,2}$/),
  phone: z.string().regex(/^\d{5,15}$/),
  address: z.string().trim().min(1).max(250),
  city: z.string().trim().min(1).max(100),
  countryCode: country,
  countryName: z.string().trim().min(1).max(80),
});
export type FlightContact = z.infer<typeof flightContactSchema>;
export const createFlightBookingSchema = z.strictObject({
  quoteId: z.uuid(),
  idempotencyKey: z.uuid(),
  acceptedTerms: z.literal(true),
  travellers: z.array(flightTravellerSchema).min(1).max(9),
  contact: flightContactSchema,
});
export type CreateFlightBooking = z.infer<typeof createFlightBookingSchema>;
export const flightBookingStatusSchema = z.enum([
  'AWAITING_PAYMENT',
  'AWAITING_FULFILLMENT',
  'BOOKING',
  'HELD',
  'TICKETING',
  'TICKETED',
  'REVIEW_REQUIRED',
  'FAILED',
  'CANCELLED',
]);
export const flightCancellationStatusSchema = z.enum([
  'requested',
  'quoted',
  'accepted',
  'processing',
  'cancelled',
]);
export const flightCancellationViewSchema = z.object({
  status: flightCancellationStatusSchema,
  quoteId: z.uuid().optional(),
  penaltyAmount: amountSchema.optional(),
  expiresAt: z.iso.datetime().optional(),
  refundAmount: amountSchema.optional(),
});
export const flightCancellationRequestSchema = z.union([
  z.strictObject({}),
  z.strictObject({ quoteId: z.uuid(), acceptedPenaltyAmount: amountSchema }),
]);
export type FlightCancellationRequest = z.infer<typeof flightCancellationRequestSchema>;
export const confirmFlightCancellationSchema = z.strictObject({
  supplierCreditAmount: amountSchema.optional(),
  quoteId: z.uuid(),
  pnr: z.string().trim().min(1).max(32),
  currency: currencySchema,
  penaltyAmount: amountSchema,
  supplierReference: z.string().trim().min(1).max(100),
});
export type ConfirmFlightCancellation = z.infer<typeof confirmFlightCancellationSchema>;
export const flightBookingResponseSchema = z.object({
  id: z.uuid(),
  paymentStatus: paymentStatusSchema,
  status: flightBookingStatusSchema,
  quote: flightQuoteResponseSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  pnr: z.string().optional(),
  cancellationAvailable: z.boolean(),
  ticketAvailable: z.boolean(),
  receiptAvailable: z.boolean(),
  cancellation: flightCancellationViewSchema.optional(),
  refundedAmount: amountSchema,
  refunds: z.array(
    z.object({
      amount: amountSchema,
      currency: currencySchema,
      status: z.enum(['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED']),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type FlightBookingResponse = z.infer<typeof flightBookingResponseSchema>;
export const flightBookingPageSize = 12;
export const flightBookingListSchema = z.object({
  items: z.array(flightBookingResponseSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
});
export const flightBookingListQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
});
