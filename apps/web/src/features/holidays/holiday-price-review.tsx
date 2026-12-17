'use client';

import { useAuth } from '@clerk/nextjs';
import {
  type FlightServiceSelection,
  holidayPlanSchema,
  type HolidayReview,
  type HolidayReviewRequest,
} from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { BookingTerms } from '@/features/checkout/components/booking-terms';
import { PriceCheckScreen } from '@/features/checkout/components/price-check-screen';
import { QuoteRoomOptions } from '@/features/checkout/components/quote-room-options';
import { FlightItinerary } from '@/features/flights/flight-itinerary';
import {
  FlightServices,
  quotedSelections,
  requestsGroupBaggage,
  sameSelections,
} from '@/features/flights/flight-services';
import { formatDateTime } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { ApiError, requireSessionToken } from '@/services/api/api-client';
import { holidaysApi } from '@/services/api/holidays.api';

import { requestedReturnFlights } from './holiday-search-draft';
import { RequestHolidayButton } from './request-holiday-button';
import { SaveHolidayButton } from './save-holiday-button';

export function reviewedPlan(review: HolidayReview) {
  const { flight, hotel } = review;
  const names = hotel.terms?.roomNames ?? (hotel.roomName ? [hotel.roomName] : []);
  const extras = flight.services.flatMap(
    ({ category, description, origin, destination, selectedPassengers }) =>
      selectedPassengers?.length
        ? [
            {
              category,
              description,
              origin,
              destination,
              passengers: selectedPassengers.map((index) => index + 1),
            },
          ]
        : [],
  );
  const plan = holidayPlanSchema.safeParse({
    airport: flight.criteria.origin,
    departure: flight.criteria.departureDate,
    ...(hotel.checkIn !== flight.criteria.departureDate ? { firstCheckIn: hotel.checkIn } : {}),
    flexibility: 0,
    rooms: hotel.rooms,
    stops: [
      {
        city: hotel.hotel.city,
        countryCode: hotel.hotel.countryCode,
        hotelId: hotel.hotel.id,
        hotelName: hotel.hotel.name,
        nights: (Date.parse(hotel.checkOut) - Date.parse(hotel.checkIn)) / 86400000,
        ...(names.length ? { requestedRoom: { names, board: hotel.mealType } } : {}),
      },
    ],
    requestedFlights: requestedReturnFlights(flight.segments),
    ...(extras.length ? { requestedFlightExtras: extras } : {}),
    board: 'Any board',
    direct: flight.segments.every((leg) => leg.length === 1),
    transfers: false,
  });
  return plan.success ? plan.data : null;
}

