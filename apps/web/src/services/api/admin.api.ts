import {
  adminOperationsResponseSchema,
  adminRetryResponseSchema,
  cancellationQuoteResponseSchema,
  catalogSyncStatusSchema,
  type ConfirmFlightCancellation,
  type FlightCancellationQuoteRequest,
  flightSupplierRefundQuoteSchema,
} from '@hotel/contracts';
import { z } from 'zod';

import { apiRequest } from './api-client';

export const adminApi = {
  operations: (token: string, signal?: AbortSignal, settlementPage = 1, emailPage = 1) =>
    apiRequest(
      `/admin/operations?settlementPage=${settlementPage}&emailPage=${emailPage}`,
      adminOperationsResponseSchema,
      { token, signal },
    ),
  retry: (id: string, token: string) =>
    apiRequest(`/admin/operations/${encodeURIComponent(id)}/retry`, adminRetryResponseSchema, {
      method: 'POST',
      body: {},
      token,
    }),
  quote: (
    id: string,
    body: FlightCancellationQuoteRequest,
    token: string,
    product: 'hotel' | 'flight' = 'hotel',
  ) =>
    apiRequest(
      `/admin/${product === 'flight' ? 'flights' : 'bookings'}/${encodeURIComponent(id)}/cancellation-quote`,
      cancellationQuoteResponseSchema,
      { method: 'POST', body, token },
    ),
  supplierRefundQuote: (id: string, token: string) =>
    apiRequest(
      '/admin/flights/' + encodeURIComponent(id) + '/supplier-refund-quote',
      flightSupplierRefundQuoteSchema,
      { method: 'POST', body: {}, token },
    ),
  claimFlightCancellation: (id: string, token: string) =>
    apiRequest(
      '/admin/flights/' + encodeURIComponent(id) + '/cancellation-claim',
      z.object({ claimed: z.literal(true) }),
      { method: 'POST', body: {}, token },
    ),
  confirmFlightCancellation: (id: string, body: ConfirmFlightCancellation, token: string) =>
    apiRequest(
      '/admin/flights/' + encodeURIComponent(id) + '/cancellation-confirm',
      z.object({ confirmed: z.literal(true) }),
      { method: 'POST', body, token },
    ),
  catalog: (token: string, signal?: AbortSignal) =>
    apiRequest('/admin/catalog-sync', catalogSyncStatusSchema, { token, signal }),
  retryCatalog: (token: string) =>
    apiRequest('/admin/catalog-sync/retry', catalogSyncStatusSchema, {
      method: 'POST',
      body: {},
      token,
    }),
};
