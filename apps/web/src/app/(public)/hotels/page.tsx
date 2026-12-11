import type { Metadata } from 'next';
import { Suspense } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { HotelResults } from '@/features/hotel-search/components/hotel-results';
import {
  hotelCatalogRequest,
  parseHotelSearch,
  serializeHotelCatalog,
} from '@/features/hotel-search/utils/search-params';
import { absoluteSiteUrl, readCatalog, readDestinations } from '@/services/api/hotels.server';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const params = await searchParams;
  const filtered = Object.keys(params).some((key) => key !== 'page');
  const page = Math.max(1, Math.min(100000, Math.floor(Number(params.page) || 1)));
  return {
    title: 'Find your next favourite hotel',
    description:
      'Explore hotels around the world, save your favourites and check live room availability for your next stay.',
    alternates: {
      canonical: absoluteSiteUrl(page > 1 && !filtered ? `/hotels?page=${page}` : '/hotels'),
    },
    robots: filtered ? { index: false, follow: true } : undefined,
  };
}
export default async function HotelsPage({ searchParams }: Props) {
  const params = await searchParams;
  const singleParams = {
    get: (key: string) => (typeof params[key] === 'string' ? params[key] : null),
  };
  const search = parseHotelSearch(singleParams, 'mock');
  let initialCatalog;
  let initialDestinations;
  let unavailable = false;
  if (search && !params.checkIn && !params.checkOut) {
    try {
      initialDestinations = (await readDestinations()) ?? undefined;
      if (initialDestinations?.source !== 'mock') {
        const query = serializeHotelCatalog(hotelCatalogRequest(search));
        const data = await readCatalog(query);
        if (data) initialCatalog = { query, data };
      }
    } catch {
      unavailable = true;
    }
  }
  return (
    <>
      <div className="mx-auto max-w-7xl px-4">
        {unavailable ? (
          <p role="status" className="py-3 text-sm text-muted-foreground">
            Hotel information is temporarily unavailable. The search below will try again.
          </p>
        ) : null}
      </div>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <HotelResults initialCatalog={initialCatalog} initialDestinations={initialDestinations} />
      </Suspense>
    </>
  );
}
