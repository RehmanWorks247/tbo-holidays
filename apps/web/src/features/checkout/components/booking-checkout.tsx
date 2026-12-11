'use client';

import { useAuth } from '@clerk/nextjs';
import { paymentStatusSchema, type UpdateBookingGuestsRequest } from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { PriceSummary } from '@/features/booking/components/price-summary';
import { bookingKeys, useBooking } from '@/features/booking/queries/use-bookings';
import { statusLabel } from '@/features/booking/utils/status-label';
import { BookingTerms } from '@/features/checkout/components/booking-terms';
import { ExpiredHotelQuote } from '@/features/checkout/components/expired-hotel-quote';
import { GuestDetailsForm } from '@/features/checkout/components/guest-details-form';
import { PaymentMethods } from '@/features/checkout/components/payment-methods';
import {
  hotelCheckoutState,
  useExpiredHotelQuote,
} from '@/features/checkout/utils/hotel-checkout-state';
import {
  existingIdempotencyKey,
  getIdempotencyKey,
  validateCheckoutRedirect,
} from '@/features/checkout/utils/idempotency-key';
import { formatDate } from '@/lib/format-date';
import { usePageMessages } from '@/providers/use-page-messages';
import { requireSessionToken } from '@/services/api/api-client';
import { bookingsApi } from '@/services/api/bookings.api';
import { paymentsApi } from '@/services/api/payments.api';

import { CheckoutSteps } from './quote-room-options';

export function BookingCheckout({ bookingId }: { bookingId: string }) {
  const {
    messages: { booking: copy },
    locale,
    dir,
    t,
  } = usePageMessages();
  const { getToken, userId } = useAuth();
  const queryClient = useQueryClient();
  const booking = useBooking(bookingId);
  const expired = useExpiredHotelQuote(booking.data?.quoteExpiresAt);
  const state = booking.data ? hotelCheckoutState(booking.data, expired) : undefined;
  const methods = useQuery({
    queryKey: ['payment-methods', userId, bookingId],
    queryFn: async ({ signal }) =>
      paymentsApi.methods(bookingId, await requireSessionToken(getToken), signal),
    enabled: Boolean(userId && (state === 'editable' || state === 'reserved')),
    staleTime: 30_000,
  });
  const [editingGuests, setEditingGuests] = useState(false);
  const saveGuests = useMutation({
    mutationFn: async (guests: UpdateBookingGuestsRequest) =>
      bookingsApi.updateGuests(bookingId, guests, await requireSessionToken(getToken)),
    onSuccess: (updated) => {
      queryClient.setQueryData(bookingKeys.detail(userId, bookingId), updated);
      setEditingGuests(false);
    },
  });
  const payment = useMutation({
    mutationFn: async () => {
      const current = booking.data;
      if (!current) throw new Error('Open your trip to check the booking status.');
      const expiredNow = Boolean(
        current.quoteExpiresAt && Date.parse(current.quoteExpiresAt) <= Date.now(),
      );
      const action = hotelCheckoutState(current, expiredNow);
      if (action !== 'editable' && action !== 'reserved')
        throw new Error('Check the latest booking status before continuing.');
      const scope = `checkout:${userId}:${bookingId}`;
      const key = action === 'reserved' ? existingIdempotencyKey(scope) : getIdempotencyKey(scope);
      if (!key)
        throw new Error(
          'Resume payment in the browser where you started checkout, or check My trips for updates.',
        );
      const token = await requireSessionToken(getToken);
      const checkout = await paymentsApi.checkout({ bookingId, idempotencyKey: key }, token);
      if (checkout.redirectUrl)
        window.location.assign(validateCheckoutRedirect(checkout.redirectUrl));
      return checkout;
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: bookingKeys.detail(userId, bookingId) }),
  });
  if (booking.isPending) return <Skeleton className="h-64" />;
  if (booking.error) return <RequestError error={booking.error} />;
  const data = booking.data;
  const originalBrowser =
    state !== 'reserved' || Boolean(existingIdempotencyKey(`checkout:${userId}:${bookingId}`));
  if (state === 'expired') return <ExpiredHotelQuote booking={data} />;
  if (state === 'closed' || state === 'awaiting-payment-status')
    return (
      <Card className="space-y-4" lang={locale} dir={dir}>
        {state === 'awaiting-payment-status' ? (
          <p lang="en">Follow the payment status in My trips before booking another room.</p>
        ) : (
          <p>{copy.checkout.progressed}</p>
        )}
        <Button asChild>
          <Link href={`/booking/${bookingId}`}>{copy.list.viewBooking}</Link>
        </Button>
      </Card>
    );
  const paymentStep = state === 'reserved' || (data.guests.length > 0 && !editingGuests);
  const checkoutStatus = paymentStatusSchema.safeParse(payment.data?.status);
  return (
    <>
      <CheckoutSteps step={paymentStep ? 'Payment' : 'Passengers'} />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_300px]" lang={locale} dir={dir}>
        <Card className="space-y-6">
          <h2 className="text-xl font-semibold">{paymentStep ? 'Payment' : copy.checkout.title}</h2>
          {(paymentStep || methods.data?.checkoutAvailable === false) && !methods.error && (
            <PaymentMethods data={methods.data} />
          )}
          {methods.error ? <RequestError error={methods.error} /> : null}
          {paymentStep ? (
            <div className="space-y-3 rounded-md border p-4">
              <p className="text-sm text-muted-foreground">{copy.checkout.savedGuests}</p>
              {originalBrowser ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={payment.isPending || !methods.data?.checkoutAvailable}
                  onClick={() => payment.mutate()}
                >
                  {copy.checkout.continueSaved}
                </Button>
              ) : (
                <p lang="en">
                  To resume this payment, open the browser where you started checkout.
                </p>
              )}
              {state === 'editable' && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={payment.isPending}
                  onClick={() => setEditingGuests(true)}
                >
                  Edit passenger details
                </Button>
              )}
            </div>
          ) : null}
          {state === 'reserved' ? (
            <Link className="underline" href={`/booking/${bookingId}`}>
              {copy.checkout.viewStatus}
            </Link>
          ) : !paymentStep ? (
            <GuestDetailsForm
              key={data.id}
              booking={data}
              pending={saveGuests.isPending}
              onSubmit={(guests) => saveGuests.mutate(guests)}
            />
          ) : null}
          {saveGuests.error && <RequestError error={saveGuests.error} />}
          {payment.error ? <RequestError error={payment.error} /> : null}
          {payment.data ? (
            <div role="status" className="space-y-2">
              <p>
                {t(copy.checkout.status, {
                  status: checkoutStatus.success
                    ? statusLabel(checkoutStatus.data, copy.statuses)
                    : copy.checkout.statusUnavailable,
                })}
              </p>
              <Link className="underline" href={`/booking/${bookingId}`}>
                {copy.checkout.viewStatus}
              </Link>
            </div>
          ) : null}
        </Card>
        <Card className="space-y-4">
          <h3 className="font-semibold">{data.hotel.name}</h3>
          <p className="text-sm">
            {formatDate(data.checkIn, locale)} → {formatDate(data.checkOut, locale)}
          </p>
          <PriceSummary price={data.price} />
          {data.terms || data.cancellationPolicies ? (
            <BookingTerms
              terms={data.terms}
              policies={data.cancellationPolicies}
              refundable={data.refundable}
              mealType={data.mealType}
              locale={locale}
            />
          ) : null}
        </Card>
      </div>
    </>
  );
}
