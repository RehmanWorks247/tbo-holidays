import type { BookingRoomResponse } from '@hotel/contracts';
import {
  BedDouble,
  CalendarDays,
  ExternalLink,
  FileText,
  Moon,
  Pencil,
  Star,
  Users,
  Utensils,
} from 'lucide-react';
import Link from 'next/link';

import { HotelPhoto } from '@/features/hotel-details/components/hotel-photo';
import { boardLabel } from '@/features/hotel-details/utils/board-label';
import type { SiteLocale } from '@/lib/site-preferences';

import styles from './checkout-summary.module.css';

export function CheckoutHotelDetails({
  name,
  photo,
  stars,
  location,
  detailsHref,
  changeHref,
  preview = false,
}: {
  name: string;
  photo?: string;
  stars?: number;
  location: string;
  detailsHref: string;
  changeHref?: string;
  preview?: boolean;
}) {
  return (
    <>
      {photo && (
        <HotelPhoto
          src={photo}
          alt={preview ? `Illustrative photograph of ${name}` : name}
          width={520}
          height={274}
          sizes="(max-width: 780px) 100vw, 360px"
          className={styles.cover}
          unoptimized={!photo.startsWith('/images/')}
        />
      )}
      <div className={styles.section}>
        <h3 className={styles.name} lang="und" dir="auto">
          {name}
        </h3>
        {!!stars && (
          <span role="img" className={styles.stars} aria-label={stars + '-star hotel'}>
            {Array.from({ length: Math.floor(stars) }, (_, index) => (
              <Star key={index} size={13} fill="currentColor" aria-hidden="true" />
            ))}
          </span>
        )}
        {location && (
          <p className={styles.location} dir="auto">
            {location}
          </p>
        )}
        <div className={styles.links}>
          <Link
            href={detailsHref}
            target={preview ? undefined : '_blank'}
            rel={preview ? undefined : 'noopener noreferrer'}
          >
            <FileText aria-hidden="true" /> Hotel details
            {!preview && <ExternalLink size={13} aria-label="opens in a new tab" />}
          </Link>
          {changeHref && (
            <Link href={changeHref}>
              <Pencil aria-hidden="true" /> Change hotel
            </Link>
          )}
        </div>
      </div>
    </>
  );
}

function occupancy(adults: number, children: number) {
  const parts = [adults + (adults === 1 ? ' adult' : ' adults')];
  if (children) parts.push(children + (children === 1 ? ' child' : ' children'));
  return parts.join(', ');
}

export function CheckoutStayDetails({
  rooms,
  checkIn,
  checkOut,
  mealType,
  locale,
}: {
  rooms: BookingRoomResponse[];
  checkIn: string;
  checkOut: string;
  mealType?: string;
  locale: SiteLocale;
}) {
  const adults = rooms.reduce((count, room) => count + room.adults, 0);
  const children = rooms.reduce((count, room) => count + room.childrenAges.length, 0);
  const nights = (Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000;
  const date = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
    calendar: 'gregory',
  });

  return (
    <>
      <ul className={styles.facts}>
        <li>
          <CalendarDays aria-hidden="true" />
          <span>
            Check-in: <time dateTime={checkIn}>{date.format(new Date(checkIn))}</time>
          </span>
        </li>
        <li>
          <CalendarDays aria-hidden="true" />
          <span>
            Check-out: <time dateTime={checkOut}>{date.format(new Date(checkOut))}</time>
          </span>
        </li>
        <li>
          <Moon aria-hidden="true" />
          {nights} {nights === 1 ? 'night' : 'nights'}
        </li>
        <li>
          <Users aria-hidden="true" />
          {occupancy(adults, children)}
        </li>
        {mealType && (
          <li>
            <Utensils aria-hidden="true" />
            {boardLabel(mealType)}
          </li>
        )}
      </ul>
      <ul className={styles.rooms}>
        {rooms.map((room) => (
          <li key={room.roomIndex}>
            <BedDouble aria-hidden="true" />
            <div>
              <strong>{rooms.length === 1 ? 'Room' : 'Room ' + (room.roomIndex + 1)}</strong>
              <p>{occupancy(room.adults, room.childrenAges.length)}</p>
              <p lang="und" dir="auto">
                {room.name}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
