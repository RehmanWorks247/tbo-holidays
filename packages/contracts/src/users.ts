import { z } from 'zod';

import { hotelSchema } from './hotels';

export const updateProfileRequestSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
    phone: z.string().trim().min(5).max(30).optional(),
    nationality: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
  })
  .strict();
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;
export const userResponseSchema = z.object({
  id: z.uuid(),
  clerkId: z.string(),
  role: z.enum(['USER', 'ADMIN']),
  profile: updateProfileRequestSchema.nullable(),
});
export type UserResponse = z.infer<typeof userResponseSchema>;

export const favoritesQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type FavoritesQuery = z.infer<typeof favoritesQuerySchema>;
export const favoriteResponseSchema = z.object({
  id: z.uuid(),
  hotel: hotelSchema,
  savedAt: z.iso.datetime(),
});
export type FavoriteResponse = z.infer<typeof favoriteResponseSchema>;
export const favoriteListResponseSchema = z.object({
  items: z.array(favoriteResponseSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export type FavoriteListResponse = z.infer<typeof favoriteListResponseSchema>;
export const favoriteIdsResponseSchema = z.object({ hotelIds: z.array(z.string()) });
export const removeFavoriteResponseSchema = z.object({ removed: z.boolean() });
