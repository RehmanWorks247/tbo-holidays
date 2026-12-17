import { z } from 'zod';

export const emailPreferencesSchema = z.strictObject({
  reminders: z.boolean(),
  deals: z.boolean(),
  checkout: z.boolean(),
});
export type EmailPreferences = z.infer<typeof emailPreferencesSchema>;

export const dealCollections = [
  'city-breaks',
  'beach-stays',
  'all-inclusive',
  'family-holidays',
  'last-minute-stays',
  'budget-stays',
  'five-star-hotels',
  'solo-trips',
] as const;
const copy = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .refine(
      (value) => !/[\r\n]|https?:|www\.|@|\b[\w-]+\.[a-z]{2,}\b/i.test(value),
      'Use plain text without links.',
    );
export const emailDealSchema = z.strictObject({
  id: z.uuid(),
  collection: z.enum(dealCollections),
  subject: copy(100),
  message: copy(600),
  expiresAt: z.iso.datetime(),
});
export type EmailDeal = z.infer<typeof emailDealSchema>;
export const emailDealResultSchema = z.object({ queued: z.int().nonnegative() });
export const unsubscribeSchema = z.strictObject({ token: z.uuid() });
export const unsubscribeResultSchema = z.object({ unsubscribed: z.literal(true) });
