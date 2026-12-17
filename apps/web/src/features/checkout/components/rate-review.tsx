'use client';

import { useAuth } from '@clerk/nextjs';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PriceSummary } from '@/features/booking/components/price-summary';
import { BookingTerms } from '@/features/checkout/components/booking-terms';
import { useExpiredHotelQuote } from '@/features/checkout/utils/hotel-checkout-state';
import { getIdempotencyKey } from '@/features/checkout/utils/idempotency-key';
import { returnToHotel } from '@/features/checkout/utils/return-to-hotel';
import { usePageMessages } from '@/providers/use-page-messages';
import { requireSessionToken } from '@/services/api/api-client';
import { bookingsApi } from '@/services/api/bookings.api';
import { hotelsApi } from '@/services/api/hotels.api';

import { PriceCheckScreen } from './price-check-screen';
import { QuoteRoomOptions } from './quote-room-options';

export function RateReview({
  rateId,
  returnTo,
  autoCheck = false,
}: {
  rateId: string;
  returnTo?: string;
  autoCheck?: boolean;
}) {
  const {
    messages: { booking: copy },
    locale,
    dir,
  } = usePageMessages();
  const [acceptedQuote, setAcceptedQuote] = useState<string>();
  const router = useRouter();
  const { getToken, userId } = useAuth();
  const recheck = useQuery({
    queryKey: ['room-price-review', userId, rateId],
    queryFn: async () => hotelsApi.recheck(rateId, await requireSessionToken(getToken)),
    enabled: autoCheck && Boolean(userId),
    retry: false,
    retryOnMount: false,
    staleTime: Infinity,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });
  const accepted = !!recheck.data && acceptedQuote === recheck.data.id;
  const intent = useMutation({
    mutationFn: async () => {
      if (!accepted || !recheck.data || Date.parse(recheck.data.expiresAt) <= Date.now())
        throw new Error(copy.rate.checkBeforeContinuing);
      return bookingsApi.create(
        {
          quoteId: recheck.data.id,
          idempotencyKey: getIdempotencyKey(`intent:${userId}:${recheck.data.id}`),
        },
        await requireSessionToken(getToken),
      );
    },
    onSuccess: (booking) =>
      router.replace('/checkout?' + new URLSearchParams({ bookingId: booking.id, returnTo: back })),
  });
  const expired = useExpiredHotelQuote(recheck.data?.expiresAt);
  const back = returnToHotel(returnTo);
  if (recheck.isFetching) return <PriceCheckScreen returnTo={back} />;
  const quote = recheck.data;
  if (!quote || recheck.error)
    return (
      <Card className="space-y-4" lang={locale} dir={dir}>
        <Link href={back} className="underline">
          Back to hotels and room choices
        </Link>
        <h1 className="text-xl font-semibold">{copy.rate.title}</h1>
        <p>{copy.rate.description}</p>
        {recheck.error && <RequestError error={recheck.error} />}
        <Button onClick={() => void recheck.refetch()}>{copy.rate.checkPrice}</Button>
      </Card>
    );
  return (
    <QuoteRoomOptions
      key={quote.id}
      quote={quote}
      rateId={rateId}
      returnTo={back}
      disabled={intent.isPending}
      onSelect={(nextId) =>
        router.replace(
          '/checkout?' + new URLSearchParams({ rateId: nextId, returnTo: back, check: '1' }),
        )
      }
      summary={
        <>
          <PriceSummary price={quote.price} />
          <label className="flex items-start gap-3 text-sm leading-6" lang="en">
            <input
              type="checkbox"
              className="mt-1 size-5 shrink-0 accent-primary"
              checked={accepted}
              onChange={(event) => setAcceptedQuote(event.target.checked ? quote.id : undefined)}
              disabled={expired || intent.isPending}
            />
            <span>
              I have reviewed and accept this total, room conditions, cancellation charges, and any
              charges payable at the property.
            </span>
          </label>
          {expired ? (
            <div role="status" className="space-y-3" lang="en">
              <p>
                This quote has expired. Check the latest availability and terms before continuing.
              </p>
              <Button
                variant="outline"
                disabled={recheck.isFetching}
                onClick={() => void recheck.refetch()}
              >
                Check latest price
              </Button>
            </div>
          ) : null}
          <Button
            variant="action"
            disabled={intent.isPending || !accepted || expired}
            onClick={() => intent.mutate()}
          >
            {intent.isPending ? copy.rate.creating : copy.rate.accept}
          </Button>
          {intent.error && <RequestError error={intent.error} />}
        </>
      }
    >
      <BookingTerms
        terms={quote.terms}
        policies={quote.cancellationPolicies}
        refundable={quote.refundable}
        mealType={quote.mealType}
        locale={locale}
      />
    </QuoteRoomOptions>
  );
}
