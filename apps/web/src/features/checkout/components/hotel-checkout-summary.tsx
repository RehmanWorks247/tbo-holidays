'use client';

import { type BookingResponse, formatMinorAmount } from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';

import { returnToHotel } from '@/features/checkout/utils/return-to-hotel';
import { hotelSearchHref } from '@/features/hotel-search/utils/search-params';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { hotelsApi } from '@/services/api/hotels.api';

import { BookingTerms } from './booking-terms';
import { CheckoutHotelDetails, CheckoutStayDetails } from './checkout-hotel-details';
import styles from './checkout-summary.module.css';
import { QuoteExpiry } from './quote-expiry';

export function HotelCheckoutSummary({
  booking,
  returnTo,
}: {
  booking: BookingResponse;
  returnTo?: string;
}) {
  const { locale } = useSitePreferences();
  const [expanded, setExpanded] = useState(false);
  const summaryId = useId();
  const details = useQuery({
    queryKey: ['hotel', booking.hotel.id],
    queryFn: ({ signal }) => hotelsApi.details(booking.hotel.id, signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const hotel =
    details.data?.id === booking.hotel.id && details.data.source !== 'mock'
      ? details.data
      : booking.hotel;
  const country =
    hotel.countryCode && /^[A-Z]{2}$/.test(hotel.countryCode)
      ? new Intl.DisplayNames([locale], { type: 'region' }).of(hotel.countryCode)
      : hotel.countryCode;
  const location = [...new Set([hotel.neighbourhood, hotel.city, country].filter(Boolean))].join(
    ', ',
  );
  const rooms = [...booking.rooms].sort((left, right) => left.roomIndex - right.roomIndex);
  const returnUrl = new URL(returnToHotel(returnTo), 'https://hotel.invalid');
  const matchedReturn = returnUrl.pathname === '/hotels/' + encodeURIComponent(hotel.id);
  const originalDestination = matchedReturn ? returnUrl.searchParams.get('destination') : null;
  const search = {
    destination:
      originalDestination && originalDestination !== hotel.id ? originalDestination : hotel.city,
    rooms: rooms.map(({ adults, childrenAges }) => ({ adults, childrenAges })),
    currency: booking.price.currency,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
  };
  const detailsHref = matchedReturn
    ? returnUrl.pathname + returnUrl.search
    : hotelSearchHref({ ...search, hotelId: hotel.id }, hotel.id);
  const pendingPayment = Boolean(booking.payments?.length);
  const { price } = booking;
  const included = [
    { label: 'Included taxes', amount: price.taxAmount },
    { label: 'Included fees', amount: price.feeAmount },
    { label: 'Discount applied', amount: -price.discountAmount },
  ].filter((line) => line.amount !== 0);
  const propertyCharges = booking.terms?.supplements.filter(
    (item) => item.payment === 'at-property',
  );
  const hasConditions =
    booking.terms || booking.cancellationPolicies?.length || booking.refundable !== undefined;

  return (
    <aside className={styles.rail} lang="en" aria-label="Your booking summary">
      {booking.quoteExpiresAt && !pendingPayment && (
        <QuoteExpiry expiresAt={booking.quoteExpiresAt} />
      )}
      <section className={styles.card}>
        <button
          className={styles.mobileToggle}
          type="button"
          aria-expanded={expanded}
          aria-controls={summaryId}
          onClick={() => setExpanded(!expanded)}
        >
          Your booking
          <strong>{formatMoney(price, locale)}</strong>
          <ChevronDown aria-hidden="true" size={18} />
        </button>
        <div className={styles.contents} data-expanded={expanded} id={summaryId}>
          <h2 className={styles.reference}>
            Booking reference
            <span dir="ltr">{booking.id}</span>
          </h2>
          <CheckoutHotelDetails
            name={booking.hotel.name}
            photo={hotel.images[0]}
            stars={hotel.starRating}
            location={location}
            detailsHref={detailsHref + '#hotel-description'}
            changeHref={pendingPayment ? undefined : hotelSearchHref(search)}
          />
          <CheckoutStayDetails
            rooms={rooms}
            checkIn={booking.checkIn}
            checkOut={booking.checkOut}
            mealType={booking.mealType}
            locale={locale}
          />
          <div className={styles.section}>
            <h3 className={styles.subheading}>Price breakdown</h3>
            <dl className={styles.prices}>
              {included.map(({ label, amount }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{formatMinorAmount(amount, price.currency, locale)}</dd>
                </div>
              ))}
              <div className={styles.total}>
                <dt>Total price</dt>
                <dd>{formatMoney(price, locale)}</dd>
              </div>
              {booking.averagePerTraveller !== undefined && (
                <div className={styles.perPerson}>
                  <dt>Average per person</dt>
                  <dd>{formatMinorAmount(booking.averagePerTraveller, price.currency, locale)}</dd>
                </div>
              )}
            </dl>
            {propertyCharges?.length ? (
              <div className={styles.charges}>
                <h4>Pay at the property</h4>
                <dl className={styles.prices}>
                  {propertyCharges.map((item, index) => (
                    <div key={index}>
                      <dt>
                        {item.description}
                        {item.roomIndex !== undefined && <small>Room {item.roomIndex + 1}</small>}
                      </dt>
                      <dd>{formatMinorAmount(item.amount, item.currency, locale)}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
            {hasConditions && (
              <details className={styles.terms}>
                <summary>
                  Room and cancellation conditions <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <BookingTerms
                  terms={booking.terms}
                  policies={booking.cancellationPolicies}
                  refundable={booking.refundable}
                  mealType={booking.mealType}
                  locale={locale}
                />
              </details>
            )}
            {booking.supplierEnvironment === 'staging' && (
              <small className={styles.testNotice}>TBO staging · Test booking</small>
            )}
          </div>
        </div>
      </section>
    </aside>
  );
}
