'use client';

import { Clock3 } from 'lucide-react';
import { useEffect, useState } from 'react';

import styles from './live-checkout.module.css';

export function QuoteExpiry({ expiresAt }: { expiresAt: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
  return (
    <div className={styles.expiry} lang="en">
      <Clock3 size={22} aria-hidden="true" />
      <span>
        {seconds ? 'This booking quote expires in' : 'This booking quote has expired'}
        {seconds > 0 && (
          <strong role="timer">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </strong>
        )}
      </span>
    </div>
  );
}
