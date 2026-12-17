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
  apiUrl: z.union([z.url(), z.literal('/api/v1')]).default('http://localhost:4000/api/v1'),
  mapTileBase: z
    .url({ protocol: /^https$/ })
    .refine((value) => {
      const url = new URL(value);
      return !url.search && !url.hash && !url.username && !url.password;
    })
    .default('https://tile.openstreetmap.org')
    .transform((base) => base.replace(/\/+$/, '')),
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
  mapTileBase: process.env.NEXT_PUBLIC_MAP_TILE_BASE || undefined,
  maxStayNights: process.env.NEXT_PUBLIC_MAX_STAY_NIGHTS || undefined,
  hotelSupplierEnvironment: process.env.NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT || undefined,
  hotelStagingCheckout: process.env.NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT || undefined,
  hotelRateCurrency: process.env.NEXT_PUBLIC_HOTEL_RATE_CURRENCY || undefined,
  clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
});

// The isolated shopping preview has no account service or transactional API.
export const shoppingPreview =
  publicEnvironment.apiUrl === '/api/v1' &&
  publicEnvironment.hotelSupplierEnvironment === 'staging' &&
  !publicEnvironment.hotelStagingCheckout &&
  !publicEnvironment.clerkPublishableKey;
export const savedHotelsPath = shoppingPreview ? '/shortlist' : '/favorites';
