import type { Metadata } from 'next';

import { DestinationDirectory } from '@/features/hotel-search/components/destination-directory';
import { absoluteSiteUrl, readDestinations } from '@/services/api/hotels.server';

export const metadata: Metadata = {
  title: 'Explore destinations',
  description:
    'Find hotels by country, city or destination and check current availability for your stay.',
  alternates: { canonical: absoluteSiteUrl('/destinations') },
};

export default async function DestinationsPage() {
  // The client presents a retryable error if the directory cannot be loaded.
  const destinations = await readDestinations().catch(() => null);
  return <DestinationDirectory initialData={destinations ?? undefined} />;
}
