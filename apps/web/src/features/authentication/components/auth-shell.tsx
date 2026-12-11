import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { SiteLogo } from '@/components/shared/site-logo';

import { browsingReturnUrl } from '../auth-redirect';
import styles from './auth-shell.module.css';

export function AuthShell({
  children,
  signUp = false,
  locale = 'en',
  returnUrl = '/hotels',
}: {
  children: ReactNode;
  signUp?: boolean;
  locale?: string;
  returnUrl?: string;
}) {
  return (
    <div className={styles.page} lang={locale}>
      <header className={styles.navigation}>
        <Link href="/" className={styles.brand} aria-label="Best Holidays home">
          <SiteLogo preload />
        </Link>
        <Link href={browsingReturnUrl(returnUrl)} className={styles.back} lang="en">
          <ArrowLeft size={17} aria-hidden="true" /> Back to browsing
        </Link>
      </header>
      <main id="main-content" className={styles.shell}>
        <section
          className={styles.form}
          aria-label={signUp ? 'Create your account' : 'Sign in to your account'}
        >
          {children}
        </section>
      </main>
    </div>
  );
}
