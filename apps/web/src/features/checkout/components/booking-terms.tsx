import { type CancellationPolicy, formatMinorAmount, type HotelRateTerms } from '@hotel/contracts';

import { boardLabel } from '@/features/hotel-details/utils/board-label';
import type { SiteLocale } from '@/lib/site-preferences';

export function BookingTerms({
  terms,
  policies = [],
  refundable,
  mealType,
  locale,
}: {
  terms?: HotelRateTerms;
  policies?: CancellationPolicy[];
  refundable?: boolean;
  mealType?: string;
  locale: SiteLocale;
}) {
  return (
    <section className="space-y-4 rounded-xl border p-5" lang="en" aria-label="Booking conditions">
      <h3 className="text-lg font-semibold">Your room and booking conditions</h3>
      {terms?.roomNames.map((name, index) => (
        <p key={index} className="font-medium" lang="und" dir="auto">
          {name}
        </p>
      ))}
      {mealType ? (
        <p lang="und" dir="auto">
          {boardLabel(mealType)}
        </p>
      ) : null}
      {refundable !== undefined ? (
        <p className="text-sm font-semibold">
          {refundable
            ? 'Refundable subject to the cancellation schedule below'
            : 'Non-refundable rate'}
        </p>
      ) : null}
      {terms?.inclusion ? (
        <p lang="und" dir="auto">
          {terms.inclusion}
        </p>
      ) : null}
      {terms?.withTransfers !== undefined ? (
        <p>
          {terms.withTransfers
            ? 'Transfers included in this rate.'
            : 'Transfers are not included in this rate.'}
        </p>
      ) : null}
      {terms?.amenities.length ? (
        <p lang="und" dir="auto">
          {terms.amenities.join(' · ')}
        </p>
      ) : null}
      {terms?.promotions.map((promotion, index) => (
        <p key={index} lang="und" dir="auto">
          {promotion}
        </p>
      ))}
      {terms?.rateConditions.length ? (
        <ul className="list-disc space-y-2 ps-5">
          {terms.rateConditions.map((condition, index) => (
            <li key={index} lang="und" dir="auto">
              {condition}
            </li>
          ))}
        </ul>
      ) : null}
      {terms?.supplements.length ? (
        <div className="space-y-3">
          <h4 className="font-semibold">Additional charges</h4>
          {terms.supplements.map((item, index) => (
            <p key={index} className="text-sm">
              <strong>
                {item.payment === 'at-property' ? 'Pay at the property' : 'Included in your total'}:{' '}
                {formatMinorAmount(item.amount, item.currency, locale)}
              </strong>
              {item.roomIndex !== undefined ? ` · Room ${item.roomIndex + 1}` : ''}
              <br />
              <span lang="und" dir="auto">
                {item.description}
              </span>
            </p>
          ))}
        </div>
      ) : null}
      {policies.length ? (
        <div className="space-y-3">
          <h4 className="font-semibold">Cancellation schedule</h4>
          <p className="text-sm text-muted-foreground">
            All deadlines are in the property’s local time.
          </p>
          {policies.map((policy, index) => (
            <p key={index} className="text-sm">
              From{' '}
              {new Intl.DateTimeFormat(locale, {
                dateStyle: 'medium',
                timeStyle: 'short',
                timeZone: 'UTC',
              }).format(new Date(`${policy.from}Z`))}
              :{' '}
              <strong>
                {policy.chargeType === 'fixed'
                  ? formatMinorAmount(policy.amount, policy.currency, locale)
                  : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(policy.percentageBasisPoints / 100)}%`}{' '}
                cancellation charge
              </strong>
              {policy.roomIndex !== undefined ? ` · Room ${policy.roomIndex + 1}` : ''}
            </p>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No additional cancellation schedule was provided for this rate. The rate conditions above
          apply.
        </p>
      )}
    </section>
  );
}
