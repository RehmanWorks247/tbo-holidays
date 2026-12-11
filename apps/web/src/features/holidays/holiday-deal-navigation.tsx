import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';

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
          <Link href="/bookings" prefetch={false}>
            Manage my booking
          </Link>
          <Link href="/help">FAQs &amp; travel information</Link>
        </div>
      </div>
      <div className={styles.products}>
        {packageHref !== undefined ? (
          <>
            <Link href={packageHref} prefetch={false}>
              Flights + Hotel
            </Link>
            <span aria-current="page">Hotels</span>
          </>
        ) : (
          <>
            <span aria-current="page">Flights + Hotel</span>
            <Link href={hotelHref} prefetch={false}>
              Hotels
            </Link>
          </>
        )}
      </div>
    </nav>
  );
}
