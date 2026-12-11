'use client';

import { Building2, CalendarDays, MapPin } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { type BookingView, useBookings } from '@/features/booking/queries/use-bookings';
import { statusLabel } from '@/features/booking/utils/status-label';
import { formatDate } from '@/lib/format-date';
import { formatMoney } from '@/lib/format-money';
import { usePageMessages } from '@/providers/use-page-messages';

import styles from './trips.module.css';

const views: { value: BookingView; label: string }[] = [
  { value: 'all', label: 'All trips' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'current', label: 'Current stays' },
  { value: 'past', label: 'Past trips' },
  { value: 'cancelled', label: 'Cancelled' },
];
export function BookingsList() {
  const {
    messages: { booking: copy },
    locale,
    dir,
  } = usePageMessages();
  const [view, setView] = useState<BookingView>('all');
  const [page, setPage] = useState(1);
  const bookings = useBookings(view, page);
  return (
    <div lang={locale} dir={dir}>
      <div className={styles.tabs} lang="en" aria-label="Filter your trips">
        {views.map((item) => (
          <button
            type="button"
            key={item.value}
            aria-pressed={view === item.value}
            onClick={() => {
              setView(item.value);
              setPage(1);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      {bookings.isPending ? <Skeleton className="h-56 rounded-2xl" /> : null}
      {bookings.error ? <RequestError error={bookings.error} /> : null}
      {bookings.data?.items.length === 0 ? (
        <Card className="grid justify-items-center gap-4 py-16 text-center">
          <CalendarDays className="text-primary" size={40} />
          <h2 className="text-xl font-semibold">{copy.list.emptyTitle}</h2>
          <p className="text-muted-foreground">{copy.list.emptyDescription}</p>
          <Button asChild>
            <Link href="/hotels">{copy.list.findHotel}</Link>
          </Button>
        </Card>
      ) : null}
      <div className={styles.list}>
        {bookings.data?.items.map((booking) => (
          <article key={booking.id} className={styles.trip}>
            <div className={styles.image}>
              {booking.hotel.images[0] ? (
                <Image
                  src={booking.hotel.images[0]}
                  alt={booking.hotel.name}
                  fill
                  sizes="(max-width:550px) 100vw, 230px"
                  unoptimized
                />
              ) : (
                <Building2 size={38} className="text-primary" />
              )}
            </div>
            <div className={styles.body}>
              <div className={styles.statuses}>
                <span
                  className={`${styles.badge} ${booking.bookingStatus === 'BOOKING_CONFIRMED' ? styles.confirmed : ''}`}
                >
                  {booking.supplierSettlementReview ? (
                    <span lang="en">Hotel confirmed · Billing review</span>
                  ) : (
                    statusLabel(booking.bookingStatus, copy.statuses)
                  )}
                </span>
                <span className={styles.badge}>
                  {booking.supplierEnvironment === 'staging' &&
                  booking.paymentStatus === 'PAYMENT_SUCCEEDED' ? (
                    <span lang="en">Test payment received</span>
                  ) : (
                    statusLabel(booking.paymentStatus, copy.statuses)
                  )}
                </span>
              </div>
              <h2>{booking.hotel.name}</h2>
              {booking.hotel.city ? (
                <p className={styles.location}>
                  <MapPin size={16} />
                  {booking.hotel.city}
                </p>
              ) : null}
              <p className={styles.dates}>
                <CalendarDays size={17} />
                {formatDate(booking.checkIn, locale)} – {formatDate(booking.checkOut, locale)}
              </p>
            </div>
            <div className={styles.action}>
              <div>
                <strong>{formatMoney(booking.price, locale)}</strong>
                <small lang="en">Total for your stay</small>
              </div>
              <Button asChild variant="outline">
                <Link href={`/booking/${booking.id}`}>{copy.list.viewBooking}</Link>
              </Button>
            </div>
          </article>
        ))}
      </div>
      {bookings.data && bookings.data.total > bookings.data.pageSize ? (
        <nav className={styles.pagination} aria-label="Booking pages" lang="en">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span>
            Page {page} of {Math.ceil(bookings.data.total / bookings.data.pageSize)}
          </span>
          <button
            type="button"
            disabled={page * bookings.data.pageSize >= bookings.data.total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </nav>
      ) : null}
    </div>
  );
}
