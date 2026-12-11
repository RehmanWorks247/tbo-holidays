'use client';

import { type HotelRate, hotelSearchRequestSchema, type QuoteResponse } from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { BedDouble, Clock3, Star } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { HotelPhoto } from '@/features/hotel-details/components/hotel-photo';
import { RoomPhotos } from '@/features/hotel-details/components/hotel-tab-rooms';
import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { useHotelSearch } from '@/features/hotel-search/queries/use-hotel-search';
import { formatDate } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { hotelsApi } from '@/services/api/hotels.api';

import styles from './live-checkout.module.css';

export function CheckoutSteps({ step }: { step: 'Extras' | 'Passengers' | 'Payment' }) {
  return (
    <ol className={styles.steps} aria-label="Checkout steps">
      {(['Extras', 'Passengers', 'Payment'] as const).map((label, i) => (
        <li key={label} aria-current={label === step ? 'step' : undefined}>
          <b>{i + 1}</b>
          {label}
        </li>
      ))}
    </ol>
  );
}

function QuoteExpiry({ expiresAt }: { expiresAt: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
  return (
    <div className={styles.expiry}>
      <Clock3 aria-hidden="true" />
      <span>
        {seconds ? 'This quote expires in ' : 'This quote has expired'}
        {seconds > 0 && (
          <strong>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </strong>
        )}
      </span>
    </div>
  );
}

export function QuoteRoomOptions({
  quote,
  rateId,
  returnTo,
  onSelect,
  disabled = false,
  expiresAt = quote.expiresAt,
  children,
  summary,
  holiday = false,
}: {
  quote: QuoteResponse;
  rateId: string;
  returnTo: string;
  onSelect: (rateId: string) => void;
  disabled?: boolean;
  expiresAt?: string;
  children: ReactNode;
  summary: ReactNode;
  holiday?: boolean;
}) {
  const { locale } = useSitePreferences();
  const params = new URL(returnTo, 'https://hotel.invalid').searchParams;
  const criteria = hotelSearchRequestSchema.safeParse({
    hotelId: quote.hotel.id,
    destination: params.get('destination') || quote.hotel.id,
    rooms: quote.rooms,
    checkIn: quote.checkIn,
    checkOut: quote.checkOut,
    nationality: params.get('dealNationality') || params.get('nationality'),
    currency: quote.price.currency,
    page: 1,
    pageSize: 50,
  }).data;
  const options = useHotelSearch(criteria ?? null);
  const details = useQuery({
    queryKey: ['hotel', quote.hotel.id],
    queryFn: ({ signal }) => hotelsApi.details(quote.hotel.id, signal),
    staleTime: 300000,
    retry: false,
  });
  const hotel = details.data ?? quote.hotel;
  const country =
    hotel.countryCode && /^[A-Z]{2}$/.test(hotel.countryCode)
      ? new Intl.DisplayNames([locale], { type: 'region' }).of(hotel.countryCode)
      : hotel.countryCode;
  const rates =
    options.data?.metadata?.source === 'mock' || options.error || options.isPlaceholderData
      ? []
      : (options.data?.hotels.find(
          (row) => row.hotel.id === hotel.id && row.hotel.source !== 'mock',
        )?.rates ?? []);
  const original = rates.find((rate) => rate.rateId === rateId);
  const selected = {
    ...original,
    rateId,
    price: quote.price,
    roomName: quote.terms?.roomNames.join(' + ') || quote.roomName || 'Selected room',
    mealType: quote.mealType,
    refundable: quote.refundable,
    expiresAt: quote.expiresAt,
  };
  const all = [
    selected,
    ...rates.filter(
      (rate) => rate.rateId !== rateId && rate.price.currency === quote.price.currency,
    ),
  ];
  const boardName = (r: { mealType?: string }) => r.mealType || 'Board unspecified';
  const boards = [...new Set(all.map(boardName))];
  const [board, setBoard] = useState(boardName(selected));
  const [limit, setLimit] = useState(4);
  const activeBoard = boards.includes(board) ? board : boardName(selected);
  const visible = all.filter((rate) => boardName(rate) === activeBoard);
  const guests = quote.rooms.reduce((n, r) => n + r.adults + r.childrenAges.length, 0);
  const nights = (Date.parse(quote.checkOut) - Date.parse(quote.checkIn)) / 86400000;
  function photos(keys: HotelRate['roomTypeKeys']) {
    return [
      ...new Set(
        (keys ?? []).flatMap(
          (key) => details.data?.roomTypes?.find((room) => room.key === key)?.images ?? [],
        ),
      ),
    ];
  }
  return (
    <div className={styles.extras} lang="en">
      {holiday ? (
        <h1 className="mb-5 text-2xl font-bold">Review your flight and hotel</h1>
      ) : (
        <CheckoutSteps step="Extras" />
      )}
      <div className={styles.columns}>
        <div className={styles.panel}>
          <h2>
            <BedDouble size={30} />
            Choose room and board basis
          </h2>
          <div className={styles.boards} role="group" aria-label="Board basis">
            {boards.map((label) => (
              <button
                type="button"
                key={label}
                disabled={disabled}
                aria-pressed={label === activeBoard}
                onClick={() => {
                  setBoard(label);
                  setLimit(4);
                }}
              >
                {boardLabel(label)}
              </button>
            ))}
          </div>
          {quote.rooms.map((room, index) => (
            <h3 className="mb-2 font-bold" key={index}>
              Room {index + 1} ({room.adults} {room.adults === 1 ? 'adult' : 'adults'}
              {room.childrenAges.length
                ? ' · ' +
                  room.childrenAges.length +
                  (room.childrenAges.length === 1 ? ' child' : ' children')
                : ''}
              )
            </h3>
          ))}
          {quote.rooms.length > 1 && <p>Each option covers all {quote.rooms.length} rooms.</p>}
          <div className={styles.choices}>
            {visible.slice(0, limit).map((rate) => {
              const images = photos(rate.roomTypeKeys);
              const current = rate.rateId === rateId;
              return (
                <article
                  key={rate.rateId}
                  className={styles.option}
                  data-selected={current || undefined}
                >
                  <RoomPhotos
                    index={0}
                    roomName={rate.roomName}
                    hotelName={images.length ? undefined : hotel.name}
                    photos={images.length ? images : hotel.images}
                  />
                  <div>
                    <p>{boardLabel(rate.mealType)}</p>
                    <h3>{rate.roomName}</h3>
                    {hotel.facilities.length > 0 && (
                      <details>
                        <summary>Hotel facilities</summary>
                        <p>{hotel.facilities.join(' · ')}</p>
                      </details>
                    )}
                  </div>
                  <div className={styles.rateInfo}>
                    <p>
                      {rate.refundable === undefined
                        ? 'See room conditions'
                        : rate.refundable
                          ? 'Refundable under rate conditions'
                          : 'Non-refundable'}
                    </p>
                    <strong>{formatMoney(rate.price, locale)} total</strong>
                    <button
                      type="button"
                      disabled={disabled || current}
                      aria-pressed={current}
                      onClick={() => onSelect(rate.rateId)}
                    >
                      {current ? 'Selected' : 'Choose this room'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          {visible.length > limit && (
            <button className={styles.textButton} type="button" onClick={() => setLimit(limit + 4)}>
              Show more rooms
            </button>
          )}
          {options.error && (
            <div>
              <RequestError error={options.error} />
              <button className={styles.textButton} onClick={() => void options.refetch()}>
                Retry other rooms
              </button>
            </div>
          )}
          <div className={styles.terms}>{children}</div>
        </div>
        <aside className={styles.rail}>
          <QuoteExpiry expiresAt={expiresAt} />
          <section className={styles.summary}>
            <h2>{holiday ? 'Your holiday' : 'Your hotel stay'}</h2>
            {hotel.images[0] && (
              <HotelPhoto
                className={styles.cover}
                src={hotel.images[0]}
                width={480}
                height={240}
                unoptimized
                alt={hotel.name}
              />
            )}
            <div className={styles.summaryBody}>
              <h3>{hotel.name}</h3>
              {hotel.starRating ? (
                <span aria-label={hotel.starRating + '-star hotel'} className="flex gap-0.5">
                  {Array.from({ length: Math.floor(hotel.starRating) }, (_, index) => (
                    <Star key={index} size={13} fill="currentColor" aria-hidden="true" />
                  ))}
                </span>
              ) : null}
              <p>{[hotel.city, country].filter(Boolean).join(', ')}</p>
              <Link href={returnTo}>
                {holiday ? 'Back to your holiday' : 'Back to hotels and room choices'}
              </Link>
              <dl>
                <dt>Check-in</dt>
                <dd>{formatDate(quote.checkIn, locale)}</dd>
                <dt>Check-out</dt>
                <dd>{formatDate(quote.checkOut, locale)}</dd>
                <dt>Stay</dt>
                <dd>
                  {nights} {nights === 1 ? 'night' : 'nights'} · {guests}{' '}
                  {guests === 1 ? 'guest' : 'guests'}
                </dd>
                <dt>Room</dt>
                <dd>{selected.roomName}</dd>
                {quote.mealType && (
                  <>
                    <dt>Board</dt>
                    <dd>{boardLabel(quote.mealType)}</dd>
                  </>
                )}
              </dl>
              {summary}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
