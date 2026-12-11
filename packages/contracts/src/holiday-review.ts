import { z } from 'zod';

import { amountSchema, currencySchema } from './common';
import { flightQuoteResponseSchema, flightReviewRequestSchema } from './flights';
import { quoteResponseSchema } from './hotels';

export const holidayReviewRequestSchema = flightReviewRequestSchema.safeExtend({
  rateId: z.uuid(),
});
export type HolidayReviewRequest = z.infer<typeof holidayReviewRequestSchema>;

export const holidayReviewSchema = z.object({
  hotel: quoteResponseSchema,
  flight: flightQuoteResponseSchema,
  totalAmount: amountSchema,
  currency: currencySchema,
  expiresAt: z.iso.datetime(),
});
export type HolidayReview = z.infer<typeof holidayReviewSchema>;

export const holidayEstimateRequestSchema = z.strictObject({ rateId: z.uuid(), offerId: z.uuid() });
export type HolidayEstimateRequest = z.infer<typeof holidayEstimateRequestSchema>;

export const holidayEstimateSchema = holidayReviewSchema
  .pick({
    totalAmount: true,
    currency: true,
    expiresAt: true,
  })
  .extend({ averagePerTraveller: amountSchema });
export type HolidayEstimate = z.infer<typeof holidayEstimateSchema>;
