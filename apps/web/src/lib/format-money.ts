import { formatMinorAmount, type PriceBreakdown } from '@hotel/contracts';

import type { SiteLocale } from './site-preferences';

export function formatMoney(
  price: Pick<PriceBreakdown, 'currency' | 'totalAmount'>,
  locale: SiteLocale = 'en-US',
) {
  return formatMinorAmount(price.totalAmount, price.currency, locale);
}
