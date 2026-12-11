import type { Metadata } from 'next';

import { parsePlan } from '@/features/holidays/itinerary';
import { SavedHolidays } from '@/features/holidays/saved-holidays';

export const metadata: Metadata = { title: 'Saved holidays' };
export default async function SavedHolidaysPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string | string[] }>;
}) {
  const { plan } = await searchParams;
  const draft = parsePlan(plan);
  return <SavedHolidays draft={draft} invalid={plan !== undefined && !draft} />;
}
