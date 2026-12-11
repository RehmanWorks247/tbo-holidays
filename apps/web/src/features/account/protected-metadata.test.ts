import { describe, expect, it, vi } from 'vitest';

import { generateMetadata as accountMetadata } from '@/app/(protected)/account/page';
import { generateMetadata as bookingsMetadata } from '@/app/(protected)/bookings/page';
import { generateMetadata as checkoutMetadata } from '@/app/(protected)/checkout/page';
import { metadata as favoritesMetadata } from '@/app/(protected)/favorites/page';
import { pageMessages } from '@/lib/page-messages';
import type { SiteLocale } from '@/lib/site-preferences';

const state = vi.hoisted(() => ({ locale: 'en-US' as SiteLocale }));
vi.mock('@/lib/request-locale', () => ({ getRequestLocale: async () => state.locale }));

describe('private page browser titles', () => {
  it.each(['en-US', 'fr-FR', 'ar-SA'] as const)(
    'uses the active %s page labels for account, trips and checkout',
    async (locale) => {
      state.locale = locale;
      const { app } = pageMessages[locale];
      expect(await accountMetadata()).toMatchObject({
        title: app.accountTitle,
        description: app.accountDescription,
      });
      expect(await bookingsMetadata()).toMatchObject({
        title: app.bookingsTitle,
        description: app.bookingsDescription,
      });
      expect(await checkoutMetadata()).toMatchObject({
        title: app.checkoutTitle,
        description: app.checkoutDescription,
      });
      for (const metadata of await Promise.all([
        accountMetadata(),
        bookingsMetadata(),
        checkoutMetadata(),
      ])) {
        expect(metadata.title).not.toBe(app.pageTitle);
      }
    },
  );
  it('gives the English Saved hotels screen its matching browser title', () => {
    expect(favoritesMetadata.title).toBe('Saved hotels');
  });
});
