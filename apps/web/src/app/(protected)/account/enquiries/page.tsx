import type { Metadata } from 'next';

import { parsePlan } from '@/features/holidays/itinerary';
import { PackageEnquiries } from '@/features/holidays/package-enquiries';

export const metadata: Metadata = { title: 'My package enquiries' };
export default async function EnquiriesPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string | string[] }>;
}) {
  const { plan } = await searchParams;
  const draft = parsePlan(plan);
  return <PackageEnquiries draft={draft} invalid={plan !== undefined && !draft} />;
}
