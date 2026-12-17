'use client';

import {
  type HotelPreviewStay,
  hotelSearchRequestSchema,
  type HotelSearchResult,
  type MockHotelSearchRequest,
} from '@hotel/contracts';
import { CalendarDays, Check, Heart, PlaneTakeoff, Star, Utensils } from 'lucide-react';
import Link from 'next/link';

import { boardLabel } from '@/features/hotel-details/utils/board-label';
import { hotelResultHref, lowestHotelRate } from '@/features/hotel-search/utils/hotel-map';
import { formatDate } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { usePageMessages } from '@/providers/use-page-messages';

import { useHotelPhotos } from '../queries/use-hotel-photos';
import styles from './hotel-card.module.css';
import { HotelCardGallery } from './hotel-card-gallery';

export function HotelCard({
  result,
  search,
  previewStay,
  priority = false,
  saved = false,
  saving = false,
  onToggleSave,
  comparison,
  holidayQuery,
  dealHref,
}: {
  result: HotelSearchResult;
  search: MockHotelSearchRequest;
  previewStay?: HotelPreviewStay;
  priority?: boolean;
  holidayQuery?: string;
  dealHref?: string;
  saved?: boolean;
  saving?: boolean;
  onToggleSave?: () => void;
  comparison?: { selected: boolean; disabled: boolean; toggle: () => void };
}) {
  const {
    messages: { results: messages },
    locale,
    t,
  } = usePageMessages();
  const { hotel } = result;
  const { container, ...gallery } = useHotelPhotos(hotel.id, hotel.images, hotel.source !== 'mock');
  const lowestRate = lowestHotelRate(result.rates);
  const perTraveller =
    search.filters?.priceBasis === 'per-traveller' ? lowestRate?.averagePerTraveller : undefined;
  const hotelUrl = dealHref ?? hotelResultHref(hotel.id, search, holidayQuery);
  const fullSearch = hotelSearchRequestSchema.safeParse(search);
  const isMock = hotel.source === 'mock';
  const stay = (isMock ? previewStay : undefined) ?? (fullSearch.success ? fullSearch.data : null);
  const sampleDates = isMock && (!search.checkIn || !search.checkOut);
  const sampleGuests = isMock && !search.rooms;
  const nights = stay
    ? Math.round((Date.parse(stay.checkOut) - Date.parse(stay.checkIn)) / 86_400_000)
    : undefined;
  const guests = stay?.rooms.reduce(
    (total, room) => total + room.adults + room.childrenAges.length,
    0,
  );
  const reviewLabel =
    hotel.reviewScore === undefined
      ? undefined
      : hotel.reviewScore >= 9
        ? 'Exceptional'
        : hotel.reviewScore >= 8
          ? 'Excellent'
          : hotel.reviewScore >= 7
            ? 'Very good'
            : undefined;
  const propertySupplements =
    lowestRate?.terms?.supplements.filter((item) => item.payment === 'at-property') ?? [];

  return (
    <article className={styles.card} aria-labelledby={`hotel-${hotel.id}`}>
      <div ref={container} className={styles.gallery} aria-label={`${hotel.name} photos`} lang="en">
        <HotelCardGallery
          name={hotel.name}
          href={hotelUrl}
          gallery={gallery}
          sample={isMock}
          priority={priority}
        />
        {hotel.badges?.[0] ? <span className={styles.photoBadge}>{hotel.badges[0]}</span> : null}
        {onToggleSave && !isMock ? (
          <button
            type="button"
            className={`${styles.saveButton} ${saved ? styles.saved : ''}`}
            aria-label={`${saved ? 'Unsave' : 'Save'} ${hotel.name}`}
            aria-pressed={saved}
            onClick={onToggleSave}
            disabled={saving}
          >
            <Heart size={21} aria-hidden="true" fill={saved ? 'currentColor' : 'none'} />
          </button>
        ) : null}
      </div>
      <div className={styles.information}>
        <div className={styles.heading}>
          <h2
            id={`hotel-${hotel.id}`}
            className={styles.title}
            lang="und"
            dir="auto"
            translate="no"
          >
            <Link prefetch={false} href={hotelUrl}>
              {hotel.name}
            </Link>
          </h2>
          {hotel.starRating ? (
            <span
              className={styles.stars}
              role="img"
              aria-label={t(messages.hotelStars, {
                count: new Intl.NumberFormat(locale).format(hotel.starRating),
              })}
            >
              {Array.from({ length: Math.floor(hotel.starRating) }, (_, index) => (
                <Star key={index} size={10} fill="currentColor" aria-hidden="true" />
              ))}
            </span>
          ) : null}
        </div>
        <p className={styles.location} lang="und" dir="auto" translate="no">
          {[hotel.neighbourhood, hotel.city].filter(Boolean).join(', ') ||
            hotel.address ||
            hotel.countryCode}
        </p>
        {hotel.reviewScore !== undefined ? (
          <div className={styles.review} lang="en">
            <span className={styles.reviewDots} aria-hidden="true">
              {Array.from({ length: 5 }, (_, index) => {
                const fill = Math.min(
                  100,
                  Math.max(0, ((hotel.reviewScore ?? 0) / 2 - index) * 100),
                );
                return (
                  <span
                    key={index}
                    style={{
                      background: `linear-gradient(to right, currentColor ${fill}%, transparent ${fill}%)`,
                    }}
                  />
                );
              })}
            </span>
            <strong>
              {new Intl.NumberFormat(locale, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              }).format(hotel.reviewScore)}
              <span className={styles.reviewScale}>/10</span>
            </strong>
            {reviewLabel && <span className={styles.reviewLabel}>{reviewLabel}</span>}
            {hotel.reviewCount !== undefined ? (
              <small>({new Intl.NumberFormat(locale).format(hotel.reviewCount)} reviews)</small>
            ) : null}
          </div>
        ) : null}
        <div className={styles.offer}>
          <div className={styles.stayDetails}>
            {stay && nights !== undefined ? (
              <p className={styles.stayDates} lang="en">
                <CalendarDays size={16} aria-hidden="true" />
                <span>
                  {sampleDates ? 'Sample stay: ' : ''}
                  {formatDate(stay.checkIn, locale)} ·{' '}
                  {new Intl.NumberFormat(locale).format(nights)} {nights === 1 ? 'night' : 'nights'}
                </span>
              </p>
            ) : null}
            {lowestRate?.mealType ? (
              <p className={styles.boardBasis} lang="und" dir="auto" translate="no">
                <Utensils size={16} aria-hidden="true" />
                <span>{boardLabel(lowestRate.mealType)}</span>
              </p>
            ) : null}
            {holidayQuery && !isMock && (
              <p className={styles.stayDates}>
                <PlaneTakeoff size={16} aria-hidden="true" />
                Check return flights
              </p>
            )}
            {lowestRate ? (
              <>
                <p className={styles.roomName} lang="und" dir="auto" translate="no">
                  {lowestRate.roomName}
                </p>
                <p className={lowestRate.refundable ? styles.refundable : styles.nonRefundable}>
                  {lowestRate.refundable ? <Check size={14} aria-hidden="true" /> : null}
                  {lowestRate.refundable ? messages.refundableRate : messages.nonRefundableRate}
                </p>
              </>
            ) : null}
          </div>
          <div className={styles.pricePanel}>
            {lowestRate ? (
              <>
                <span
                  className={styles.priceLabel}
                  lang={isMock || perTraveller !== undefined ? 'en' : undefined}
                >
                  {perTraveller !== undefined
                    ? isMock
                      ? 'Sample average per traveller from'
                      : 'Average per traveller from'
                    : isMock
                      ? 'Sample stay from'
                      : messages.fullStayFrom}
                </span>
                <p className={styles.price}>
                  {formatMoney(
                    {
                      currency: lowestRate.price.currency,
                      totalAmount: perTraveller ?? lowestRate.price.totalAmount,
                    },
                    locale,
                  )}
                </p>
                {perTraveller !== undefined ? (
                  <p className={styles.priceNote} lang="en">
                    {formatMoney(lowestRate.price, locale)} for the whole stay
                  </p>
                ) : lowestRate.averagePerTraveller !== undefined &&
                  guests !== undefined &&
                  guests > 1 ? (
                  <p className={styles.priceNote} lang="en">
                    {formatMoney(
                      {
                        currency: lowestRate.price.currency,
                        totalAmount: lowestRate.averagePerTraveller,
                      },
                      locale,
                    )}{' '}
                    per person on average
                  </p>
                ) : null}
                {guests !== undefined ? (
                  <p className={styles.priceNote} lang="en">
                    {sampleGuests ? 'Sample: ' : ''}
                    {new Intl.NumberFormat(locale).format(guests)}{' '}
                    {guests === 1 ? 'guest' : 'guests'} · taxes included
                  </p>
                ) : null}
                {propertySupplements.length ? (
                  <p className={styles.supplementNote} lang="en">
                    Additional property charges apply
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        <div className={styles.actions}>
          {comparison ? (
            <label className={styles.compare} lang="en">
              <input
                type="checkbox"
                aria-label={`Compare ${hotel.name}`}
                checked={comparison.selected}
                disabled={comparison.disabled}
                onChange={comparison.toggle}
              />
              Compare
            </label>
          ) : null}
          <Link prefetch={false} href={hotelUrl} className={styles.dealButton}>
            {dealHref
              ? 'View deal'
              : !lowestRate
                ? 'View hotel'
                : locale.startsWith('en')
                  ? 'View deal'
                  : messages.viewRooms}
          </Link>
        </div>
        <p className={styles.priceDisclaimer} lang="en">
          {hotel.source === 'mock'
            ? 'Demo price, reviews & photos · booking unavailable'
            : lowestRate
              ? holidayQuery
                ? 'Hotel price only · Check flights on the deal page'
                : 'Price confirmed at recheck'
              : search.checkIn && search.checkOut
                ? 'Check live prices for your stay'
                : 'Choose dates and guests to check availability and prices'}
        </p>
      </div>
    </article>
  );
}
