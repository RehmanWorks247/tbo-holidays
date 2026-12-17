import { currencyMinorDigits, type FlightOffer, formatMinorAmount } from '@hotel/contracts';

import type { SiteLocale } from '@/lib/site-preferences';

// These are display differences only. Both prices come from the search API.
export function flightDifference(
  offer: FlightOffer,
  reference: FlightOffer | undefined,
  locale: SiteLocale,
  perPerson: boolean,
) {
  if (!reference || reference.price.currency !== offer.price.currency) return;
  const value = perPerson ? offer.averagePerTraveller : offer.price.totalAmount;
  const baseline = perPerson ? reference.averagePerTraveller : reference.price.totalAmount;
  if (value === undefined || baseline === undefined || value === baseline) return;
  const amount = value - baseline;
  const absolute = Math.abs(amount);
  const digits = currencyMinorDigits(offer.price.currency);
  const scale = digits === undefined ? undefined : 10 ** digits;
  const formatted =
    perPerson && scale && absolute % scale === 0
      ? new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: offer.price.currency,
          maximumFractionDigits: 0,
          minimumFractionDigits: 0,
        }).format(absolute / scale)
      : formatMinorAmount(absolute, offer.price.currency, locale);
  return (amount > 0 ? '+' : '−') + formatted;
}
