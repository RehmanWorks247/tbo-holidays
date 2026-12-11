'use client';

import { useAuth } from '@clerk/nextjs';
import {
  flightBookingPageSize,
  type FlightBookingResponse,
  formatMinorAmount,
} from '@hotel/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { BookingDocument } from '@/features/booking/components/booking-document';
import { BookingRequests } from '@/features/booking/components/booking-requests';
import {
  getIdempotencyKey,
  validateCheckoutRedirect,
} from '@/features/checkout/utils/idempotency-key';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { requireSessionToken } from '@/services/api/api-client';
import { flightsApi } from '@/services/api/flights.api';

import { FlightCancellation } from './flight-cancellation';
import { FlightError } from './flight-error';
import { FlightItinerary } from './flight-itinerary';
import styles from './flights.module.css';

const statusLabels: Record<FlightBookingResponse['status'], string> = {
  AWAITING_PAYMENT: 'Awaiting payment',
  AWAITING_FULFILLMENT: 'Awaiting airline booking',
  BOOKING: 'Booking with airline',
  HELD: 'Held for ticketing',
  TICKETING: 'Ticketing in progress',
  TICKETED: 'Ticketed',
  REVIEW_REQUIRED: 'Under review',
  FAILED: 'Booking failed',
  CANCELLED: 'Cancelled',
};

export function FlightTrips() {
  const { getToken, userId } = useAuth();
  const { locale } = useSitePreferences();
  const [page, setPage] = useState(1);
  const trips = useQuery({
    queryKey: ['flight-bookings', userId, page],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) =>
      flightsApi.list(page, await requireSessionToken(getToken), signal),
  });
  return (
    <section className={styles.page} lang="en">
      <h1>My flights</h1>
      {trips.isPending && <p role="status">Loading your flights…</p>}
      {trips.error && <FlightError error={trips.error} />}
      {trips.data && (
        <>
          {!trips.data.items.length && <p>You have no flights on this page.</p>}
          <div className={styles.list}>
            {trips.data.items.map(({ id, status, quote }) => (
              <article key={id} className={styles.trip}>
                <h2>
                  {quote.criteria.origin} → {quote.criteria.destination}
                </h2>
                <p>
                  {formatDate(quote.criteria.departureDate, locale)} · {statusLabels[status]}
                  {quote.environment === 'staging' && ' · Test booking'}
                </p>
                <div className={styles.tripActions}>
                  <strong>{formatMoney(quote.price, locale)}</strong>
                  <Link className={styles.action} href={'/account/flights/' + id}>
                    View flight booking
                  </Link>
                </div>
              </article>
            ))}
          </div>
          <div className="flex gap-3">
            {page > 1 && (
              <Button variant="outline" onClick={() => setPage(page - 1)}>
                Previous page
              </Button>
            )}
            {page * flightBookingPageSize < trips.data.total && (
              <Button variant="outline" onClick={() => setPage(page + 1)}>
                Next page
              </Button>
            )}
          </div>
        </>
      )}
      <Link className={styles.action} href="/flights">
        Search flights
      </Link>
    </section>
  );
}

