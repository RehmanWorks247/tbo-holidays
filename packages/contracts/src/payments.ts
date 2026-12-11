import { z } from 'zod';

import { paymentStatusSchema } from './bookings';
import { amountSchema, currencySchema } from './common';

export const paymentMethodSchema = z.object({
  id: z.enum(['card', 'klarna', 'paypal']),
  label: z.string(),
  installments: z.boolean(),
});
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;

// These are configured candidates. The hosted provider makes the final
// eligibility decision using the customer's country, amount and account.
export const paymentMethodsResponseSchema = z.object({
  provider: z.enum(['disabled', 'stripe', 'paypal']),
  checkoutAvailable: z.boolean(),
  methods: z.array(paymentMethodSchema),
  eligibility: z.literal('confirmed_at_checkout'),
  reason: z.string().optional(),
});
export type PaymentMethodsResponse = z.infer<typeof paymentMethodsResponseSchema>;

export const packagePaymentStatusSchema = z.object({
  paymentStatus: paymentStatusSchema,
  checkoutStarted: z.boolean(),
  paymentReviewRequired: z.boolean(),
  paidAmount: amountSchema,
  refundedAmount: amountSchema,
  currency: currencySchema,
  refundReviewRequired: z.boolean(),
});
export type PackagePaymentStatus = z.infer<typeof packagePaymentStatusSchema>;

export const packageRefundApprovalSchema = z
  .object({
    confirmationReference: z.string().trim().min(1).max(120),
    supplierSettlementReference: z.string().trim().min(1).max(120),
    currency: currencySchema,
    amount: amountSchema.positive(),
    verifiedSupplierSettlement: z.literal(true),
  })
  .strict();
export type PackageRefundApproval = z.infer<typeof packageRefundApprovalSchema>;
