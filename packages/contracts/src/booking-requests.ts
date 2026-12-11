import { z } from 'zod';

export const bookingRequestProductSchema = z.enum(['hotel', 'flight', 'package']);
export type BookingRequestProduct = z.infer<typeof bookingRequestProductSchema>;
export const bookingRequestInputSchema = z.strictObject({
  category: z.enum(['change', 'assistance']),
  message: z.string().trim().min(5).max(2000),
});
export type BookingRequestInput = z.infer<typeof bookingRequestInputSchema>;
export const bookingRequestSchema = bookingRequestInputSchema.extend({
  id: z.uuid(),
  product: bookingRequestProductSchema,
  bookingId: z.uuid(),
  createdAt: z.iso.datetime(),
  reply: z.string().nullable(),
  answeredAt: z.iso.datetime().nullable(),
});
export const bookingRequestListSchema = z.object({
  items: z.array(bookingRequestSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
});
