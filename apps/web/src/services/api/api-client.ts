import {
  apiErrorSchema,
  type HotelSearchRequest,
  supplierCurrencyMismatchDetailsSchema,
} from '@hotel/contracts';
import { z } from 'zod';

import { publicEnvironment } from '@/config/env';

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly requestId?: string,
    public readonly availableCurrency?: HotelSearchRequest['currency'],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  token?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export async function apiRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  // A query can lose its last observer synchronously during a remount.
  // Avoid dispatching work that was already cancelled in the same turn.
  if (options.signal) {
    await Promise.resolve();
    options.signal.throwIfAborted();
  }
  const headers = new Headers({ Accept: 'application/json' });
  const form = options.body instanceof FormData ? options.body : undefined;
  if (options.body !== undefined && !form) headers.set('Content-Type', 'application/json');
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 20_000);
  let response: Response;
  try {
    response = await fetch(`${publicEnvironment.apiUrl.replace(/\/$/, '')}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: form ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
      signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
      cache: 'no-store',
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(
      'API_UNAVAILABLE',
      'We could not reach the booking service. Please try again.',
      503,
    );
  }
  const payload: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const parsed = apiErrorSchema.safeParse(payload);
    if (parsed.success) {
      const suggestion =
        parsed.data.code === 'SUPPLIER_CURRENCY_MISMATCH' && [409, 422].includes(response.status)
          ? supplierCurrencyMismatchDetailsSchema.safeParse(parsed.data.details)
          : undefined;
      throw new ApiError(
        parsed.data.code,
        parsed.data.message,
        response.status,
        parsed.data.requestId,
        suggestion?.success ? suggestion.data.availableCurrency : undefined,
      );
    }
    throw new ApiError(
      'REQUEST_FAILED',
      'The request could not be completed. Please try again.',
      response.status,
    );
  }
  const envelope = z.object({ data: schema, requestId: z.string() }).safeParse(payload);
  if (!envelope.success)
    throw new ApiError(
      'INVALID_RESPONSE',
      'The booking service returned an unexpected response.',
      502,
    );
  return envelope.data.data;
}

export async function requireSessionToken(getToken: () => Promise<string | null>): Promise<string> {
  const token = await getToken();
  if (!token) throw new ApiError('UNAUTHENTICATED', 'Please sign in again to continue.', 401);
  return token;
}
