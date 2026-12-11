'use client';

import type { MockHotelSearchRequest } from '@hotel/contracts';
import Link from 'next/link';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { serializeHotelSearch } from '@/features/hotel-search/utils/search-params';
import { replaceCurrencyInUrl } from '@/lib/site-preferences';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';

export function HotelSearchError({
  error,
  request,
  retry,
}: {
  error: Error;
  request: MockHotelSearchRequest | null;
  retry?: () => void;
}) {
  const { acceptHotelRateCurrency } = useSitePreferences();
  const currency = error instanceof ApiError ? error.availableCurrency : undefined;
  if (request && currency && currency !== request.currency) {
    return (
      <div role="alert" lang="en" className="space-y-3">
        <p>The hotel supplier returned room prices in {currency} for this stay.</p>
        <Button
          variant="outline"
          onClick={() => {
            const url =
              window.location.pathname + '?' + serializeHotelSearch(request) + window.location.hash;
            window.history.replaceState(null, '', replaceCurrencyInUrl(url, currency));
            acceptHotelRateCurrency(currency);
          }}
        >
          Show room rates in {currency}
        </Button>
      </div>
    );
  }
  if (error instanceof ApiError && error.code === 'SUPPLIER_CURRENCY_MISMATCH' && request) {
    return (
      <div role="alert" lang="en" className="space-y-2">
        <p>
          Room rates for this stay are unavailable in {request.currency}. Try another hotel or{' '}
          <Link className="underline" href="/help">
            get help
          </Link>
          .
        </p>
        {error.requestId ? <p>Search reference: {error.requestId}</p> : null}
      </div>
    );
  }
  return (
    <>
      <RequestError error={error} />
      {retry ? (
        <button onClick={retry} lang="en">
          Try again
        </button>
      ) : null}
    </>
  );
}
