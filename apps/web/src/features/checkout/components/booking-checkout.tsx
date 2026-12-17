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
import { bookingKeys, useBooking } from '@/features/booking/queries/use-bookings';
import { statusLabel } from '@/features/booking/utils/status-label';
import { ExpiredHotelQuote } from '@/features/checkout/components/expired-hotel-quote';
import { GuestDetailsForm } from '@/features/checkout/components/guest-details-form';
import {
  hotelCheckoutState,
  useExpiredHotelQuote,
} from '@/features/checkout/utils/hotel-checkout-state';
import {
  existingIdempotencyKey,
  getIdempotencyKey,
  validateCheckoutRedirect,
} from '@/features/checkout/utils/idempotency-key';
import { usePageMessages } from '@/providers/use-page-messages';
import { requireSessionToken } from '@/services/api/api-client';
import { bookingsApi } from '@/services/api/bookings.api';
import { paymentsApi } from '@/services/api/payments.api';

import { CheckoutStepPanel, CheckoutSteps } from './checkout-steps';
import { HotelCheckoutSummary } from './hotel-checkout-summary';
import styles from './live-checkout.module.css';
import { HotelPaymentStep, PaymentUnavailableNotice } from './payment-methods';

export function BookingCheckout({ bookingId, returnTo }: { bookingId: string; returnTo?: string }) {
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
  const step = paymentStep ? 'Payment' : 'Passengers';
  const editGuests = () => {
    payment.reset();
    setEditingGuests(true);
  };
  return (
    <div className={styles.extras} lang={locale} dir={dir}>
      <CheckoutSteps
        step={step}
        onReturn={
          state === 'editable' && !payment.isPending ? { Passengers: editGuests } : undefined
        }
      />
      <div className={styles.columns}>
        <CheckoutStepPanel step={step}>
          {paymentStep ? (
            <HotelPaymentStep
              booking={data}
              methods={methods.data}
              methodsError={methods.error}
              pending={payment.isPending}
              originalBrowser={originalBrowser}
              reserved={state === 'reserved'}
              onPay={() => payment.mutate()}
              onEdit={editGuests}
            />
          ) : (
            <>
              <h1 className="sr-only">{copy.checkout.title}</h1>
              {methods.error ? (
                <RequestError error={methods.error} />
              ) : (
                methods.data?.checkoutAvailable === false && <PaymentUnavailableNotice />
              )}
              <GuestDetailsForm
                key={data.id}
                booking={data}
                pending={saveGuests.isPending}
                onSubmit={(guests) => saveGuests.mutate(guests)}
              />
              {saveGuests.error && <RequestError error={saveGuests.error} />}
            </>
          )}
          {payment.error && <RequestError error={payment.error} />}
          {payment.data && !payment.data.redirectUrl && (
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
          )}
        </CheckoutStepPanel>
        <HotelCheckoutSummary booking={data} returnTo={returnTo} />
      </div>
    </div>
  );
}
