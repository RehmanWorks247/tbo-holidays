'use client';

import { formatMinorAmount, type HolidayEstimateRequest } from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';

import { useExpiredHotelQuote } from '@/features/checkout/utils/hotel-checkout-state';
import { formatMoney } from '@/lib/format-money';
import type { SiteLocale } from '@/lib/site-preferences';
import { ApiError } from '@/services/api/api-client';
import { holidaysApi } from '@/services/api/holidays.api';

import styles from './holiday-deal.module.css';

export function HolidayEstimate({
  selection,
  roomDeadline,
  locale,
  from,
}: {
  selection: HolidayEstimateRequest;
  roomDeadline: string;
  locale: SiteLocale;
  from: boolean;
}) {
  const roomExpired = useExpiredHotelQuote(roomDeadline);
  const estimate = useQuery({
    queryKey: ['holiday-estimate', selection.rateId, selection.offerId],
    queryFn: ({ signal }) => holidaysApi.estimate(selection, signal),
    enabled: !roomExpired,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const expired = useExpiredHotelQuote(estimate.data?.expiresAt);
  if (roomExpired || expired)
    return (
      <p role="status">The holiday estimate has expired. Check current room and flight prices.</p>
    );
  if (estimate.isPending) return <small role="status">Checking the holiday total…</small>;
  if (estimate.error || !estimate.data)
    return (
      <p role="status" className={styles.estimateStatus}>
        A combined estimate is unavailable for these prices.
        {estimate.error instanceof ApiError &&
          (estimate.error.status >= 500 || estimate.error.status === 429) && (
            <>
              {' '}
              <button
                type="button"
                className={styles.textButton}
                disabled={estimate.isFetching}
                onClick={() => void estimate.refetch()}
              >
                Try again
              </button>
            </>
          )}
      </p>
    );
  return (
    <dl className={styles.estimate} aria-label="Estimated holiday price" aria-live="polite">
      <dt>Total price{from && ' from'}</dt>
      <dd>{formatMoney(estimate.data, locale)}</dd>
      <dt>Price per person{from && ' from'}</dt>
      <dd>
        {formatMinorAmount(estimate.data.averagePerTraveller, estimate.data.currency, locale)}
      </dd>
    </dl>
  );
}
