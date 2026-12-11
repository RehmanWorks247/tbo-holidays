'use client';

import type { HotelCatalogResponse } from '@hotel/contracts';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import { HotelCard } from './hotel-card';
import { HotelSearchForm } from './hotel-search-form';

export function DestinationCatalog({
  destination,
  catalog,
  page,
}: {
  destination: string;
  catalog: HotelCatalogResponse;
  page: number;
}) {
  const { currency } = useSitePreferences();
  return (
    <div lang="en" className="space-y-8">
      <nav aria-label="Breadcrumb" className="flex gap-2 text-sm text-muted-foreground">
        <Link href="/">Home</Link>
        <span>/</span>
        <Link href="/destinations">Destinations</Link>
        <span>/</span>
        <span>{destination}</span>
      </nav>
      <div className="rounded-2xl bg-muted p-6 sm:p-10">
        <h1 className="my-4 text-3xl font-bold sm:text-5xl">Hotels in {destination}</h1>
        <p className="mb-6 max-w-2xl text-muted-foreground">
          Explore places to stay, then choose your dates to see live room availability and prices.
        </p>
        <HotelSearchForm initialSearch={{ destination, currency }} />
      </div>
      <div className="space-y-5">
        {catalog.hotels.map((hotel) => (
          <HotelCard
            key={hotel.id}
            result={{ hotel, rates: [] }}
            search={{ destination, currency }}
          />
        ))}
      </div>
      {catalog.syncing ? (
        <p role="status">The catalogue is being refreshed. More hotels may become available.</p>
      ) : null}
      <nav aria-label="Hotel catalogue pages" className="flex items-center justify-center gap-4">
        {page > 1 ? (
          <Button asChild variant="outline">
            <Link href={`?page=${page - 1}`}>Previous</Link>
          </Button>
        ) : null}
        <span>
          Page {page} of {Math.max(1, catalog.totalPages)}
        </span>
        {page < catalog.totalPages ? (
          <Button asChild variant="outline">
            <Link href={`?page=${page + 1}`}>Next</Link>
          </Button>
        ) : null}
      </nav>
    </div>
  );
}
