import { z } from 'zod';

export const catalogSyncStatusSchema = z.object({
  enabled: z.boolean(),
  readsEnabled: z.boolean(),
  nextRunAt: z.iso.datetime().nullable(),
  lastSucceededAt: z.iso.datetime().nullable(),
  run: z
    .object({
      id: z.uuid(),
      status: z.enum(['RUNNING', 'FAILED', 'SUCCEEDED']),
      scheduledFor: z.iso.datetime(),
      startedAt: z.iso.datetime(),
      completedAt: z.iso.datetime().nullable(),
      lastError: z.string().nullable(),
      unverifiedHotelLocations: z.number().int().nonnegative().default(0),
      unavailableHotelNames: z.number().int().nonnegative().default(0),
      tasks: z.object({
        pending: z.number().int().nonnegative(),
        running: z.number().int().nonnegative(),
        succeeded: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
      }),
    })
    .nullable(),
});

export const catalogSyncRetrySchema = z.object({}).strict();
export type CatalogSyncStatus = z.infer<typeof catalogSyncStatusSchema>;

export const hotelSeoIndexQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(5000).default(5000),
  })
  .strict();

export const hotelSeoIndexSchema = z.object({
  items: z.array(z.object({ id: z.string(), updatedAt: z.iso.datetime() })),
  total: z.number().int().nonnegative(),
});
