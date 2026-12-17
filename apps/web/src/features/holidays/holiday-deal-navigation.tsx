import { BedDouble, ChevronLeft, Plane } from 'lucide-react';
import Link from 'next/link';

import { savedHotelsPath, shoppingPreview } from '@/config/env';

import styles from './holiday-deal-navigation.module.css';

export function HolidayDealNavigation({
  resultsHref,
  hotelHref,
  packageHref,
  backLabel = 'Back to holiday results',
}: {
  resultsHref: string;
  backLabel?: string;
} & ({ hotelHref: string; packageHref?: never } | { packageHref: string; hotelHref?: never })) {
  return (
    <nav className={styles.navigation} aria-label="Holiday deal navigation">
      <div className={styles.links}>
        <Link href={resultsHref} aria-label={backLabel}>
          <ChevronLeft size={16} aria-hidden="true" />
          Back to search
        </Link>
        <div>
          {packageHref !== undefined && <a href="#rooms">Room and board</a>}
          <Link href={shoppingPreview ? savedHotelsPath : '/bookings'} prefetch={false}>
            {shoppingPreview ? 'Saved hotels' : 'Manage my booking'}
          </Link>
          <Link href="/help">FAQs &amp; travel information</Link>
        </div>
      </div>
      <div className={styles.products}>
        {packageHref !== undefined ? (
          <>
            <Link href={packageHref} prefetch={false}>
              <Plane size={19} aria-hidden="true" /> Flights + Hotel
            </Link>
            <span aria-current="page">
              <BedDouble size={19} aria-hidden="true" /> Hotels
            </span>
          </>
        ) : (
          <>
            <span aria-current="page">
              <Plane size={19} aria-hidden="true" /> Flights + Hotel
            </span>
            <Link href={hotelHref} prefetch={false}>
              <BedDouble size={19} aria-hidden="true" /> Hotels
            </Link>
          </>
        )}
      </div>
    </nav>
  );
}
