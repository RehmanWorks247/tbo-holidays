import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';

import { SavedHolidayItinerary } from '@/features/holidays/saved-holidays';

export const metadata: Metadata = { title: 'Saved itinerary' };
export default async function SavedItineraryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return <SavedHolidayItinerary id={id} today={new Date().toISOString().slice(0, 10)} />;
}
