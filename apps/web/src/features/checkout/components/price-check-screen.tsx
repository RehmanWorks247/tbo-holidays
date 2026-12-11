import { BadgePercent, BedDouble, CalendarCheck, ReceiptText, Users } from 'lucide-react';
import Link from 'next/link';

import styles from './live-checkout.module.css';

export function PriceCheckScreen({
  holiday = false,
  returnTo,
}: {
  holiday?: boolean;
  returnTo: string;
}) {
  return (
    <section className={styles.checking} lang="en" aria-label="Price check">
      <div className={styles.checkPanel}>
        <div className={styles.spinner}>
          <BadgePercent size={32} aria-hidden="true" />
        </div>
        <h1 role="status">
          {holiday ? 'Checking your room and return flights' : 'Checking your hotel price'}
        </h1>
        <div className={styles.track} role="progressbar" aria-label="Checking live prices">
          <span />
        </div>
        <p>We’ll show your current price and terms as soon as the supplier confirms them.</p>
        <div className={styles.facts}>
          <span>
            <BedDouble />
            Room and board
          </span>
          <span>
            <ReceiptText />
            Taxes and property charges
          </span>
          <span>
            <CalendarCheck />
            Cancellation conditions
          </span>
          <span>
            <Users />
            Price for your whole party
          </span>
        </div>
        <Link href={returnTo} className="mt-6 inline-block underline">
          {holiday ? 'Back to your holiday' : 'Back to hotels and room choices'}
        </Link>
      </div>
    </section>
  );
}
