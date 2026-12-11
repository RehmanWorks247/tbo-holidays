import { currencySchema } from '@hotel/contracts';
import { z } from 'zod';

const optionalKey = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(/^pk_(test|live)_/, 'Use a Clerk publishable key')
    .optional(),
);

export const publicEnvironmentSchema = z.object({
  apiUrl: z.url().default('http://localhost:4000/api/v1'),
  maxStayNights: z.coerce.number().int().min(1).max(90).default(30),
  hotelSupplierEnvironment: z.enum(['staging', 'production']).default('production'),
  hotelStagingCheckout: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  hotelRateCurrency: currencySchema.optional(),
  clerkPublishableKey: optionalKey,
});

// Explicit property access allows Next.js to replace public variables at build time.
export const publicEnvironment = publicEnvironmentSchema.parse({
  apiUrl: process.env.NEXT_PUBLIC_API_URL || undefined,
  maxStayNights: process.env.NEXT_PUBLIC_MAX_STAY_NIGHTS || undefined,
  hotelSupplierEnvironment: process.env.NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT || undefined,
  hotelStagingCheckout: process.env.NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT || undefined,
  hotelRateCurrency: process.env.NEXT_PUBLIC_HOTEL_RATE_CURRENCY || undefined,
  clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
});
