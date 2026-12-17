'use client';

import { ArrowLeft, Hotel, RefreshCw } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { holidayDealResultsParams } from '@/features/holidays/holiday-results-query';
import { useShoppingParams } from '@/lib/use-shopping-params';
import { usePageMessages } from '@/providers/use-page-messages';
import { ApiError } from '@/services/api/api-client';

import { hotelResultsHref } from '../utils/detail-search';

export function isHotelMissing(error: Error) {
  return (
    error instanceof ApiError &&
    (error.status === 404 ||
      error.code === 'HOTEL_NOT_AVAILABLE' ||
      error.code === 'INVALID_HOTEL_ID')
  );
}

export function HotelUnavailable({
  product,
  missing,
  onRetry,
}: {
  product: 'holidays' | 'hotels';
  missing: boolean;
  onRetry?: () => void;
}) {
  const params = useShoppingParams();
  const {
    messages: { app },
    locale,
  } = usePageMessages();
  const resultsHref =
    product === 'holidays'
      ? '/holidays?' + holidayDealResultsParams(params).resultsQuery
      : hotelResultsHref(params);
  return (
    <section className="mx-auto my-10 max-w-lg rounded-2xl border bg-card px-5 py-9 text-center shadow-[var(--shadow-card)] sm:my-20 sm:p-10">
      <div className="mx-auto mb-5 grid size-14 place-items-center rounded-full bg-accent text-primary">
        <Hotel size={28} aria-hidden="true" />
      </div>
      <div role="status" lang="en">
        <h1 className="text-2xl font-bold text-balance">
          {missing ? 'This hotel is no longer available' : 'We can’t load this hotel right now'}
        </h1>
        <p className="mt-3 text-balance text-muted-foreground">
          {missing
            ? 'The link may be out of date. Go back to search to find another place to stay.'
            : 'Please try again in a moment or go back to search to explore other hotels.'}
        </p>
      </div>
      <div className="mt-6 flex flex-wrap justify-center gap-3" lang={locale}>
        <Button asChild>
          <Link href={resultsHref}>
            <ArrowLeft size={17} aria-hidden="true" className="rtl:rotate-180" />
            {app.backToSearch}
          </Link>
        </Button>
        {!missing && (
          <Button variant="outline" onClick={onRetry ?? (() => window.location.reload())}>
            <RefreshCw size={16} aria-hidden="true" />
            {app.tryAgain}
          </Button>
        )}
      </div>
    </section>
  );
}
