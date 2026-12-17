'use client';

import { useAuth } from '@clerk/nextjs';
import type { FlightQuoteResponse, FlightServiceSelection } from '@hotel/contracts';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { requireSessionToken } from '@/services/api/api-client';
import { flightsApi } from '@/services/api/flights.api';

import { FlightError } from './flight-error';
import { FlightItinerary } from './flight-itinerary';
import { FlightPassengers } from './flight-passengers';
import {
  FlightServices,
  quotedSelections,
  requestsGroupBaggage,
  sameSelections,
} from './flight-services';
import styles from './flights.module.css';

export function FlightReview({ offerId, returnTo }: { offerId: string; returnTo: string }) {
  const { getToken } = useAuth();
  const { locale } = useSitePreferences();
  const [quote, setQuote] = useState<FlightQuoteResponse>();
  const [selections, setSelections] = useState<FlightServiceSelection[]>([]);
  const [expired, setExpired] = useState(false);
  const [bookingPending, setBookingPending] = useState(false);
  const dirty = quote && !sameSelections(selections, quotedSelections(quote.services));
  const review = useMutation({
    mutationFn: async () =>
      flightsApi.review(offerId, await requireSessionToken(getToken), selections),
    onSuccess: (result) => {
      setQuote(result);
      setSelections(quotedSelections(result.services));
      setExpired(Date.parse(result.expiresAt) <= Date.now());
    },
  });
  useEffect(() => {
    if (!quote) return;
    const timer = setTimeout(
      () => setExpired(true),
      Math.max(0, Date.parse(quote.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [quote]);
  return (
    <div className={styles.page} lang="en">
      <Link className={styles.action} href={returnTo}>
        {returnTo.startsWith('/holidays/')
          ? 'Back to your holiday'
          : returnTo.startsWith('/holidays')
            ? 'Back to holiday results'
            : 'Back to flight results'}
      </Link>
      <h1>Review your flight</h1>
      {quote?.environment === 'staging' && (
        <p>Staging fare · Use test passenger and payment details.</p>
      )}
      <p>
        Check the current fare, airline rules and available services before entering passenger
        details.
      </p>
      {(!quote || expired) && (
        <div>
          <Button disabled={review.isPending || bookingPending} onClick={() => review.mutate()}>
            {review.isPending
              ? 'Checking fare…'
              : expired
                ? 'Refresh expired fare'
                : 'Check fare and availability'}
          </Button>
        </div>
      )}
      {review.error && <FlightError error={review.error} />}
      {quote && (
        <article className={styles.trip}>
          <FlightItinerary legs={quote.segments} locale={locale} />
          <h2>
            {formatMoney(quote.price, locale)} · {quote.price.currency}
          </h2>
          <p>
            Total for all passengers.{' '}
            {expired
              ? 'This quote has expired.'
              : 'Complete checkout by ' + formatDateTime(quote.expiresAt, locale) + '.'}
          </p>
          {dirty && (
            <p role="status">
              The displayed total reflects your last checked fare. Update the fare to include your
              current selections.
            </p>
          )}
          <div className={styles.section}>
            <details open>
              <summary>Fare rules</summary>
              <p>
                {quote.refundable
                  ? 'Refundable fare, subject to airline terms.'
                  : 'Non-refundable fare.'}
              </p>
              {quote.fareRules.map((rule, i) => (
                <p key={i}>{rule}</p>
              ))}
            </details>
            <FlightServices
              quote={quote}
              groupBaggage={requestsGroupBaggage(returnTo)}
              locale={locale}
              selections={selections}
              onChange={setSelections}
              disabled={review.isPending || expired || bookingPending}
            />
            {dirty && !expired && (
              <div>
                <Button
                  onClick={() => review.mutate()}
                  disabled={review.isPending || bookingPending}
                >
                  {review.isPending ? 'Updating fare…' : 'Update fare with selected services'}
                </Button>
              </div>
            )}
          </div>
          {quote.bookingAvailable ? (
            <FlightPassengers
              quote={quote}
              canSubmit={!expired && !dirty && !review.isPending}
              onPending={setBookingPending}
            />
          ) : (
            <p role="status">Online booking is unavailable for this fare.</p>
          )}
        </article>
      )}
    </div>
  );
}
