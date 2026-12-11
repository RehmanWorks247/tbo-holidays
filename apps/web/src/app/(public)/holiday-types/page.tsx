import type { Metadata } from 'next';

import { CollectionDirectory } from '@/features/holidays/holiday-collections';
import { absoluteSiteUrl } from '@/services/api/hotels.server';

export const metadata: Metadata = {
  title: 'Holiday types',
  description:
    'Find a city break, solo trip or family holiday, explore last-minute itineraries, and compare hotel prices for your dates.',
  alternates: { canonical: absoluteSiteUrl('/holiday-types') },
};

export default function HolidayTypesPage() {
  return <CollectionDirectory />;
}
