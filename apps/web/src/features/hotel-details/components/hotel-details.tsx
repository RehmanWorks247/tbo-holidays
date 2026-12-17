'use client';

import {
  currencySchema,
  dateOnlySchema,
  type Hotel,
  type HotelRate,
  hotelSearchRequestSchema,
} from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { publicEnvironment } from '@/config/env';
import { HolidayDealNavigation } from '@/features/holidays/holiday-deal-navigation';
import { HolidayHotelCard } from '@/features/holidays/holiday-hotel-card';
import {
  editedHolidayDealParams,
  holidayDealResultsParams,
  holidayResultsHref,
  initialHolidaySearchDraft,
  readHolidayResults,
} from '@/features/holidays/holiday-results-query';
import { addNights } from '@/features/holidays/itinerary';
import { useLeadGuest } from '@/features/hotel-search/queries/lead-guest';
import { useRememberHotel } from '@/features/hotel-search/queries/recent-hotels';
import { useHotelSearch } from '@/features/hotel-search/queries/use-hotel-search';
import { parseHotelSearch } from '@/features/hotel-search/utils/search-params';
import { updateShoppingUrl, useShoppingParams } from '@/lib/use-shopping-params';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { hotelsApi } from '@/services/api/hotels.api';

import { hotelDetailsSearch, hotelResultsHref } from '../utils/detail-search';
import styles from './hotel-details.module.css';
import { HotelStaySummary } from './hotel-stay-summary';
import { HotelTabInformation } from './hotel-tab-information';
import { HotelTabRooms } from './hotel-tab-rooms';
import { type HotelTabStay, HotelTabStayEditor } from './hotel-tab-stay-editor';
import { HotelUnavailable, isHotelMissing } from './hotel-unavailable';

function nightsBetween(start: string, end?: string) {
  if (!end) return;
  const nights = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  if (Number.isInteger(nights) && nights >= 1 && nights <= publicEnvironment.maxStayNights)
    return nights;
}

export function HotelDetails({ hotelId, initialHotel }: { hotelId: string; initialHotel?: Hotel }) {
  const details = useQuery({
    queryKey: ['hotel', hotelId],
    initialData: initialHotel,
    initialDataUpdatedAt:
      initialHotel?.source === 'live' && !initialHotel.roomTypes ? 0 : undefined,
    queryFn: ({ signal }) => hotelsApi.details(hotelId, signal),
    staleTime: 5 * 60_000,
  });
  if (details.error && (!details.data || isHotelMissing(details.error)))
    return (
      <HotelUnavailable
        product="hotels"
        missing={isHotelMissing(details.error)}
        onRetry={() => void details.refetch()}
      />
    );
  if (!details.data) return <Skeleton className="h-96" aria-label="Loading hotel details" />;
  return <HotelStay key={hotelId} hotel={details.data} />;
}

