import {
  type CheckoutRequest,
  checkoutResponseSchema,
  type CreateFlightBooking,
  flightBookingListSchema,
  flightBookingResponseSchema,
  type FlightCancellationRequest,
  flightQuoteResponseSchema,
  type FlightSearchRequest,
  flightSearchResponseSchema,
  type FlightServiceSelection,
  paymentMethodsResponseSchema,
} from '@hotel/contracts';

import { apiRequest } from './api-client';

export const flightsApi = {
  search: (criteria: FlightSearchRequest, signal?: AbortSignal, searchSessionId?: string) => {
    const query = searchSessionId ? '?' + new URLSearchParams({ searchSessionId }) : '';
    return apiRequest('/flights/search' + query, flightSearchResponseSchema, {
      method: 'POST',
      body: criteria,
      signal,
      timeoutMs: 120_000,
    });
  },
  review: (offerId: string, token: string, selections: FlightServiceSelection[] = []) =>
    apiRequest('/flights/recheck', flightQuoteResponseSchema, {
      method: 'POST',
      body: { offerId, selections },
      token,
      timeoutMs: 120_000,
    }),
  book: (request: CreateFlightBooking, token: string) =>
    apiRequest('/flights/bookings', flightBookingResponseSchema, {
      method: 'POST',
      body: request,
      token,
    }),
  list: (page: number, token: string, signal?: AbortSignal) =>
    apiRequest('/flights/bookings?page=' + page, flightBookingListSchema, { token, signal }),
  get: (id: string, token: string, signal?: AbortSignal) =>
    apiRequest('/flights/bookings/' + encodeURIComponent(id), flightBookingResponseSchema, {
      token,
      signal,
    }),
  methods: (id: string, token: string, signal?: AbortSignal) =>
    apiRequest(
      '/payments/flights/methods/' + encodeURIComponent(id),
      paymentMethodsResponseSchema,
      { token, signal },
    ),
  withdrawCancellation: (id: string, token: string) =>
    apiRequest(
      '/flights/bookings/' + encodeURIComponent(id) + '/cancel',
      flightBookingResponseSchema,
      { method: 'DELETE', token },
    ),
  cancel: (id: string, request: FlightCancellationRequest, token: string) =>
    apiRequest(
      '/flights/bookings/' + encodeURIComponent(id) + '/cancel',
      flightBookingResponseSchema,
      { method: 'POST', body: request, token },
    ),
  checkout: (request: CheckoutRequest, token: string) =>
    apiRequest('/payments/flights/checkout', checkoutResponseSchema, {
      method: 'POST',
      body: request,
      token,
    }),
};
