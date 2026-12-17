import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { CustomerReviews } from '@/components/shared/customer-reviews';
import { Skeleton } from '@/components/ui/skeleton';
import { HolidayDeal } from '@/features/holidays/holiday-deal';

export const metadata: Metadata = { title: 'Your holiday', robots: { index: false, follow: true } };

export default async function HolidayDealPage({
  params,
}: {
  params: Promise<{ hotelId: string }>;
}) {
  const { hotelId } = await params;
  if (!/^\d{1,16}$/.test(hotelId)) notFound();
  return (
    <>
      <Suspense fallback={<Skeleton className="h-80" />}>
        <HolidayDeal hotelId={hotelId} today={new Date().toISOString().slice(0, 10)} />
      </Suspense>
      <CustomerReviews />
    </>
  );
}
