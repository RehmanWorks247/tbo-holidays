import {
  type BookingRequestInput,
  bookingRequestListSchema,
  type BookingRequestProduct,
  bookingRequestSchema,
} from '@hotel/contracts';

import { apiRequest } from './api-client';

export type BookingRequestTarget = { product: BookingRequestProduct; bookingId: string };
function customerPath(target: BookingRequestTarget) {
  return (
    '/users/me/bookings/' +
    target.product +
    '/' +
    encodeURIComponent(target.bookingId) +
    '/requests'
  );
}
const staffPath = '/admin/booking-requests';
export const bookingRequestsApi = {
  list: (
    target: BookingRequestTarget | undefined,
    page: number,
    token: string,
    signal?: AbortSignal,
  ) =>
    apiRequest(
      (target ? customerPath(target) : staffPath) + '?page=' + page,
      bookingRequestListSchema,
      { token, signal },
    ),
  submit: (target: BookingRequestTarget, input: BookingRequestInput, token: string) =>
    apiRequest(customerPath(target), bookingRequestSchema, { token, method: 'PUT', body: input }),
  reply: (id: string, reply: string, token: string) =>
    apiRequest(staffPath + '/' + encodeURIComponent(id) + '/reply', bookingRequestSchema, {
      token,
      method: 'PUT',
      body: { reply },
    }),
};
