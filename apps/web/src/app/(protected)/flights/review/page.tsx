import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';

import { safeReturnUrl } from '@/features/authentication/auth-redirect';
import { FlightReview } from '@/features/flights/flight-review';

export const metadata: Metadata = { title: 'Review your flight' };
export default async function FlightReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ offerId?: string; returnTo?: string }>;
}) {
  const params = await searchParams;
  const offer = z.uuid().safeParse(params.offerId);
  if (!offer.success) notFound();
  const local = safeReturnUrl(params.returnTo);
  return (
    <FlightReview
      key={offer.data}
      offerId={offer.data}
      returnTo={/^\/(?:flights|holidays(?:\/\d{1,16})?)(?:\?|$)/.test(local) ? local : '/flights'}
    />
  );
}
