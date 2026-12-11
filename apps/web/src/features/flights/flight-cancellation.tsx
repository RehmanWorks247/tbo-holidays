'use client';

import { useAuth } from '@clerk/nextjs';
import { type FlightBookingResponse, formatMinorAmount } from '@hotel/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format-date';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { requireSessionToken } from '@/services/api/api-client';
import { flightsApi } from '@/services/api/flights.api';

import { FlightError } from './flight-error';
import styles from './flights.module.css';

export function FlightCancellation({ booking }: { booking: FlightBookingResponse }) {
  const { getToken, userId } = useAuth();
  const client = useQueryClient();
  const { locale } = useSitePreferences();
  const [accepted, setAccepted] = useState('');
  const current = booking.cancellation;
  const quoteId = current?.quoteId;
  const expiresAt = current?.expiresAt;
  const [expiredAt, setExpiredAt] = useState('');
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(
      () => setExpiredAt(expiresAt),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);
  const expired = Boolean(expiresAt && expiresAt === expiredAt);
  const cancel = useMutation({
    mutationFn: async (action: 'request' | 'accept' | 'withdraw') => {
      const token = await requireSessionToken(getToken);
      if (action === 'withdraw') return flightsApi.withdrawCancellation(booking.id, token);
      if (action === 'accept') {
        if (
          !quoteId ||
          accepted !== quoteId ||
          current?.penaltyAmount === undefined ||
          !expiresAt ||
          Date.parse(expiresAt) <= Date.now()
        )
          throw new Error('Check the cancellation quote again.');
        return flightsApi.cancel(
          booking.id,
          { quoteId, acceptedPenaltyAmount: current.penaltyAmount },
          token,
        );
      }
      return flightsApi.cancel(booking.id, {}, token);
    },
    onSuccess: async (updated) => {
      client.setQueryData(['flight-booking', userId, booking.id], updated);
      await client.invalidateQueries({ queryKey: ['flight-bookings', userId] });
      setAccepted('');
    },
  });
  if (!current && !booking.cancellationAvailable) return null;
  return (
    <section className={styles.section}>
      <h2>Cancellation</h2>
      {!current && (
        <>
          <p>Request the current airline charge before deciding whether to cancel.</p>
          <div>
            <Button
              variant="outline"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate('request')}
            >
              Request cancellation quote
            </Button>
          </div>
        </>
      )}
      {current?.status === 'requested' && (
        <p>Our team is checking the airline’s current cancellation charge.</p>
      )}
      {current?.status === 'quoted' && (
        <div className={styles.section}>
          {current.penaltyAmount !== undefined && (
            <p>
              Cancellation charge ·{' '}
              {formatMinorAmount(current.penaltyAmount, booking.quote.price.currency, locale)}
            </p>
          )}
          {current.refundAmount !== undefined && (
            <p>
              Quoted refund ·{' '}
              {formatMinorAmount(current.refundAmount, booking.quote.price.currency, locale)}
            </p>
          )}
          {expiresAt && <p>Quote expires {formatDateTime(expiresAt, locale)}.</p>}
          {expired ? (
            <p>Ask the travel team for a new cancellation quote.</p>
          ) : (
            <>
              <label>
                <input
                  type="checkbox"
                  disabled={!quoteId || !expiresAt || cancel.isPending}
                  checked={Boolean(quoteId && accepted === quoteId)}
                  onChange={(event) => setAccepted(event.target.checked ? (quoteId ?? '') : '')}
                />{' '}
                I accept this charge and request cancellation.
              </label>
              <div>
                <Button
                  disabled={
                    !quoteId ||
                    !expiresAt ||
                    current.penaltyAmount === undefined ||
                    accepted !== quoteId ||
                    cancel.isPending
                  }
                  onClick={() => cancel.mutate('accept')}
                >
                  Accept charge and request cancellation
                </Button>
              </div>
            </>
          )}
        </div>
      )}
      {(current?.status === 'accepted' || current?.status === 'processing') && (
        <p>
          Cancellation requested. Your travel team is checking the final outcome with the airline.
        </p>
      )}
      {current?.status === 'cancelled' && (
        <p>The airline cancellation has been confirmed. Track any refund in the payment details.</p>
      )}
      {current && ['requested', 'quoted'].includes(current.status) && (
        <div>
          <Button
            variant="outline"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate('withdraw')}
          >
            Withdraw cancellation request
          </Button>
        </div>
      )}
      {cancel.error && <FlightError error={cancel.error} />}
    </section>
  );
}
