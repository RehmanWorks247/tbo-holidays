import { z } from 'zod';

import { amountSchema, priceBreakdownSchema } from './common';
import {
  cancellationPolicySchema,
  dateOnlySchema,
  hotelRateTermsSchema,
  hotelSchema,
} from './hotels';

export const bookingStatusSchema = z.enum([
  'BOOKING_PENDING',
  'BOOKING_PROCESSING',
  'BOOKING_CONFIRMED',
  'BOOKING_FAILED',
  'BOOKING_CANCELLED',
  'RECONCILIATION_REQUIRED',
]);
export type BookingStatus = z.infer<typeof bookingStatusSchema>;
export const paymentStatusSchema = z.enum([
  'PAYMENT_PENDING',
  'PAYMENT_SUCCEEDED',
  'PAYMENT_FAILED',
  'REFUND_PENDING',
  'REFUNDED',
]);
export type PaymentStatus = z.infer<typeof paymentStatusSchema>;
export const createBookingRequestSchema = z
  .object({ quoteId: z.uuid(), idempotencyKey: z.uuid() })
  .strict();
export type CreateBookingRequest = z.infer<typeof createBookingRequestSchema>;
export const bookingGuestInputSchema = z
  .object({
    roomIndex: z.number().int().min(0).max(3),
    title: z.enum(['Mr', 'Mrs', 'Ms', 'Miss', 'Master']),
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
    type: z.enum(['ADULT', 'CHILD']),
    age: z.number().int().min(0).max(120).optional(),
    leadGuest: z.boolean(),
  })
  .strict()
  .refine((guest) => guest.type !== 'CHILD' || (guest.age !== undefined && guest.age < 18), {
    message: 'Children require an age below 18.',
    path: ['age'],
  })
  .refine((guest) => !guest.leadGuest || guest.type === 'ADULT', {
    message: 'The lead guest must be an adult.',
    path: ['leadGuest'],
  });
export type BookingGuestInput = z.infer<typeof bookingGuestInputSchema>;
// Keep the hotel preference separate from guest names and payment details.
export const hotelSpecialRequestSchema = z.enum(['Quiet room', 'High floor', 'Low floor']);
export type HotelSpecialRequest = z.infer<typeof hotelSpecialRequestSchema>;
export const updateBookingGuestsRequestSchema = z
  .object({
    guests: z.array(bookingGuestInputSchema).min(1).max(24),
    contactEmail: z.email().max(254),
    contactPhone: z.string().trim().min(5).max(30),
    specialRequest: hotelSpecialRequestSchema.optional(),
  })
  .strict()
  .refine((value) => value.guests.filter((guest) => guest.leadGuest).length === 1, {
    message: 'Exactly one adult must be the lead guest.',
    path: ['guests'],
  });
export type UpdateBookingGuestsRequest = z.infer<typeof updateBookingGuestsRequestSchema>;
export const bookingRoomResponseSchema = z.object({
  roomIndex: z.number().int(),
  name: z.string(),
  adults: z.number().int(),
  childrenAges: z.array(z.number().int()),
});
export type BookingRoomResponse = z.infer<typeof bookingRoomResponseSchema>;
export const hotelSupplierEnvironmentSchema = z.enum(['staging', 'production']);

export const bookingResponseSchema = z.object({
  supplierEnvironment: hotelSupplierEnvironmentSchema.optional(),
  supplierSettlementReview: z.literal(true).optional(),
  id: z.uuid(),
  hotel: hotelSchema,
  checkIn: dateOnlySchema,
  checkOut: dateOnlySchema,
  rooms: z.array(bookingRoomResponseSchema),
  guests: z.array(bookingGuestInputSchema),
  price: priceBreakdownSchema,
  averagePerTraveller: amountSchema.optional(),
  bookingStatus: bookingStatusSchema,
  paymentStatus: paymentStatusSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  confirmationReference: z.string().optional(),
  hotelConfirmationNumber: z.string().optional(),
  contactEmail: z.email().optional(),
  contactPhone: z.string().optional(),
  specialRequest: hotelSpecialRequestSchema.optional(),
  quoteExpiresAt: z.iso.datetime().optional(),
  refundable: z.boolean().optional(),
  mealType: z.string().optional(),
  cancellationPolicies: z.array(cancellationPolicySchema).optional(),
  terms: hotelRateTermsSchema.optional(),
  timeline: z.array(z.object({ event: z.string(), at: z.iso.datetime() })).optional(),
  payments: z
    .array(
      z.object({
        id: z.uuid(),
        provider: z.string(),
        status: paymentStatusSchema,
        amount: z.number().int().nonnegative(),
        currency: z.string(),
        createdAt: z.iso.datetime(),
      }),
    )
    .optional(),
  cancellation: z
    .object({
      status: z.enum(['requested', 'processing', 'cancelled', 'review']),
      requestedAt: z.iso.datetime(),
      penaltyExpiresAt: z.iso.datetime().optional(),
      penaltyAmount: z.number().int().nonnegative().optional(),
      refundAmount: z.number().int().nonnegative().optional(),
    })
    .optional(),
  refunds: z
    .array(
      z.object({
        id: z.uuid(),
        amount: z.number().int().nonnegative(),
        currency: z.string(),
        status: z.enum(['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED']),
        createdAt: z.iso.datetime(),
      }),
    )
    .optional(),
  refundedAmount: z.number().int().nonnegative().optional(),
  voucherAvailable: z.boolean().optional(),
});
export type BookingResponse = z.infer<typeof bookingResponseSchema>;
export const checkoutRequestSchema = z
  .object({ bookingId: z.uuid(), idempotencyKey: z.uuid() })
  .strict();
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;
export const checkoutResponseSchema = z.object({
  paymentId: z.uuid(),
  status: z.string(),
  redirectUrl: z.url().optional(),
});
export type CheckoutResponse = z.infer<typeof checkoutResponseSchema>;

export const bookingListQuerySchema = z
  .object({
    view: z.enum(['all', 'upcoming', 'current', 'past', 'cancelled']).default('all'),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(12),
  })
  .strict();
export type BookingListQuery = z.infer<typeof bookingListQuerySchema>;
export const bookingListResponseSchema = z.object({
  items: z.array(bookingResponseSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export type BookingListResponse = z.infer<typeof bookingListResponseSchema>;
export const cancellationRequestSchema = z
  .object({ acceptedPenaltyAmount: z.number().int().nonnegative().optional() })
  .strict();
export type CancellationRequest = z.infer<typeof cancellationRequestSchema>;
