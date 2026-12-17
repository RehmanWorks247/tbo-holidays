'use client';

import { useAuth } from '@clerk/nextjs';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { PageHeading } from '@/components/shared/page-heading';
import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { AccountNavigation } from '@/features/account/components/account-navigation';
import { BookingDocument } from '@/features/booking/components/booking-document';
import { BookingRequests } from '@/features/booking/components/booking-requests';
import { PriceSummary } from '@/features/booking/components/price-summary';
import { bookingKeys, useBooking } from '@/features/booking/queries/use-bookings';
import { statusLabel } from '@/features/booking/utils/status-label';
import { BookingTerms } from '@/features/checkout/components/booking-terms';
import { ExpiredHotelQuote } from '@/features/checkout/components/expired-hotel-quote';
import { hotelCheckoutState } from '@/features/checkout/utils/hotel-checkout-state';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { usePageMessages } from '@/providers/use-page-messages';
import { requireSessionToken } from '@/services/api/api-client';
import { bookingsApi } from '@/services/api/bookings.api';

export function BookingDetails({
  bookingId,
  supportEmail,
}: {
  bookingId: string;
  supportEmail?: string;
}) {
  const {
    messages: { booking: copy },
    locale,
    dir,
    t,
  } = usePageMessages();
  const { userId, getToken } = useAuth();
  const queryClient = useQueryClient();
  const booking = useBooking(bookingId);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [acceptedPenaltyQuote, setAcceptedPenaltyQuote] = useState<string | null>(null);
  const currentQuoteKey = booking.data?.cancellation
    ? `${booking.data.cancellation.penaltyAmount}:${booking.data.cancellation.penaltyExpiresAt}`
    : '';
  const acceptPenalty = Boolean(currentQuoteKey && acceptedPenaltyQuote === currentQuoteKey);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const cancellation = useMutation({
    mutationFn: async (acceptedPenaltyAmount?: number) => {
      if (
        acceptedPenaltyAmount !== undefined &&
        (!acceptPenalty ||
          !booking.data?.cancellation?.penaltyExpiresAt ||
          Date.parse(booking.data.cancellation.penaltyExpiresAt) <= Date.now())
      )
        throw new Error('The cancellation quote has expired. Please request an updated quote.');
      return bookingsApi.cancel(
        bookingId,
        await requireSessionToken(getToken),
        acceptedPenaltyAmount,
      );
    },
    onSuccess: async (data) => {
      queryClient.setQueryData(bookingKeys.detail(userId, bookingId), data);
      await queryClient.invalidateQueries({ queryKey: bookingKeys.list(userId) });
      setConfirmCancel(false);
      setAcceptedPenaltyQuote(null);
    },
  });
  if (booking.isPending) return <Skeleton className="h-60" />;
  if (booking.error) return <RequestError error={booking.error} />;
  const data = booking.data;
  const checkout = hotelCheckoutState(
    data,
    Boolean(data.quoteExpiresAt && now >= Date.parse(data.quoteExpiresAt)),
  );
  return (
    <div className="space-y-6" lang={locale} dir={dir}>
      <AccountNavigation />
      {data.supplierEnvironment === 'staging' ? (
        <p role="note" lang="en" className="rounded-xl border bg-muted p-4">
          TBO staging test booking. The confirmation and payment record are for testing only.
        </p>
      ) : null}
      <PageHeading
        title={data.hotel.name}
        description={t(copy.details.reference, { reference: data.id })}
      />
      <Card className="space-y-5">
        {data.supplierSettlementReview ? (
          <p className="font-medium" lang="en">
            Hotel booking confirmed by TBO
          </p>
        ) : (
          <p className="font-medium">{statusLabel(data.bookingStatus, copy.statuses)}</p>
        )}
        <p>
          {formatDate(data.checkIn, locale)} → {formatDate(data.checkOut, locale)}
        </p>
        <p className="text-sm text-muted-foreground">
          {data.supplierEnvironment === 'staging' && data.paymentStatus === 'PAYMENT_SUCCEEDED' ? (
            <span lang="en">Test payment received</span>
          ) : (
            statusLabel(data.paymentStatus, copy.statuses)
          )}
        </p>
        <PriceSummary price={data.price} />
        {data.confirmationReference &&
        (data.bookingStatus === 'BOOKING_CONFIRMED' || data.supplierSettlementReview) ? (
          <p lang="en">
            <strong>Confirmation reference:</strong> {data.confirmationReference}
          </p>
        ) : null}
        {data.hotelConfirmationNumber ? (
          <p lang="en">
            <strong>Hotel reference:</strong> {data.hotelConfirmationNumber}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          {data.voucherAvailable ? <BookingDocument bookingId={data.id} type="voucher" /> : null}
          {['PAYMENT_SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'].includes(data.paymentStatus) ? (
            <BookingDocument bookingId={data.id} type="receipt" />
          ) : null}
        </div>
        {data.supplierSettlementReview ? (
          <div role="status" className="space-y-2" lang="en">
            <h2 className="font-semibold">Supplier billing review</h2>
            <p>
              We are checking the supplier’s billing details before issuing your hotel voucher. Your
              accepted total is {formatMoney(data.price, locale)}.
            </p>
          </div>
        ) : data.bookingStatus === 'RECONCILIATION_REQUIRED' ? (
          <p role="status">{copy.details.reconciliation}</p>
        ) : null}
      </Card>
      <Card className="space-y-3">
        <h2 className="font-semibold">{copy.details.roomsAndGuests}</h2>
        {data.rooms.map((room) => (
          <div key={room.roomIndex}>
            <p>{room.name}</p>
            <p className="text-sm text-muted-foreground">
              {t(copy.details.occupancy, {
                adults: room.adults,
                children: room.childrenAges.length,
              })}
            </p>
          </div>
        ))}
        {data.guests.map((guest, index) => (
          <p key={index} className="text-sm">
            {guest.firstName} {guest.lastName}
            {guest.leadGuest ? ` · ${copy.details.leadGuest}` : ''}
          </p>
        ))}
        {data.specialRequest && (
          <p lang="en" className="text-sm">
            Requested {data.specialRequest.toLowerCase()} (subject to hotel availability)
          </p>
        )}
      </Card>
      {data.contactEmail ? (
        <Card className="space-y-2" lang="en">
          <h2 className="font-semibold">Booking contact</h2>
          <p>{data.contactEmail}</p>
          {data.contactPhone ? <p>{data.contactPhone}</p> : null}
          <p className="text-sm text-muted-foreground">Booking updates are sent to this address.</p>
        </Card>
      ) : null}
      {data.terms || data.cancellationPolicies ? (
        <BookingTerms
          terms={data.terms}
          policies={data.cancellationPolicies}
          refundable={data.refundable}
          mealType={data.mealType}
          locale={locale}
        />
      ) : null}
      {data.timeline?.length ? (
        <Card lang="en" className="space-y-4">
          <h2 className="text-lg font-semibold">Booking timeline</h2>
          <ol className="space-y-4 border-s-2 ps-5">
            {data.timeline.map((item, index) => (
              <li key={index}>
                <p className="font-medium">{item.event.replaceAll('_', ' ').toLowerCase()}</p>
                <time dateTime={item.at} className="text-sm text-muted-foreground">
                  {formatDateTime(item.at, locale)}
                </time>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}
      {data.payments?.length ? (
        <Card lang="en" className="space-y-4">
          <h2 className="text-lg font-semibold">
            {data.supplierEnvironment === 'staging' ? 'Test payment history' : 'Payment history'}
          </h2>
          {data.payments.map((item) => (
            <div key={item.id} className="flex flex-wrap justify-between gap-3 border-t pt-4">
              <div>
                <p>{statusLabel(item.status, copy.statuses)}</p>
                <p className="text-sm text-muted-foreground">
                  {formatDateTime(item.createdAt, locale)}
                </p>
              </div>
              <p>
                {new Intl.NumberFormat(locale, {
                  style: 'currency',
                  currency: item.currency,
                }).format(item.amount / 100)}
              </p>
            </div>
          ))}
        </Card>
      ) : null}
      {data.refunds?.length ? (
        <Card lang="en" className="space-y-4">
          <h2 className="text-lg font-semibold">Refund history</h2>
          {data.refundedAmount !== undefined ? (
            <p>
              Total refunded:{' '}
              <strong>
                {formatMoney(
                  { totalAmount: data.refundedAmount, currency: data.price.currency },
                  locale,
                )}
              </strong>
            </p>
          ) : null}
          {data.refunds.map((refund) => (
            <div key={refund.id} className="flex flex-wrap justify-between gap-3 border-t pt-4">
              <div>
                <p>
                  {refund.status === 'SUCCEEDED'
                    ? 'Refund issued'
                    : refund.status === 'FAILED'
                      ? 'Refund requires attention'
                      : 'Refund processing'}
                </p>
                <p className="text-sm text-muted-foreground">
                  {formatDateTime(refund.createdAt, locale)}
                </p>
              </div>
              <p>
                {new Intl.NumberFormat(locale, {
                  style: 'currency',
                  currency: refund.currency,
                }).format(refund.amount / 100)}
              </p>
            </div>
          ))}
        </Card>
      ) : null}
      {data.cancellation ? (
        <Card lang="en" className="space-y-3">
          <h2 className="font-semibold">Cancellation request</h2>
          <p className="capitalize">{data.cancellation.status}</p>
          {data.cancellation.penaltyAmount !== undefined ? (
            <p>
              Cancellation charge:{' '}
              {formatMoney(
                { totalAmount: data.cancellation.penaltyAmount, currency: data.price.currency },
                locale,
              )}
            </p>
          ) : null}
          {data.cancellation.refundAmount !== undefined ? (
            <p>
              Refund amount:{' '}
              {formatMoney(
                { totalAmount: data.cancellation.refundAmount, currency: data.price.currency },
                locale,
              )}
            </p>
          ) : null}
        </Card>
      ) : null}
      {data.cancellation?.status === 'review' && data.cancellation.penaltyAmount !== undefined ? (
        <Card lang="en" className="space-y-4">
          <h2 className="text-lg font-semibold">Review your cancellation quote</h2>
          <p>
            The hotel’s cancellation charge is{' '}
            <strong>
              {formatMoney(
                { totalAmount: data.cancellation.penaltyAmount, currency: data.price.currency },
                locale,
              )}
            </strong>
            . Your booking stays active until cancellation is confirmed.
          </p>
          {data.cancellation.penaltyExpiresAt ? (
            <p className="text-sm text-muted-foreground">
              Quote expires {formatDateTime(data.cancellation.penaltyExpiresAt, locale)}.
            </p>
          ) : null}
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked={acceptPenalty}
              onChange={(event) =>
                setAcceptedPenaltyQuote(event.target.checked ? currentQuoteKey : null)
              }
            />
            <span>I accept this cancellation charge and request cancellation of my booking.</span>
          </label>
          <Button
            variant="destructive"
            disabled={
              !acceptPenalty ||
              cancellation.isPending ||
              !data.cancellation.penaltyExpiresAt ||
              now >= Date.parse(data.cancellation.penaltyExpiresAt)
            }
            onClick={() => cancellation.mutate(data.cancellation!.penaltyAmount)}
          >
            Accept charge and request cancellation
          </Button>
          {data.cancellation.penaltyExpiresAt &&
          now >= Date.parse(data.cancellation.penaltyExpiresAt) ? (
            <p role="status" className="text-sm">
              This cancellation quote has expired. Contact support for an updated quote.
            </p>
          ) : null}
        </Card>
      ) : null}
      {checkout === 'expired' ? <ExpiredHotelQuote booking={data} /> : null}
      {checkout === 'awaiting-payment-status' ? (
        <p role="status" lang="en">
          Check this trip for payment updates before booking another room.
        </p>
      ) : null}
      {checkout === 'editable' || checkout === 'reserved' ? (
        <Button asChild>
          <Link href={`/checkout?bookingId=${data.id}`}>{copy.details.continueCheckout}</Link>
        </Button>
      ) : null}
      {data.bookingStatus === 'BOOKING_CONFIRMED' && !data.cancellation ? (
        <div className="space-y-3">
          {confirmCancel ? (
            <Card className="space-y-4">
              <p>{copy.details.cancellationQuestion}</p>
              <div className="flex gap-3">
                <Button
                  variant="destructive"
                  disabled={cancellation.isPending}
                  onClick={() => cancellation.mutate()}
                >
                  {cancellation.isPending
                    ? copy.details.requesting
                    : copy.details.confirmCancellation}
                </Button>
                <Button variant="outline" onClick={() => setConfirmCancel(false)}>
                  {copy.details.keepBooking}
                </Button>
              </div>
            </Card>
          ) : (
            <Button variant="outline" onClick={() => setConfirmCancel(true)}>
              {copy.details.requestCancellation}
            </Button>
          )}
        </div>
      ) : null}
      {cancellation.error ? <RequestError error={cancellation.error} /> : null}
      <BookingRequests key={data.id} target={{ product: 'hotel', bookingId: data.id }} />
      <Card lang="en" className="space-y-3">
        <h2 className="font-semibold">Help with this booking</h2>
        <div className="flex flex-wrap gap-3">
          <Button asChild variant="outline">
            <Link href="/help">Travel help</Link>
          </Button>
          {supportEmail && (
            <Button asChild variant="outline">
              <a
                href={`mailto:${supportEmail}?subject=${encodeURIComponent('Hotel booking ' + data.id)}`}
              >
                Email the travel team
              </a>
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
