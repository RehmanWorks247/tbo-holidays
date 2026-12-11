import type { BookingResponse } from '@hotel/contracts';
import { useCallback, useSyncExternalStore } from 'react';

export function hotelCheckoutState(booking: BookingResponse, expired: boolean) {
  if (booking.bookingStatus !== 'BOOKING_PENDING' || booking.paymentStatus !== 'PAYMENT_PENDING')
    return 'closed';
  if (expired && !booking.payments) return 'awaiting-payment-status';
  if (booking.payments?.length) return expired ? 'awaiting-payment-status' : 'reserved';
  return expired ? 'expired' : 'editable';
}

export function useExpiredHotelQuote(expiresAt?: string) {
  const deadline = expiresAt ? Date.parse(expiresAt) : Infinity;
  const subscribe = useCallback(
    (refresh: () => void) => {
      if (!Number.isFinite(deadline) || deadline <= Date.now()) return () => {};
      const timer = window.setTimeout(refresh, deadline - Date.now());
      return () => window.clearTimeout(timer);
    },
    [deadline],
  );
  const expired = useCallback(() => deadline <= Date.now(), [deadline]);
  return useSyncExternalStore(subscribe, expired, () => false);
}
