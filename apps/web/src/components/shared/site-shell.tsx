import type { ReactNode } from 'react';

import { getCustomerInformation } from '@/config/server-env';

import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

/** Public and account routes share chrome; authentication has a separate layout. */
export function SiteShell({ children }: { children: ReactNode }) {
  const { privacyUrl, termsUrl, newsletterUrl } = getCustomerInformation();
  return (
    <>
      <SiteHeader />

      <main id="main-content" className="site-main">
        {children}
      </main>
      <SiteFooter privacyUrl={privacyUrl} termsUrl={termsUrl} newsletterUrl={newsletterUrl} />
    </>
  );
}