export function FlightTrip({ id }: { id: string }) {
  const { getToken, userId } = useAuth();
  const { locale } = useSitePreferences();
  const trip = useQuery({
    queryKey: ['flight-booking', userId, id],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) => flightsApi.get(id, await requireSessionToken(getToken), signal),
    refetchInterval: (query) => {
      const booking = query.state.data;
      if (!booking) return false;
      const inProgress =
        !['FAILED', 'TICKETED', 'CANCELLED'].includes(booking.status) ||
        booking.paymentStatus === 'REFUND_PENDING' ||
        (booking.cancellation && booking.cancellation.status !== 'cancelled');
      return inProgress ? 10_000 : false;
    },
  });
  const methods = useQuery({
    queryKey: ['flight-payment-methods', userId, id],
    enabled: Boolean(userId && trip.data?.status === 'AWAITING_PAYMENT'),
    queryFn: async ({ signal }) =>
      flightsApi.methods(id, await requireSessionToken(getToken), signal),
  });
  const checkout = useMutation({
    mutationFn: async () =>
      flightsApi.checkout(
        {
          bookingId: id,
          idempotencyKey: getIdempotencyKey('flight-checkout:' + userId + ':' + id),
        },
        await requireSessionToken(getToken),
      ),
    onSuccess: async (response) => {
      if (response.redirectUrl)
        window.location.assign(validateCheckoutRedirect(response.redirectUrl));
      else await trip.refetch();
    },
  });
  if (trip.error) return <FlightError error={trip.error} />;
  if (!trip.data) return <p role="status">Loading flight booking…</p>;
  const { quote, status, pnr, paymentStatus } = trip.data;
  return (
    <section className={styles.page} lang="en">
      <Link className={styles.action} href="/account/flights">
        Back to my flights
      </Link>
      <h1>
        {quote.criteria.origin} → {quote.criteria.destination}
      </h1>
      <article className={styles.trip}>
        <h2>{statusLabels[status]}</h2>
        {quote.environment === 'staging' && <p>Staging booking · For testing only</p>}
        <p>
          Payment status ·{' '}
          {paymentStatus
            .replace(/^PAYMENT_/, '')
            .replaceAll('_', ' ')
            .toLowerCase()}
        </p>
        {pnr && (
          <p>
            Airline booking reference <strong>{pnr}</strong>
          </p>
        )}
        <FlightItinerary legs={quote.segments} locale={locale} />
        <p>
          Total for all passengers{' '}
          <strong>
            {formatMoney(quote.price, locale)} · {quote.price.currency}
          </strong>
        </p>
        <div className="flex flex-wrap gap-3">
          {trip.data.ticketAvailable && (
            <BookingDocument product="flight" type="ticket" bookingId={id} />
          )}
          {trip.data.receiptAvailable && (
            <BookingDocument product="flight" type="receipt" bookingId={id} />
          )}
        </div>
        {quote.services.some((option) => option.selectedPassengers?.length) && (
          <div>
            <h3>Selected services</h3>
            <ul>
              {quote.services.flatMap((option, i) =>
                (option.selectedPassengers ?? []).map((index) => (
                  <li key={i + '-' + index}>
                    Passenger {index + 1} · {option.description}{' '}
                    {option.origin &&
                      option.destination &&
                      '(' + option.origin + ' → ' + option.destination + ')'}
                  </li>
                )),
              )}
            </ul>
          </div>
        )}
        {trip.data.refunds.length > 0 && (
          <div>
            <h3>Refunds</h3>
            <p>
              Total refunded{' '}
              {formatMinorAmount(trip.data.refundedAmount, quote.price.currency, locale)}
            </p>
            <ul>
              {trip.data.refunds.map((refund, i) => (
                <li key={i}>
                  {formatDate(refund.createdAt, locale)} ·{' '}
                  {formatMinorAmount(refund.amount, refund.currency, locale)} ·{' '}
                  {refund.status.toLowerCase()}
                </li>
              ))}
            </ul>
          </div>
        )}
        {status === 'REVIEW_REQUIRED' && (
          <p>Our team is checking the outcome with the airline. Keep this booking for updates.</p>
        )}
        {quote.fareRules.length > 0 && (
          <details className={styles.section}>
            <summary>Accepted fare rules</summary>
            {quote.fareRules.map((rule, i) => (
              <p key={i}>{rule}</p>
            ))}
          </details>
        )}
        {status === 'AWAITING_PAYMENT' && (
          <div className={styles.section}>
            <p>
              Complete hosted payment by{' '}
              <time dateTime={quote.expiresAt}>{formatDateTime(quote.expiresAt, locale)}</time>. If
              payment settles later, we’ll recheck the fare and refund the payment if we can’t
              fulfil the accepted booking.
            </p>
            {methods.isPending && <p role="status">Checking payment options…</p>}
            {methods.error && <FlightError error={methods.error} />}
            {methods.data &&
              (methods.data.checkoutAvailable ? (
                <>
                  <p>
                    Available payment methods include{' '}
                    {methods.data.methods.map((method) => method.label).join(', ')}. Airline
                    ticketing follows payment confirmation.
                  </p>
                  <div>
                    <Button disabled={checkout.isPending} onClick={() => checkout.mutate()}>
                      {checkout.isPending ? 'Opening checkout…' : 'Continue to secure payment'}
                    </Button>
                  </div>
                </>
              ) : (
                <p>Online payment is unavailable for this booking.</p>
              ))}
            {checkout.error && <FlightError error={checkout.error} />}
            {checkout.data && !checkout.data.redirectUrl && (
              <p role="status">Checking your payment status.</p>
            )}
          </div>
        )}
        <FlightCancellation booking={trip.data} />
      </article>
      <BookingRequests key={id} target={{product:'flight',bookingId:id}} />
    </section>
  );
}
