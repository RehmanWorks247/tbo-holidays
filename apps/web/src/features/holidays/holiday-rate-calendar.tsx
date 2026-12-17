'use client';

import {
  formatMinorAmount,
  type HotelRate,
  type HotelSearchRequest,
  type HotelSearchResponse,
} from '@hotel/contracts';
import { type QueryClient, type QueryKey, useQuery } from '@tanstack/react-query';
import { CalendarSearch } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import { lowestRoomRate } from '@/features/hotel-details/utils/detail-search';
import { hotelSearchKey } from '@/features/hotel-search/queries/use-hotel-search';
import { formatDate } from '@/lib/format-date';
import type { SiteLocale } from '@/lib/site-preferences';
import { ApiError } from '@/services/api/api-client';
import { hotelsApi } from '@/services/api/hotels.api';

import styles from './holiday-deal.module.css';
import { CalendarPriceToggle, HolidayDepartureCalendar } from './holiday-departure-calendar';
import { addNights } from './itinerary';

function daysInMonth(month: string, today: string) {
  const last = new Date(month + '-01T12:00:00Z');
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return Array.from(
    { length: last.getUTCDate() },
    (_, i) => month + '-' + String(i + 1).padStart(2, '0'),
  ).filter((date) => date >= today);
}

const MAX_CALENDAR_SEARCHES = 5;
const RATE_FRESHNESS_MS = 30_000;

async function checkRoomRates(
  cache: QueryClient,
  queryKey: QueryKey,
  requests: HotelSearchRequest[],
  signal: AbortSignal,
) {
  const ratesByCheckIn: Record<string, HotelRate[]> = {};
  const pending: HotelSearchRequest[] = [];

  function record(request: HotelSearchRequest, result: HotelSearchResponse) {
    const hotel = result.hotels.find((row) => row.hotel.id === request.hotelId);
    ratesByCheckIn[request.checkIn] = hotel?.rates ?? [];
  }

  function publish() {
    // An interrupted month must resume on return, even if its first dates are fresh.
    cache.setQueryData(queryKey, { ...ratesByCheckIn }, { updatedAt: 0 });
  }

  for (const request of requests) {
    const state = cache.getQueryState<HotelSearchResponse>(hotelSearchKey(request));
    if (
      state?.data &&
      state.status === 'success' &&
      !state.isInvalidated &&
      Date.now() - state.dataUpdatedAt < RATE_FRESHNESS_MS
    )
      record(request, state.data);
    else pending.push(request);
  }
  if (pending.length) publish();

  async function worker() {
    while (pending.length) {
      signal.throwIfAborted();
      const request = pending.shift()!;
      const key = hotelSearchKey(request);
      // The selected stay and the calendar can need the same in-flight search.
      // Leave it running if the selected stay has taken over observation.
      const stop = () => {
        void cache.cancelQueries({ queryKey: key, exact: true, type: 'inactive' });
      };
      signal.addEventListener('abort', stop, { once: true });
      let result: HotelSearchResponse;
      try {
        result = await cache.fetchQuery({
          queryKey: key,
          queryFn: ({ signal }) => hotelsApi.search(request, signal),
          staleTime: RATE_FRESHNESS_MS,
          retry: false,
        });
      } catch (error) {
        signal.throwIfAborted();
        // Stop new searches on service or quota failures. Keep completed dates visible.
        if (
          !(error instanceof ApiError) ||
          [401, 403, 429].includes(error.status) ||
          error.status >= 500
        )
          pending.length = 0;
        continue;
      } finally {
        signal.removeEventListener('abort', stop);
      }
      signal.throwIfAborted();
      record(request, result);
      publish();
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(MAX_CALENDAR_SEARCHES, pending.length) }, worker),
  );
  return ratesByCheckIn;
}

export function HolidayRateCalendar({
  day,
  nights,
  checkIn,
  today,
  selectedRate,
  showPerPerson,
  onPriceBasisChange,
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
  showPerPerson: boolean;
  onPriceBasisChange: (perPerson: boolean) => void;
  selectedChecked: boolean;
  board: string;
  search?: HotelSearchRequest;
  suggested: boolean;
  locale: SiteLocale;
  onSelect: (day: string) => void;
  children?: ReactNode;
}) {
  const [month, setMonth] = useState(day.slice(0, 7));
  const arrivalOffset = (Date.parse(checkIn) - Date.parse(day)) / 86400000;
  const monthDates = daysInMonth(month, today);
  const comparison = useQuery({
    queryKey: ['holiday-month-rates', month, today, search, day, arrivalOffset, nights],
    enabled: Boolean(search && selectedChecked),
    queryFn: ({ client, queryKey, signal }) => {
      const selectedTime = Date.parse(day);
      const distance = (date: string) => Math.abs(Date.parse(date) - selectedTime);
      const requests = search
        ? monthDates
            .filter((date) => date !== day)
            .sort((a, b) => distance(a) - distance(b))
            .map((date) => {
              const arrival = addNights(date, arrivalOffset);
              return { ...search, checkIn: arrival, checkOut: addNights(arrival, nights) };
            })
        : [];
      return checkRoomRates(client, queryKey, requests, signal);
    },
    // Revisit each stay's own freshness window, including interrupted months.
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const known = new Map<string, HotelRate | null>();
  if (selectedChecked) {
    for (const date of monthDates) {
      if (date === day) known.set(date, selectedRate ?? null);
      else {
        const rates = comparison.data?.[addNights(date, arrivalOffset)];
        if (rates) known.set(date, lowestRoomRate(rates, board) ?? null);
      }
    }
  }
  const currency = selectedRate?.price.currency ?? search?.currency;
  const priced = [selectedRate, ...known.values()].filter(
    (rate): rate is HotelRate => !!rate && rate.price.currency === currency,
  );
  const canShowPerPerson =
    priced.length > 0 && priced.every((rate) => rate.averagePerTraveller !== undefined);
  const perPerson = showPerPerson && canShowPerPerson;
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
    !checking &&
    selectedChecked &&
    (comparison.isError || (comparison.isSuccess && known.size < monthDates.length));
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
              `Checked ${knownCount} of ${monthDates.length} dates…`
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
              search ? (
                'Checking your selected stay…'
              ) : (
                'Choose a departure date to compare prices for your stay.'
              )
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
          {!search && children}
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
            !checking &&
            knownCount > 1 &&
            checked.some((option) => option.date === date && option.value === lowest?.value)
          }
          onSelect={onSelect}
        />
        <div className={styles.calendarFooter}>
          {canShowPerPerson && (
            <CalendarPriceToggle perPerson={perPerson} onChange={onPriceBasisChange} />
          )}
          {!checking && lowest && knownCount > 1 && (
            <span className={styles.lowestPriceLegend}>Lowest checked price</span>
          )}
          <p>
            {selectedAmount === undefined
              ? 'Prices depend on availability and will be checked again before booking.'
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
        {search && children}
      </section>
    </div>
  );
}