export function HolidayPriceReview({
  selection,
  returnTo,
}: {
  selection: HolidayReviewRequest;
  returnTo: string;
}) {
  const { getToken, userId } = useAuth();
  const { locale } = useSitePreferences();
  const client = useQueryClient();
  const router = useRouter();
  const key = ['holiday-price-review', userId, selection.rateId, selection.offerId];
  const [draft, setDraft] = useState<FlightServiceSelection[]>();
  const review = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      holidaysApi.review(selection, await requireSessionToken(getToken), signal),
    enabled: Boolean(userId),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const quote = review.data;
  const groupBaggage = requestsGroupBaggage(returnTo);
  const priced = quotedSelections(quote?.flight.services ?? []);
  const selections = draft ?? priced;
  const dirty = !sameSelections(selections, priced);
  const update = useMutation({
    mutationFn: async (rateId: string) =>
      holidaysApi.review({ ...selection, rateId, selections }, await requireSessionToken(getToken)),
    onSuccess: (latest, rateId) => {
      client.setQueryData(['holiday-price-review', userId, rateId, selection.offerId], latest);
      if (rateId !== selection.rateId) {
        const deal = new URL(returnTo, window.location.origin);
        deal.searchParams.set('dealRoom', rateId);
        const params = new URLSearchParams({
          rateId,
          offerId: selection.offerId,
          returnTo: deal.pathname + deal.search,
        });
        router.replace('/holidays/review?' + params);
      }
      setDraft(undefined);
    },
  });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!quote) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Date.parse(quote.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [quote]);
  const expired = quote && Date.parse(quote.expiresAt) <= now;
  const plan =
    quote && !expired && !dirty && !update.isPending && !update.isError && reviewedPlan(quote);
  const back = (
    <Link className="font-semibold underline" href={returnTo}>
      Back to your holiday
    </Link>
  );
  if (review.isPending || review.isFetching || update.isPending)
    return <PriceCheckScreen holiday returnTo={returnTo} />;
  if (review.error || !quote)
    return (
      <div className="mx-auto max-w-5xl space-y-4 py-8">
        {back}
        {review.error instanceof ApiError && review.error.code.startsWith('HOLIDAY_') ? (
          <p role="alert">{review.error.message}</p>
        ) : (
          review.error && <RequestError error={review.error} />
        )}
        <Button variant="outline" onClick={() => void review.refetch()}>
          Check again
        </Button>
      </div>
    );
  return (
    <QuoteRoomOptions
      holiday
      key={quote.hotel.id}
      quote={quote.hotel}
      rateId={selection.rateId}
      returnTo={returnTo}
      expiresAt={quote.expiresAt}
      onSelect={(id) => update.mutate(id)}
      disabled={update.isPending}
      summary={
        <>
          <h2 className="text-xl font-semibold">Price for your group</h2>
          {quote.flight.environment === 'staging' && (
            <p className="font-semibold">Supplier test prices</p>
          )}
          <dl className="grid grid-cols-[1fr_auto] gap-2">
            <dt>Hotel stay</dt>
            <dd>{formatMoney(quote.hotel.price, locale)}</dd>
            <dt>Return flights</dt>
            <dd>{formatMoney(quote.flight.price, locale)}</dd>
            <dt className="font-bold">Combined price</dt>
            <dd className="font-bold">{formatMoney(quote, locale)}</dd>
          </dl>
          <p>
            Charges payable at the property are shown in the room conditions. The travel team
            confirms availability and final terms when you enquire.
          </p>
          {expired && <p role="status">This price has expired.</p>}
          {dirty && (
            <p role="status">Recheck both prices to include your selected flight services.</p>
          )}
          {update.error && <RequestError error={update.error} />}
          {expired || dirty || update.isError || update.isPending ? (
            <Button disabled={update.isPending} onClick={() => update.mutate(selection.rateId)}>
              {update.isPending ? 'Rechecking prices…' : 'Recheck hotel and flight prices'}
            </Button>
          ) : (
            <p>Prices valid until {formatDateTime(quote.expiresAt, locale)}.</p>
          )}
          {plan && <RequestHolidayButton plan={plan} label="Request this holiday" />}
          {plan && (
            <p className="text-sm">Review your enquiry before sending. No payment is taken.</p>
          )}
          {plan && <SaveHolidayButton plan={plan} />}
        </>
      }
    >
      <BookingTerms
        terms={quote.hotel.terms}
        mealType={quote.hotel.mealType}
        refundable={quote.hotel.refundable}
        policies={quote.hotel.cancellationPolicies}
        locale={locale}
      />
      <section className="mt-5 space-y-4">
        <h2 className="text-xl font-semibold">Return flights</h2>
        <FlightItinerary legs={quote.flight.segments} locale={locale} />
        {(groupBaggage || quote.flight.services.length > 0) && (
          <FlightServices
            quote={quote.flight}
            groupBaggage={groupBaggage}
            locale={locale}
            selections={selections}
            disabled={update.isPending}
            onChange={setDraft}
          />
        )}
        <details>
          <summary className="cursor-pointer font-semibold">Airline fare conditions</summary>
          <p>
            {quote.flight.refundable
              ? 'Refundable under the airline’s conditions.'
              : 'Non-refundable fare.'}
          </p>
          {quote.flight.fareRules.map((rule, index) => (
            <p className="mt-2" key={index}>
              {rule}
            </p>
          ))}
        </details>
      </section>
    </QuoteRoomOptions>
  );
}
