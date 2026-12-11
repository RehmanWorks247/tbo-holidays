import type { ConfigService } from '@nestjs/config';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { readSupplierJson } from './tbo-response';

type Operation = 'Book' | 'BookingDetail' | 'BookingDetailsbasedondate' | 'Cancel';

export function configuredBookingEndpoint(
  config: ConfigService<Environment, true>,
  operation: Operation,
) {
  const enabled =
    operation === 'Book'
      ? config.get('TBO_BOOKINGS_ENABLED', { infer: true })
      : operation === 'Cancel'
        ? config.get('TBO_CANCELLATIONS_ENABLED', { infer: true })
        : config.get('TBO_READS_ENABLED', { infer: true });
  if (!enabled)
    throw new DomainError(
      'SUPPLIER_INTEGRATION_REQUIRED',
      'This supplier operation requires verified account configuration.',
      503,
    );
  const primary = config.get('TBO_BASE_URL', { infer: true });
  const base =
    operation === 'BookingDetail' || operation === 'BookingDetailsbasedondate'
      ? (config.get('TBO_BOOKING_LOOKUP_BASE_URL', { infer: true }) ?? primary)
      : primary;
  const username = config.get('TBO_USERNAME', { infer: true });
  const password = config.get('TBO_PASSWORD', { infer: true });
  if (!base || !username || !password)
    throw new DomainError(
      'SUPPLIER_INTEGRATION_REQUIRED',
      'Supplier credentials are missing.',
      503,
    );
  return { base, username, password };
}

/** A single bounded request. Mutations never enter the read client's retry loop. */
export async function bookingRequest(
  config: ConfigService<Environment, true>,
  operation: Operation,
  body: Record<string, unknown>,
): Promise<unknown> {
  const { base, username, password } = configuredBookingEndpoint(config, operation);
  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/${operation}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(
        config.get(operation === 'Book' ? 'TBO_BOOK_TIMEOUT_MS' : 'TBO_TIMEOUT_MS', {
          infer: true,
        }),
      ),
      headers: {
        Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error('unknown');
    return await readSupplierJson(response, 2_000_000);
  } catch {
    throw new DomainError(
      'SUPPLIER_OUTCOME_UNKNOWN',
      'The supplier outcome requires reconciliation.',
      503,
    );
  }
}
