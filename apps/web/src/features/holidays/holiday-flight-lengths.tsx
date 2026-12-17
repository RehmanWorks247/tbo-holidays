'use client';

import {
  type FlightOffer,
  type FlightSearchRequest,
  holidayFlightParty,
  type RoomOccupancy,
} from '@hotel/contracts';
import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';

import { useExpiredHotelQuote } from '@/features/checkout/utils/hotel-checkout-state';
import type { SiteLocale } from '@/lib/site-preferences';

import { flightDifference } from './flight-difference';
import styles from './holiday-flight-list.module.css';
import { addNights } from './itinerary';
import { createFlightSearchQueue } from './use-holiday-flight-offers';

type LengthProps = {
  selected?: FlightOffer;
  nights: number;
  onChange: (nights: number, origin?: string, returnDate?: string) => void;
  locale: SiteLocale;
  perPerson: boolean;
};

function LengthButton({
  selected,
  nights,
  value,
  onChange,
  locale,
  perPerson,
  criteria,
  queue,
  checkIn,
  enabled,
}: LengthProps & {
  value: number;
  criteria?: FlightSearchRequest;
  checkIn: string;
  enabled: boolean;
  queue: ReturnType<typeof createFlightSearchQueue>;
}) {
  const current = nights === value;
  const noteId = useId();
  const request =
    criteria && !current ? { ...criteria, returnDate: addNights(checkIn, value) } : undefined;
  const result = useQuery({
    queryKey: ['flight-search', request],
    queryFn: request ? ({ client, signal }) => queue.search(request, signal, client) : skipToken,
    enabled: !!request && enabled,
    subscribed: enabled,
    staleTime: 30_000,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const expired = useExpiredHotelQuote(result.data?.expiresAt);
  const match =
    !expired &&
    !result.error &&
    result.data?.offers.find(
      (offer) =>
        offer.segments[0]?.at(-1)?.arrival.slice(0, 10) === checkIn &&
        offer.segments[1]?.[0]?.departure.slice(0, 10) === request?.returnDate &&
        offer.price.currency === selected?.price.currency,
    );
  const unit = perPerson && match && match.averagePerTraveller !== undefined;
  const difference = match && flightDifference(match, selected, locale, !!unit);
  const label = value + (value === 1 ? ' night' : ' nights');
  const note = current
    ? 'Selected'
    : match
      ? difference
        ? difference + (unit ? ' pp' : ' total')
        : 'Same fare'
      : result.isFetching
        ? 'Checking…'
        : result.isSuccess && !expired
          ? 'No match'
          : 'Check fares';
  return (
    <button
      type="button"
      aria-label={label}
      aria-describedby={noteId}
      aria-pressed={current}
      onClick={() => {
        if (!current)
          onChange(
            value,
            match ? request?.origin : undefined,
            match ? request?.returnDate : undefined,
          );
      }}
    >
      <strong>{label}</strong>
      <span id={noteId}>{note}</span>
    </button>
  );
}

// Compare one airport only when the alternatives are visible. The main search
// observes the same query keys when a traveller picks a different return date.
export function HolidayFlightLengths(
  props: LengthProps & {
    rooms: RoomOccupancy[];
    ready: boolean;
  },
) {
  const { selected, nights, rooms, ready } = props;
  const strip = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [queue] = useState(() => createFlightSearchQueue(2));
  useEffect(() => {
    if (!strip.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(strip.current);
    return () => observer.disconnect();
  }, []);
  const outbound = selected?.segments[0];
  const first = outbound?.[0];
  const last = outbound?.at(-1);
  const checkIn = last?.arrival.slice(0, 10) ?? '';
  const criteria: FlightSearchRequest | undefined =
    first && last && selected
      ? {
          origin: first.origin,
          destination: last.destination,
          departureDate: first.departure.slice(0, 10),
          cabinClass: 'economy',
          currency: selected.price.currency,
          ...holidayFlightParty(rooms),
        }
      : undefined;
  const lengths = [...new Set([nights, 5, 6, 7, 8, 14, 3])].slice(0, 6).sort((a, b) => a - b);
  return (
    <div
      ref={strip}
      className={styles.lengths}
      role="group"
      aria-label="Compare lengths of stay"
      title={first && 'Return fare differences from ' + first.origin + ' before hotel costs'}
    >
      {lengths.map((value) => (
        <LengthButton
          key={value}
          {...props}
          value={value}
          criteria={criteria}
          checkIn={checkIn}
          queue={queue}
          enabled={visible && ready}
        />
      ))}
    </div>
  );
}
