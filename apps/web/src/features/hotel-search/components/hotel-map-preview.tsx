import { Building2, CalendarDays, ChevronRight, PlaneTakeoff, Star, Utensils } from 'lucide-react';
import Link from 'next/link';

import { useSitePreferences } from '@/providers/site-preferences-provider';

import { useHotelPhotos } from '../queries/use-hotel-photos';
import type { MapPlace } from '../utils/hotel-map';
import { HotelImage } from './hotel-image';
import styles from './hotel-map-preview.module.css';

export function HotelPreview({
  hotel,
  holidays,
  live,
}: {
  hotel: MapPlace;
  holidays?: boolean;
  live: boolean;
}) {
  const { locale } = useSitePreferences();
  const {
    container,
    images: [photo],
    loaded,
    reject,
  } = useHotelPhotos(hotel.id, hotel.image ? [hotel.image] : [], live);
  const action = holidays || hotel.price ? 'View deal' : 'View hotel';
  const { reviewScore, reviewCount, address, location } = hotel;
  const place = [location, address !== location && address].filter(Boolean).join(' · ');

  return (
    <Link
      href={hotel.href}
      prefetch={false}
      className={styles.card}
      aria-label={`${action} at ${hotel.name}`}
      aria-live="polite"
      aria-atomic="true"
    >
      <div className={styles.photo} ref={container}>
        {photo ? (
          <HotelImage
            fill
            src={photo}
            alt=""
            sizes="104px"
            unoptimized={!photo.startsWith('/')}
            onLoad={() => loaded(photo)}
            onError={() => reject(photo)}
          />
        ) : (
          <Building2 size={33} aria-hidden="true" />
        )}
      </div>
      <div className={styles.details}>
        {hotel.stars ? (
          <span className={styles.stars} role="img" aria-label={`${hotel.stars} stars`}>
            {Array.from({ length: Math.floor(hotel.stars) }, (_, i) => (
              <Star key={i} size={11} fill="currentColor" aria-hidden="true" />
            ))}
          </span>
        ) : null}
        <h3 dir="auto">{hotel.name}</h3>
        {place && (
          <p className={styles.location} title={place} dir="auto">
            {place}
          </p>
        )}
        {(reviewScore !== undefined || reviewCount !== undefined) && (
          <p className={styles.reviews}>
            {reviewScore !== undefined && (
              <>
                <span className={styles.dots} dir="ltr" aria-hidden="true">
                  {Array.from({ length: 5 }, (_, index) => {
                    const fill = Math.min(100, Math.max(0, (reviewScore / 2 - index) * 100));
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
                <bdi>{reviewScore.toLocaleString(locale)}/10</bdi>
              </>
            )}
            {reviewCount !== undefined && (
              <span dir="ltr">
                {reviewCount.toLocaleString(locale)} {reviewCount === 1 ? 'review' : 'reviews'}
              </span>
            )}
          </p>
        )}
      </div>
      <div className={styles.booking}>
        <div className={styles.stay}>
          {hotel.stay && (
            <p>
              <CalendarDays size={16} aria-hidden="true" />
              <span dir="auto">{hotel.stay}</span>
            </p>
          )}
          {hotel.flightsIncluded ? (
            <p>
              <PlaneTakeoff size={16} aria-hidden="true" />
              <span>Flights included</span>
            </p>
          ) : (
            hotel.board && (
              <p>
                <Utensils size={15} aria-hidden="true" />
                <span dir="auto" title={hotel.board}>
                  {hotel.board}
                </span>
              </p>
            )
          )}
        </div>
        <div className={styles.offer}>
          {hotel.price && (
            <span dir="ltr">
              From{' '}
              <strong>
                <bdi>{hotel.price}</bdi>
              </strong>
            </span>
          )}
          {hotel.hasPropertyCharges && <small>Property charges apply</small>}
          <b>
            {action} <ChevronRight size={16} aria-hidden="true" />
          </b>
        </div>
      </div>
    </Link>
  );
}
