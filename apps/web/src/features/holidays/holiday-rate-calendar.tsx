'use client';

import {
  formatMinorAmount,
  type HotelRate,
  type HotelSearchRequest,
  type HotelSearchResponse,
} from '@hotel/contracts';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarSearch } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { hotelSearchKey } from '@/features/hotel-search/queries/use-hotel-search';
import { formatDate } from '@/lib/format-date';
import type { SiteLocale } from '@/lib/site-preferences';
import { ApiError } from '@/services/api/api-client';
import { hotelsApi } from '@/services/api/hotels.api';

import styles from './holiday-deal.module.css';
import { CalendarPriceToggle, HolidayDepartureCalendar } from './holiday-departure-calendar';
import { addNights } from './itinerary';

export function lowestRoomRate(rates: HotelRate[], board: string) {
  return rates.reduce<HotelRate | undefined>((lowest, rate) => {
    if (board && rate.mealType !== board) return lowest;
    return !lowest || rate.price.totalAmount < lowest.price.totalAmount ? rate : lowest;
  }, undefined);
}

function daysInMonth(month: string, today: string) {
  const last = new Date(month + '-01T12:00:00Z');
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return Array.from(
    { length: last.getUTCDate() },
    (_, i) => month + '-' + String(i + 1).padStart(2, '0'),
  ).filter((date) => date >= today);
}

async function checkRoomRates(
  cache: QueryClient,
  requests: HotelSearchRequest[],
  signal: AbortSignal,
) {
  const ratesByCheckIn: Record<string, HotelRate[]> = {};
  const batchSize = 3;
  let stop = false;
  for (let start = 0; start < requests.length && !stop; start += batchSize) {
    signal.throwIfAborted();
    await Promise.all(
      requests.slice(start, start + batchSize).map(async (request) => {
        const key = hotelSearchKey(request);
        const state = cache.getQueryState<HotelSearchResponse>(key);
        try {
          let result = state?.data;
          if (
            !result ||
            !state ||
            state.status !== 'success' ||
            Date.now() - state.dataUpdatedAt >= 30000
          ) {
            result = await hotelsApi.search(request, signal);
            signal.throwIfAborted();
            if (cache.getQueryState(key)?.fetchStatus !== 'fetching')
              cache.setQueryData(key, result);
          }
          const hotel = result.hotels.find((row) => row.hotel.id === request.hotelId);
          ratesByCheckIn[request.checkIn] = hotel?.rates ?? [];
        } catch (error) {
          signal.throwIfAborted();
          // Leave failed dates unchecked. Stop scheduling batches if the service is unavailable.
          if (
            !(error instanceof ApiError) ||
            [401, 403, 429].includes(error.status) ||
            error.status >= 500
          )
            stop = true;
        }
      }),
    );
  }
  return ratesByCheckIn;
}

