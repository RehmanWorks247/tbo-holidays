import { z } from 'zod';

import { amountSchema, currencyMinorDigits, currencySchema } from './common';
import { flightCancellationStatusSchema } from './flights';

export const adminSettlementPageSchema = z.coerce.number().int().min(1).max(1_000_000).default(1);
export const supplierSettlementReportSchema = z.object({
  reportedCurrency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .refine((code) => currencyMinorDigits(code) !== undefined),
  reportedAmount: amountSchema,
});

export const flightSupplierRefundReceiptSchema = z.object({
  status: z.enum(['pending', 'credited', 'mismatch']),
  creditNote: z.string().min(1).max(150).optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  creditAmount: amountSchema.optional(),
});
export const flightSupplierRefundQuoteSchema = z.object({
  id: z.uuid(),
  currency: currencySchema,
  creditAmount: amountSchema,
});
export const adminOperationsResponseSchema = z.object({
  counts: z.object({
    pendingOutbox: z.number().int().nonnegative(),
    exhaustedOutbox: z.number().int().nonnegative(),
    reconciliation: z.number().int().nonnegative(),
    refunds: z.number().int().nonnegative(),
  }),
  outbox: z.array(
    z.object({
      id: z.uuid(),
      kind: z.string(),
      attempts: z.number().int().nonnegative(),
      lastError: z.string().nullable(),
      availableAt: z.iso.datetime(),
      createdAt: z.iso.datetime(),
    }),
  ),
  cancellations: z.array(
    z.object({
      bookingId: z.uuid(),
      hotelName: z.string(),
      currency: z.string(),
      totalAmount: z.number().int().nonnegative(),
      status: z.string(),
    }),
  ),
  flightCancellations: z
    .array(
      z.object({
        id: z.uuid(),
        status: flightCancellationStatusSchema,
        totalAmount: amountSchema,
        currency: currencySchema,
        quoteId: z.uuid().optional(),
        penaltyAmount: amountSchema.optional(),
        pnr: z.string().optional(),
        held: z.boolean(),
        supplierReceipt: flightSupplierRefundReceiptSchema.optional(),
        supplierRefundAvailable: z.boolean(),
        supplierRefundQuote: flightSupplierRefundQuoteSchema.optional(),
        automatedRefund: z.boolean(),
        settlementOnly: z.boolean(),
        canClaim: z.boolean(),
        canConfirm: z.boolean(),
      }),
    )
    .default([]),
  flightReviews: z
    .array(
      z.object({
        id: z.uuid(),
        status: z.enum(['BOOKING', 'HELD', 'TICKETING', 'REVIEW_REQUIRED']),
        paymentStatus: z.string(),
        currency: currencySchema,
        totalAmount: amountSchema,
        failureCode: z.string().nullable(),
        updatedAt: z.iso.datetime(),
      }),
    )
    .default([]),
  emailMode: z.enum(['disabled', 'simulated', 'live']).optional(),
  emailDeliveryIssues: z
    .object({
      page: z.number().int().positive(),
      hasMore: z.boolean(),
      items: z.array(
        z.object({
          id: z.uuid(),
          bookingId: z.uuid(),
          product: z.enum(['flight', 'hotel', 'package', 'account']),
          kind: z.string(),
          status: z.enum(['unknown', 'delayed', 'failed', 'bounced', 'suppressed', 'complained']),
          updatedAt: z.iso.datetime(),
        }),
      ),
    })
    .optional(),
  settlementReviews: z.object({
    page: z.number().int().positive(),
    hasMore: z.boolean(),
    items: z.array(
      z.object({
        bookingId: z.uuid(),
        hotelName: z.string(),
        confirmationReference: z.string().nullable(),
        quotedCurrency: currencySchema,
        quotedAmount: amountSchema,
        report: supplierSettlementReportSchema.nullable(),
      }),
    ),
  }),
});
export type AdminOperationsResponse = z.infer<typeof adminOperationsResponseSchema>;
export const adminRetryResponseSchema = z.object({ scheduled: z.literal(true) });
export const cancellationQuoteRequestSchema = z
  .object({
    penaltyAmount: z.number().int().nonnegative().max(2_000_000_000),
    currency: z.string().regex(/^[A-Z]{3}$/),
    expiresAt: z.iso.datetime(),
    supplierReference: z.string().trim().min(1).max(100),
  })
  .strict();
export type CancellationQuoteRequest = z.infer<typeof cancellationQuoteRequestSchema>;
export const cancellationQuoteResponseSchema = z.object({ quoted: z.literal(true) });

export const flightCancellationQuoteRequestSchema = cancellationQuoteRequestSchema.extend({
  supplierRefundQuoteId: z.uuid().optional(),
});
export type FlightCancellationQuoteRequest = z.infer<typeof flightCancellationQuoteRequestSchema>;
