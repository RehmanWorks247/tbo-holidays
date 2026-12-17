'use client';

import { ArrowRight, BedDouble, Plane, Star, X } from 'lucide-react';
import Link from 'next/link';

import { useSitePreferences } from '@/providers/site-preferences-provider';

import {
  type RecentHotel,
  recentHotelHref,
  removeRecentHotel,
  useRecentHotels,
} from '../queries/recent-hotels';
import styles from './hotel-strip.module.css';
import { HotelStripPhoto } from './hotel-strip-photo';

function RecentCard({ hotel }: { hotel: RecentHotel }) {
  const Icon = hotel.airport ? Plane : BedDouble;
  const { locale } = useSitePreferences();
  const day = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(hotel.checkIn));
  return (
    <article className={styles.card}>
      <Link href={recentHotelHref(hotel)} prefetch={false}>
        <HotelStripPhoto id={hotel.id} supplied={hotel.images}>
          <span>
            <Icon size={16} aria-hidden="true" />
            {hotel.airport ? 'Flight + Hotel' : 'Hotel only'}
          </span>
        </HotelStripPhoto>
        <div className={styles.details}>
          {!!hotel.starRating && (
            <div className={styles.stars} aria-label={hotel.starRating + ' stars'}>
              {Array.from({ length: hotel.starRating }, (_, i) => (
                <Star key={i} aria-hidden="true" size={15} fill="currentColor" />
              ))}
            </div>
          )}
          <h3>{hotel.name}</h3>
          {hotel.city && <p>{hotel.city}</p>}
          <strong>
            {day} · {hotel.nights} {hotel.nights === 1 ? 'night' : 'nights'}
            <ArrowRight size={20} aria-hidden="true" />
          </strong>
        </div>
      </Link>
      <button
        type="button"
        onClick={() => removeRecentHotel(hotel.id)}
        aria-label={'Remove ' + hotel.name + ' from recently viewed'}
      >
        <X aria-hidden="true" size={18} />
      </button>
    </article>
  );
}
export function RecentHotels() {
  const hotels = useRecentHotels();
  if (!hotels.length) return null;
  return (
    <section aria-labelledby="recent-hotels" className={styles.section} lang="en">
      <div className={styles.heading}>
        <h2 id="recent-hotels">Recently viewed hotels</h2>
        <button onClick={() => removeRecentHotel()} type="button">
          Clear all
        </button>
      </div>
      <div className={styles.row}>
        {hotels.map((hotel) => (
          <RecentCard key={hotel.id} hotel={hotel} />
        ))}
      </div>
    </section>
  );
}