export function HolidayRateCalendar({
  day,
  nights,
  checkIn,
  today,
  selectedRate,
  selectedChecked,
  board,
  search,
  suggested,
  locale,
  onSelect,
  children,
}: {
  day: string;
  nights: number;
  checkIn: string;
  today: string;
  selectedRate?: HotelRate;
  selectedChecked: boolean;
  board: string;
  search?: HotelSearchRequest;
  suggested: boolean;
  locale: SiteLocale;
  onSelect: (day: string) => void;
  children?: ReactNode;
}) {
  const cache = useQueryClient();
  const [priceBasis, setPriceBasis] = useState<'group' | 'person'>('person');
  const [month, setMonth] = useState(day.slice(0, 7));
  const arrivalOffset = (Date.parse(checkIn) - Date.parse(day)) / 86400000;
  const monthDates = daysInMonth(month, today);
  const requests = search
    ? monthDates
        .filter((date) => date !== day)
        .map((date) => {
          const arrival = addNights(date, arrivalOffset);
          return { ...search, checkIn: arrival, checkOut: addNights(arrival, nights) };
        })
    : [];
  const comparison = useQuery({
    queryKey: ['holiday-month-rates', month, today, search, day, arrivalOffset, nights],
    enabled: Boolean(search && selectedChecked),
    queryFn: ({ signal }) => checkRoomRates(cache, requests, signal),
    staleTime: 30000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  // Publish one completed snapshot. Individual stay searches can warm the room cache independently.
  const known = new Map<string, HotelRate | null>();
  if (selectedChecked && comparison.data) {
    for (const date of monthDates) {
      if (date === day) known.set(date, selectedRate ?? null);
      else {
        const rates = comparison.data[addNights(date, arrivalOffset)];
        if (rates) known.set(date, lowestRoomRate(rates, board) ?? null);
      }
    }
  }
  const currency = selectedRate?.price.currency ?? search?.currency;
  const priced = [...known.values()].filter(
    (rate): rate is HotelRate => !!rate && rate.price.currency === currency,
  );
  const canShowPerPerson =
    priced.length > 0 && priced.every((rate) => rate.averagePerTraveller !== undefined);
  const perPerson = priceBasis === 'person' && canShowPerPerson;
  function amount(rate?: HotelRate | null) {
    if (!rate || rate.price.currency !== currency) return;
    return perPerson ? rate.averagePerTraveller : rate.price.totalAmount;
  }
  const selectedAmount = amount(selectedRate);
  const checked = monthDates.flatMap((date) => {
    const value = amount(known.get(date));
    return value === undefined ? [] : [{ date, value }];
  });
  const lowest = checked.reduce<(typeof checked)[number] | undefined>(
    (best, option) => (!best || option.value < best.value ? option : best),
    undefined,
  );
  const checking = comparison.isFetching;
  const incomplete =
    (selectedChecked && comparison.isSuccess && known.size < monthDates.length) ||
    comparison.isError;
  const knownCount = known.size;
  const unit = perPerson ? ' per person' : ' for your group';
  function money(value: number) {
    return formatMinorAmount(value, currency!, locale);
  }
  function dayNote(date: string) {
    const rate = known.get(date);
    if (rate === null) return 'No rooms';
    const value = amount(rate);
    if (value === undefined) return incomplete ? 'Unchecked' : undefined;
    if (date === day || selectedAmount === undefined) return money(value);
    const delta = value - selectedAmount;
    return (delta < 0 ? '−' : '+') + money(Math.abs(delta));
  }
  const lower = lowest && selectedAmount !== undefined && lowest.value < selectedAmount;
  let heading = 'Compare hotel dates';
  if (checking) heading = 'Checking dates this month';
  else if (lowest && selectedAmount === undefined) heading = 'Rooms available this month';
  else if (lower) heading = 'A lower room price this month';
  else if (lowest && checked.length > 1) heading = 'Lowest checked room price';
  return (
    <div className={styles.dateColumn}>
      <div className={styles.comparison} role="status">
        <CalendarSearch size={28} aria-hidden="true" />
        <div>
          <strong>{heading}</strong>
          <p>
            {checking ? (
              'Loading room prices for the month…'
            ) : lowest && (lower || selectedAmount === undefined) ? (
              <>
                <button type="button" onClick={() => onSelect(lowest.date)}>
                  {formatDate(lowest.date, locale)}
                </button>
                {selectedAmount === undefined
                  ? ' has rooms from ' + money(lowest.value) + unit + '.'
                  : ' saves ' + money(selectedAmount - lowest.value) + unit + ' on the hotel.'}
              </>
            ) : !selectedChecked ? (
              'Check room rates for your stay to compare dates.'
            ) : knownCount === 0 ? (
              'Room prices for this month are unavailable.'
            ) : !lowest ? (
              'No rooms were returned for the dates checked.'
            ) : lowest.date === day && checked.length > 1 ? (
              'Your stay has the lowest room price among the dates checked.'
            ) : (
              'Showing the room prices returned for the checked dates.'
            )}
            {incomplete && (
              <>
                {' '}
                Some dates could not be checked.{' '}
                <button type="button" disabled={checking} onClick={() => void comparison.refetch()}>
                  Try again
                </button>
              </>
            )}
          </p>
        </div>
      </div>
      <section className={styles.calendarPanel} aria-label="Choose your departure date">
        <h2 className={styles.selectedDeparture} aria-live="polite">
          {suggested && 'Suggested departure · '}
          {formatDate(day, locale)} · {nights} {nights === 1 ? 'night' : 'nights'}
          {selectedAmount !== undefined &&
            ' · ' + money(selectedAmount) + (perPerson ? ' pp' : ' total')}
        </h2>
        <HolidayDepartureCalendar
          key={day.slice(0, 7)}
          selected={day}
          initialMonth={day.slice(0, 7)}
          nights={nights}
          checkoutDay={addNights(checkIn, nights)}
          min={today}
          max="9998-12-31"
          locale={locale}
          dayNote={dayNote}
          onMonthChange={setMonth}
          isCheapest={(date) =>
            knownCount > 1 &&
            checked.some((option) => option.date === date && option.value === lowest?.value)
          }
          onSelect={onSelect}
        />
        <div className={styles.calendarFooter}>
          {canShowPerPerson && (
            <CalendarPriceToggle
              perPerson={perPerson}
              onChange={(next) => setPriceBasis(next ? 'person' : 'group')}
            />
          )}
          {lowest && knownCount > 1 && (
            <span className={styles.lowestPriceLegend}>Lowest checked price</span>
          )}
          <p>
            {selectedAmount === undefined
              ? 'Amounts show the whole hotel stay' + unit + '.'
              : 'Amounts compare hotel prices' + unit + ' with your selected date.'}
            {arrivalOffset !== 0 && ' Stays use the arrival day of your selected outbound flight.'}
          </p>
        </div>
        {search && selectedChecked && !incomplete && (
          <button
            type="button"
            className={styles.monthComparison}
            disabled={checking}
            onClick={() => void comparison.refetch()}
          >
            {checking ? 'Checking this month…' : 'Refresh this month'}
          </button>
        )}
        {children}
      </section>
    </div>
  );
}
