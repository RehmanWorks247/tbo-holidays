import { holidayReviewRequestSchema } from '@hotel/contracts';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { safeReturnUrl } from '@/features/authentication/auth-redirect';
import { HolidayPriceReview } from '@/features/holidays/holiday-price-review';

export const metadata: Metadata = { title: 'Review your flight and hotel' };

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { rateId, offerId, returnTo } = await searchParams;
  const selection = holidayReviewRequestSchema.safeParse({ rateId, offerId });
  if (!selection.success) notFound();
  const local = safeReturnUrl(returnTo);
  const back =
    /^\/holidays\/[\w-]+(?:\?|$)/.test(local) && !local.startsWith('/holidays/review')
      ? local
      : '/holidays';
  return <HolidayPriceReview key={selection.data.rateId + ':' + selection.data.offerId} selection={selection.data} returnTo={back} />;
}
