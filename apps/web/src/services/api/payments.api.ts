import {
  type CheckoutRequest,
  checkoutResponseSchema,
  paymentMethodsResponseSchema,
} from '@hotel/contracts';

import { apiRequest } from '@/services/api/api-client';

export const paymentsApi = {
  methods: (bookingId: string, token: string, signal?: AbortSignal) =>
    apiRequest(`/payments/methods/${encodeURIComponent(bookingId)}`, paymentMethodsResponseSchema, {
      token,
      signal,
    }),
  checkout: (request: CheckoutRequest, token: string) =>
    apiRequest('/payments/checkout', checkoutResponseSchema, {
      method: 'POST',
      body: request,
      token,
    }),
};
