import { z } from 'zod';

export const stripeSessionSchema = z.object({
  id: z.string().startsWith('cs_'),
  object: z.literal('checkout.session'),
  mode: z.literal('payment'),
  client_reference_id: z.uuid(),
  metadata: z.object({
    paymentId: z.uuid(),
    bookingId: z.uuid(),
    merchantAccountId: z.string().optional(),
  }),
  amount_total: z.number().int().positive().max(2_147_483_647),
  currency: z.string().regex(/^[a-z]{3}$/),
  payment_status: z.enum(['paid', 'unpaid', 'no_payment_required']),
  status: z.enum(['open', 'complete', 'expired']),
  payment_intent: z
    .union([z.string().startsWith('pi_'), z.object({ id: z.string().startsWith('pi_') })])
    .nullable(),
  url: z.url().nullable(),
  expires_at: z.number().int().positive(),
  livemode: z.boolean(),
});
export type StripeSession = z.infer<typeof stripeSessionSchema>;

export const stripeRefundSchema = z.object({
  id: z.string().startsWith('re_'),
  amount: z.number().int().positive(),
  currency: z.string().regex(/^[a-z]{3}$/),
  payment_intent: z.union([
    z.string().startsWith('pi_'),
    z.object({ id: z.string().startsWith('pi_') }),
  ]),
  metadata: z.object({ refundKey: z.string() }),
  status: z.enum(['pending', 'requires_action', 'succeeded', 'failed', 'canceled']),
});
