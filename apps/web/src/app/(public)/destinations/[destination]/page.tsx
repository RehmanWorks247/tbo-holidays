import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { DestinationCatalog } from '@/features/hotel-search/components/destination-catalog';
import { serializeHotelCatalog } from '@/features/hotel-search/utils/search-params';
import { absoluteSiteUrl, readCatalog } from '@/services/api/hotels.server';

type Props = { params: Promise<{ destination: string }>; searchParams: Promise<{ page?: string }> };
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { destination } = await params;
  const { page: rawPage } = await searchParams;
  const page = Math.max(1, Math.min(100000, Math.floor(Number(rawPage) || 1)));
  return {
    title: `Hotels in ${destination}`,
    description: `Explore hotels in ${destination}. Find a place to stay, compare room options and check current prices for your dates.`,
    alternates: {
      canonical: absoluteSiteUrl(
        `/destinations/${encodeURIComponent(destination)}${page > 1 ? `?page=${page}` : ''}`,
      ),
    },
  };
}
export default async function DestinationPage({ params, searchParams }: Props) {
  const { destination } = await params;
  if (!destination.trim() || destination.length > 80) notFound();
  const { page: raw } = await searchParams;
  const page = Math.max(1, Math.min(100000, Math.floor(Number(raw) || 1)));
  const catalog = await readCatalog(
    serializeHotelCatalog({ query: destination, page, pageSize: 20 }),
  );
  if (!catalog || (!catalog.syncing && !catalog.total)) notFound();
  return <DestinationCatalog destination={destination} catalog={catalog} page={page} />;
}
