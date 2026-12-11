import {
  bookingListResponseSchema,
  bookingResponseSchema,
  type CreateBookingRequest,
  type UpdateBookingGuestsRequest,
} from '@hotel/contracts';

import { apiRequest } from '@/services/api/api-client';

export const bookingsApi = {
  list: (token: string, signal?: AbortSignal, view = 'all', page = 1) =>
    apiRequest(
      `/bookings?${new URLSearchParams({ view, page: String(page), pageSize: '12' })}`,
      bookingListResponseSchema,
      { token, signal },
    ),
  get: (id: string, token: string, signal?: AbortSignal) =>
    apiRequest(`/bookings/${encodeURIComponent(id)}`, bookingResponseSchema, { token, signal }),
  create: (request: CreateBookingRequest, token: string) =>
    apiRequest('/bookings', bookingResponseSchema, { method: 'POST', body: request, token }),
  updateGuests: (id: string, request: UpdateBookingGuestsRequest, token: string) =>
    apiRequest(`/bookings/${encodeURIComponent(id)}/guests`, bookingResponseSchema, {
      method: 'PATCH',
      body: request,
      token,
    }),
  cancel: (id: string, token: string, acceptedPenaltyAmount?: number) =>
    apiRequest(`/bookings/${encodeURIComponent(id)}/cancel`, bookingResponseSchema, {
      method: 'POST',
      body: acceptedPenaltyAmount === undefined ? {} : { acceptedPenaltyAmount },
      token,
    }),
};
