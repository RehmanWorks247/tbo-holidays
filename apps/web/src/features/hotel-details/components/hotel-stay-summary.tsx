'use client';

import { formatMinorAmount, type Hotel, type HotelRate } from '@hotel/contracts';
import { BedDouble, CalendarDays, Users } from 'lucide-react';
import { useState } from 'react';

import { publicEnvironment } from '@/config/env';
import styles from '@/features/holidays/holiday-deal.module.css';
import { addNights } from '@/features/holidays/itinerary';
import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { lowestRoomRate } from '@/features/hotel-details/utils/detail-search';
import { formatDate } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import { RoomCheckoutAction } from './hotel-tab-rooms';
import type { HotelTabStay } from './hotel-tab-stay-editor';

export function HotelStaySummary({
  hotel,
  stay,
  rates,
  loading,
  error,
  returnTo,
  onRetry,
  initialRateId,
}: {
  initialRateId?: string;
  hotel: Hotel;
  stay: HotelTabStay;
  rates: HotelRate[];
  loading: boolean;
  error?: Error | null;
  returnTo: string;
  onRetry: () => void;
}) {
  const { locale } = useSitePreferences();
  const [chosen, setChosen] = useState(initialRateId ?? '');
  const options = rates.filter((rate) => !stay.board || rate.mealType === stay.board);
  const rate = chosen
    ? options.find((option) => option.rateId === chosen)
    : lowestRoomRate(options, '');
  const guests = stay.rooms.reduce((sum, room) => sum + room.adults + room.childrenAges.length, 0);
  const charges =
    rate?.terms?.supplements.filter((charge) => charge.payment === 'at-property') ?? [];
  return (
    <aside className={styles.summary} aria-label="Your hotel stay">
      <h2>Your hotel stay</h2>
      <div className={styles.summaryBody}>
        <h3 lang="und" dir="auto">
          {hotel.name}
        </h3>
        <p className={styles.fact}>
          <CalendarDays size={17} />
          {formatDate(stay.checkIn, locale)} –{' '}
          {formatDate(addNights(stay.checkIn, stay.nights), locale)}
        </p>
        <p className={styles.fact}>
          <Users size={17} />
          {stay.nights} {stay.nights === 1 ? 'night' : 'nights'} · {guests}{' '}
          {guests === 1 ? 'guest' : 'guests'} · {stay.rooms.length}{' '}
          {stay.rooms.length === 1 ? 'room' : 'rooms'}
        </p>
        <div className={styles.summaryBlock}>
          {options.length ? (
            <label className={styles.roomPicker}>
              Room and board
              <select
                value={rate?.rateId ?? ''}
                onChange={(event) => setChosen(event.target.value)}
              >
                {!rate && (
                  <option value="" disabled>
                    Choose a current room rate
                  </option>
                )}
                {options.map((option) => (
                  <option key={option.rateId} value={option.rateId}>
                    {[
                      option.terms?.roomNames.join(' + ') || option.roomName,
                      boardLabel(option.mealType),
                      option.refundable ? 'Refundable' : 'Non-refundable',
                      formatMoney(option.price, locale),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p role="status">
              {loading
                ? 'Checking room prices…'
                : error
                  ? 'Room prices could not be checked.'
                  : 'No matching room rates for this stay.'}
            </p>
          )}
          <a href="#rooms" className={styles.fact}>
            <BedDouble size={17} />
            View room details and conditions
          </a>
        </div>
        {rate && (
          <>
            <section className={styles.breakdown} aria-label="Price breakdown">
              <h4>Price breakdown</h4>
              <dl className={styles.estimate}>
                <dt>Stay total</dt>
                <dd>{formatMoney(rate.price, locale)}</dd>
                {rate.averagePerTraveller !== undefined && (
                  <>
                    <dt>Average per person</dt>
                    <dd>
                      {formatMinorAmount(rate.averagePerTraveller, rate.price.currency, locale)}
                    </dd>
                  </>
                )}
              </dl>
            </section>
            {charges.map((charge, index) => (
              <p key={index} className={styles.propertyCharge}>
                {charge.description} · Pay at the property{' '}
                <strong>{formatMinorAmount(charge.amount, charge.currency, locale)}</strong>
              </p>
            ))}
            {publicEnvironment.hotelSupplierEnvironment === 'staging' && (
              <small>TBO staging rate · For testing only</small>
            )}
            <RoomCheckoutAction rate={rate} returnTo={returnTo} isMock={false} onRetry={onRetry} />
          </>
        )}
      </div>
    </aside>
  );
}
