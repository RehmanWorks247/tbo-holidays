'use client';

import type { HotelDestinationsResponse } from '@hotel/contracts';
import { ArrowRight, MapPin } from 'lucide-react';
import Link from 'next/link';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useHotelDestinations } from '@/features/hotel-search/queries/use-hotel-destinations';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import { HotelSearchForm } from './hotel-search-form';

export function DestinationDirectory({ initialData }: { initialData?: HotelDestinationsResponse }) {
  const destinations = useHotelDestinations(initialData);
  const { currency } = useSitePreferences();
  return (
    <div className="space-y-10" lang="en">
      <header className="space-y-4 rounded-2xl border bg-card p-6 sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-widest text-primary">
          Find your next stay
        </p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">Explore destinations</h1>
        <p className="max-w-2xl leading-7 text-muted-foreground">
          Search a country, city or hotel to explore places to stay. Add dates and guests when
          you’re ready to check current room availability and prices.
        </p>
        <HotelSearchForm />
      </header>
      <section className="space-y-5" aria-labelledby="destinations-heading">
        <h2 id="destinations-heading" className="text-2xl font-semibold">
          Places to start
        </h2>
        <p className="text-muted-foreground">
          A selection from our hotel directory. Use the search above to find more destinations.
        </p>
        {destinations.data?.source === 'mock' ? (
          <p role="note">Sample destinations from the hotel preview. Booking is unavailable.</p>
        ) : null}
        {destinations.isPending ? (
          <Skeleton className="h-40" aria-label="Loading destinations" />
        ) : null}
        {destinations.error ? (
          <div className="space-y-3">
            <RequestError error={destinations.error} />
            <Button variant="outline" onClick={() => void destinations.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}
        {destinations.data?.destinations.length === 0 ? (
          <div className="rounded-2xl border bg-card p-8">
            <h3 className="text-lg font-semibold">No destinations to display</h3>
            <p className="mt-2 text-muted-foreground">
              You can still search the hotel catalogue by hotel name.
            </p>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {destinations.data?.destinations.map((destination) => (
            <Link
              key={destination.id}
              href={`/hotels?${new URLSearchParams({ destination: destination.id, currency })}`}
              className="flex items-center gap-4 rounded-xl border bg-card p-5 transition-colors hover:border-primary hover:bg-muted"
            >
              <MapPin className="shrink-0 text-primary" size={22} aria-hidden="true" />
              <span className="flex-1">
                <strong className="block">{destination.name}</strong>
                <span className="text-sm text-muted-foreground">{destination.countryCode}</span>
              </span>
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
      <Button asChild variant="outline">
        <Link href="/hotels">Browse all hotels</Link>
      </Button>
    </div>
  );
}
