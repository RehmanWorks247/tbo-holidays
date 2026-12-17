import '@/styles/globals.css';

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

import { PageLanguage } from '@/components/shared/page-language';
import { ThemeProvider } from '@/components/shared/theme-provider';
import { getServerEnvironment } from '@/config/server-env';
import { loadClerkLocale } from '@/features/authentication/clerk-locales';
import { HolidayInspirationProvider } from '@/features/hotel-search/components/holiday-inspiration-provider';
import { VisitorCountryProvider } from '@/features/hotel-search/queries/lead-guest';
import { requestCountry } from '@/features/hotel-search/utils/visitor-country';
import { pageMessages } from '@/lib/page-messages';
import { getRequestLocale } from '@/lib/request-locale';
import { AppProviders } from '@/providers/app-providers';
import { SitePreferencesProvider } from '@/providers/site-preferences-provider';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale();
  const { app } = pageMessages[locale];
  return {
    title: { default: app.pageTitle, template: '%s · Best Holidays' },
    applicationName: 'Best Holidays',
    description: app.pageDescription,
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { authEnabled } = getServerEnvironment();
  const requestHeaders = await headers();
  const nonce = requestHeaders.get('x-nonce') ?? undefined;
  const locale = await getRequestLocale();
  const initialLocalization = authEnabled ? await loadClerkLocale(locale) : undefined;
  return (
    <html
      lang={locale}
      dir={locale === 'ar-SA' || locale === 'he-IL' ? 'rtl' : 'ltr'}
      suppressHydrationWarning
    >
      <body>
        <ThemeProvider nonce={nonce}>
          <SitePreferencesProvider initialLocale={locale}>
            <VisitorCountryProvider country={requestCountry(requestHeaders)}>
              <AppProviders
                authEnabled={authEnabled}
                initialLocalization={initialLocalization}
                nonce={nonce}
              >
                <HolidayInspirationProvider>
                  <PageLanguage />
                  {children}
                </HolidayInspirationProvider>
              </AppProviders>
            </VisitorCountryProvider>
          </SitePreferencesProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
