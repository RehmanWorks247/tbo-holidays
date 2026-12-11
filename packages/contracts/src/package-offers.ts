import { z } from 'zod';

import { hotelSupplierEnvironmentSchema } from './bookings';
import { amountSchema, currencySchema } from './common';
import { enquiryPageSchema, enquirySchema } from './holiday-plans';

const terms = z.string().trim().min(1).max(2000);
const reference = z.string().trim().min(1).max(120);
const content = {
  includesFlights: z.boolean(),
  inclusions: terms,
  exclusions: terms,
  cancellationTerms: terms,
  expiresAt: z.iso.datetime(),
  currency: currencySchema,
};
export const packageOfferQuoteSchema = z
  .object({
    ...content,
    supplierReference: reference,
    netAmount: amountSchema.positive(),
    markupAmount: amountSchema,
    expectedVersion: z.number().int().nonnegative().max(2147483646),
    verified: z.literal(true),
  })
  .strict();
export type PackageOfferQuote = z.infer<typeof packageOfferQuoteSchema>;

export const packageOfferRequestSchema = z
  .object({
    version: z.number().int().positive(),
    acceptTerms: z.literal(true),
    contactEmail: z.email().max(254),
  })
  .strict();
export type PackageOfferRequest = z.infer<typeof packageOfferRequestSchema>;

export const packageOfferOutcomeSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('confirmed'),
      confirmationReference: reference,
      customerReference: reference.optional(),
      verified: z.literal(true),
    })
    .strict(),
  z.object({ status: z.literal('unavailable'), reason: terms }).strict(),
]);
export type PackageOfferOutcome = z.infer<typeof packageOfferOutcomeSchema>;

export const packageOfferSchema = z.object({
  ...content,
  supplierEnvironment: hotelSupplierEnvironmentSchema,
  id: z.uuid(),
  enquiryId: z.uuid(),
  version: z.number().int().positive(),
  status: z.enum(['offered', 'requested', 'confirmed', 'unavailable', 'superseded']),
  totalAmount: amountSchema.positive(),
  createdAt: z.iso.datetime(),
  requestedAt: z.iso.datetime().optional(),
  completedAt: z.iso.datetime().optional(),
  unavailableReason: z.string().optional(),
  customerReference: reference.optional(),
});
export type PackageOffer = z.infer<typeof packageOfferSchema>;
export const adminPackageOfferSchema = packageOfferSchema.extend({
  netAmount: amountSchema,
  markupAmount: amountSchema,
  supplierReference: reference,
  confirmationReference: reference.optional(),
});
export type AdminPackageOffer = z.infer<typeof adminPackageOfferSchema>;
export const packageOfferEntrySchema = z.object({
  enquiry: enquirySchema,
  offer: packageOfferSchema.nullable(),
});
export const adminPackageOfferEntrySchema = z.object({
  enquiry: enquirySchema,
  offer: adminPackageOfferSchema.nullable(),
});
export const packageOfferListSchema = z.object({
  items: z.array(packageOfferEntrySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
});
export const adminPackageOfferListSchema = packageOfferListSchema.extend({
  items: z.array(adminPackageOfferEntrySchema),
});
export const adminPackageOfferQuerySchema = enquiryPageSchema.extend({
  view: z.enum(['all', 'requested']).default('all'),
});

export const adminPackageContactSchema = z.object({ contactEmail: z.email().max(254) });

export const packageDocumentUploadSchema = z.strictObject({
  kind: z.enum(['itinerary', 'hotel-voucher', 'flight-ticket', 'transfer-voucher']),
  title: z.string().trim().min(1).max(100),
  verified: z.literal('true'),
});
export const packageDocumentSchema = packageDocumentUploadSchema.omit({ verified: true }).extend({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
});
export type PackageDocumentMetadata = z.infer<typeof packageDocumentSchema>;
export const packageDocumentListSchema = z.array(packageDocumentSchema);
export const packageDocumentMaxBytes = 5 * 1024 * 1024;
