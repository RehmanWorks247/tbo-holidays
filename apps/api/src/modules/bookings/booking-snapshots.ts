import {
  type BookingResponse,
  hotelRateTermsSchema,
  hotelSupplierEnvironmentSchema,
} from '@hotel/contracts';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';

export const supplierMetadataSchema = z.object({
  supplierEnvironment: hotelSupplierEnvironmentSchema.optional(),
});

export function hotelDocumentEnvironment(
  supplier: string,
  metadata: unknown,
  active?: BookingResponse['supplierEnvironment'],
) {
  if (supplier !== 'TBO') return undefined;
  const recorded = supplierMetadataSchema.parse(metadata ?? {}).supplierEnvironment;
  return recorded ?? (active === 'staging' ? 'staging' : undefined);
}

type SupplierContext = { supplier: string; quote: { supplierMetadata: unknown } };
type SupplierEnvironment = BookingResponse['supplierEnvironment'];

export function bookingMatchesSupplierEnvironment(
  booking: SupplierContext,
  active: SupplierEnvironment,
): boolean {
  if (booking.supplier !== 'TBO') return true;
  const metadata = supplierMetadataSchema.safeParse(booking.quote.supplierMetadata);
  if (!active || !metadata.success) return false;
  const recorded = metadata.data.supplierEnvironment;
  return recorded ? recorded === active : active === 'staging';
}

export function assertBookingSupplierEnvironment(
  booking: SupplierContext,
  active: SupplierEnvironment,
): void {
  if (!bookingMatchesSupplierEnvironment(booking, active))
    throw new DomainError(
      'SUPPLIER_ENVIRONMENT_MISMATCH',
      'This booking requires its original hotel supplier environment.',
      409,
    );
}

export const acceptedRoomSnapshotSchema = z.object({
  terms: hotelRateTermsSchema.pick({ roomNames: true }).optional(),
});

export const occupancySnapshotSchema = z.object({
  nationality: z.string().length(2),
  rooms: z
    .array(
      z.object({
        adults: z.number().int().min(1).max(8),
        childrenAges: z.array(z.number().int().min(0).max(17)).max(4),
      }),
    )
    .min(1)
    .max(8),
});

export const customerSnapshotSchema = z.object({
  email: z.email(),
  phone: z.string().min(5).max(30),
});