function HotelStay({ hotel }: { hotel: Hotel }) {
  const params = useShoppingParams();
  const { currency, hotelRateCurrency, locale, acceptHotelRateCurrency } = useSitePreferences();
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const hotelPath = '/hotels/' + encodeURIComponent(hotel.id);
  const carried = new URLSearchParams(params.get('fromHolidays') ?? '');
  carried.delete('nationality');
  carried.delete('dealNationality');
  const selectedCurrency = currencySchema.safeParse(params.get('currency')).data ?? currency;
  const returnParams = new URLSearchParams(params);
  returnParams.delete('nationality');
  returnParams.delete('dealNationality');
  if (params.has('fromHolidays')) returnParams.set('fromHolidays', carried.toString());
  const partial = parseHotelSearch(returnParams, 'mock', selectedCurrency);
  const mock = hotel.source === 'mock';
  const { country } = useLeadGuest();
  const guestMarket = mock ? '' : (country ?? '');
  const originalCheckIn = dateOnlySchema.safeParse(params.get('checkIn')).data;
  const checkIn =
    originalCheckIn && originalCheckIn >= today && originalCheckIn < '9999-01-01'
      ? originalCheckIn
      : addNights(today, 1);
  const nights = nightsBetween(checkIn, partial?.checkOut) ?? 1;
  const request = mock
    ? partial
    : (hotelSearchRequestSchema.safeParse({
        destination: partial?.destination || hotel.id,
        hotelId: hotel.id,
        checkIn,
        checkOut: addNights(checkIn, nights),
        rooms: partial?.rooms ?? [{ adults: 2, childrenAges: [] }],
        nationality: guestMarket,
        currency: hotelRateCurrency ?? selectedCurrency,
      }).data ?? null);
  const search = useHotelSearch(hotelDetailsSearch(request, hotel));
  const result = search.data?.hotels.find((row) => row.hotel.id === hotel.id);
  const rates = search.error || search.isPlaceholderData ? [] : (result?.rates ?? []);
  const sample = mock || search.data?.metadata?.source === 'mock';
  const sampleStay = mock ? search.data?.metadata?.previewStay : undefined;
  const stay: HotelTabStay = {
    checkIn: sampleStay?.checkIn ?? checkIn,
    nights: sampleStay
      ? (nightsBetween(sampleStay.checkIn, sampleStay.checkOut) ?? nights)
      : nights,
    rooms: sampleStay?.rooms ??
      request?.rooms ??
      partial?.rooms ?? [{ adults: 2, childrenAges: [] }],
    board: params.get('board') ?? carried.get('dealBoard') ?? '',
  };
  useRememberHotel(hotel, {
    destination: request?.destination || hotel.city || hotel.id,
    checkIn: stay.checkIn,
    nights: stay.nights,
    rooms: stay.rooms,
    currency: request?.currency ?? selectedCurrency,
  });
  const pathFor = (query: URLSearchParams) => hotelPath + (query.size ? '?' + query : '');
  if (!mock && request && (!originalCheckIn || !partial?.checkOut || !partial.rooms)) {
    returnParams.set('hotelId', hotel.id);
    returnParams.set('destination', request.destination ?? hotel.id);
    returnParams.set('checkIn', stay.checkIn);
    returnParams.set('checkOut', addNights(stay.checkIn, stay.nights));
    returnParams.set('rooms', JSON.stringify(stay.rooms));
    returnParams.set('currency', request.currency);
  }
  const returnTo = pathFor(returnParams);
  const boardOptions = [
    ...new Set(rates.flatMap((rate) => (rate.mealType ? [rate.mealType] : []))),
  ];

  function flightQuery(
    next: HotelTabStay,
    refresh: boolean,
    nationality: string,
    rate?: HotelRate,
  ) {
    const base = carried.size
      ? readHolidayResults(holidayDealResultsParams(carried).dealQuery).draft
      : initialHolidaySearchDraft();
    const draft = {
      ...base,
      destination:
        request?.destination ||
        partial?.destination ||
        (mock ? (hotel.city ?? hotel.name) : hotel.id),
      destinationLabel: hotel.city || base.destinationLabel,
      destinationCountryCode: hotel.countryCode || base.destinationCountryCode,
      airport: carried.size ? base.airport : ('ANY' as const),
      checkIn: next.checkIn,
      checkOut: addNights(next.checkIn, next.nights),
      departureMonth: undefined,
      flexibility: 0 as const,
      rooms: next.rooms,
      nights: next.nights,
    };
    let query = carried.size
      ? new URLSearchParams(carried)
      : new URLSearchParams(holidayResultsHref(draft).split('?')[1]);
    if (refresh) query = editedHolidayDealParams(query, draft);
    if (next.board) query.set('dealBoard', next.board);
    else query.delete('dealBoard');
    if (rate) query.set('dealRoom', rate.rateId);
    else if (next.board !== stay.board || nationality !== guestMarket) query.delete('dealRoom');
    query.set('dealCurrency', request?.currency ?? selectedCurrency);
    return query;
  }

  function packageHref(rate?: HotelRate) {
    const query = flightQuery(stay, false, guestMarket, rate);
    if (mock) return '/holidays?' + query;
    return '/holidays/' + encodeURIComponent(hotel.id) + '?' + query;
  }
  function apply(next: HotelTabStay, nationality = guestMarket) {
    const changedStay =
      next.checkIn !== stay.checkIn ||
      next.nights !== stay.nights ||
      JSON.stringify(next.rooms) !== JSON.stringify(stay.rooms);
    const updated = new URLSearchParams(returnParams);
    updated.set('hotelId', hotel.id);
    updated.set(
      'destination',
      partial?.destination || (mock ? (hotel.city ?? hotel.name) : hotel.id),
    );
    updated.set('checkIn', next.checkIn);
    updated.set('checkOut', addNights(next.checkIn, next.nights));
    updated.set('rooms', JSON.stringify(next.rooms));
    updated.set('currency', request?.currency ?? selectedCurrency);
    if (next.board) updated.set('board', next.board);
    else updated.delete('board');
    if (carried.size)
      updated.set('fromHolidays', flightQuery(next, changedStay, nationality).toString());
    updateShoppingUrl(pathFor(updated));
  }
  return (
    <div className={styles.page} data-hotel-results lang="en">
      <div className={styles.inner}>
        <HolidayDealNavigation
          resultsHref={hotelResultsHref(params)}
          packageHref={packageHref()}
          backLabel={carried.size ? 'Back to holiday results' : 'Back to hotel results'}
        />
        <div className={styles.columns}>
          <div className={styles.rail}>
            <HolidayHotelCard hotel={hotel} locale={locale} inlineInformation />
            <HotelTabStayEditor
              {...stay}
              today={today}
              boardOptions={boardOptions}
              onChange={apply}
            />
            {request && !sample && (
              <HotelStaySummary
                key={JSON.stringify([returnTo, guestMarket])}
                initialRateId={carried.get('dealRoom') ?? undefined}
                hotel={hotel}
                stay={stay}
                rates={rates}
                loading={search.isFetching}
                error={search.error}
                returnTo={returnTo}
                onRetry={() => void search.refetch()}
              />
            )}
          </div>
          <HotelTabRooms
            {...stay}
            hotel={hotel}
            rates={rates}
            checkOut={addNights(stay.checkIn, stay.nights)}
            nationality={guestMarket}
            loading={search.isPending && !!request}
            error={search.error}
            isMock={mock || search.data?.metadata?.source === 'mock'}
            onRetry={() => void search.refetch()}
            onNationality={(code) => apply(stay, code)}
            returnTo={returnTo}
            addFlightsHref={packageHref}
            onAcceptCurrency={acceptHotelRateCurrency}
          />
        </div>
      </div>
      <HotelTabInformation hotel={hotel} locale={locale} />
    </div>
  );
}
