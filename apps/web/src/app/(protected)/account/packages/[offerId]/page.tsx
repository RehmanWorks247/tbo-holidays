import { notFound } from 'next/navigation';
import { z } from 'zod';

import { PackageOfferDetails } from '@/features/holidays/package-offers';

export const metadata = { title: 'Your package offer' };
export default async function PackagePage({ params }: { params: Promise<{ offerId: string }> }) {
  const { offerId } = await params;
  if (!z.uuid().safeParse(offerId).success) notFound();
  return <PackageOfferDetails id={offerId} />;
}
