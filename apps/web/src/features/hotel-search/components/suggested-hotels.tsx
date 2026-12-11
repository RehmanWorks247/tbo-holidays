'use client';

import { hotelSearchRequestSchema, type MockHotelSearchRequest } from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { CircleX } from 'lucide-react';
import Link from 'next/link';

import { RequestError } from '@/components/shared/request-error';
import { hotelsApi } from '@/services/api/hotels.api';

import { useHotelSearch } from '../queries/use-hotel-search';
import type { useSavedHotels } from '../queries/use-saved-hotels';
import { hotelCatalogRequest, serializeHotelSearch } from '../utils/search-params';
import { HotelCard } from './hotel-card';
import styles from './hotel-results.module.css';

export function SelectedHotelHeading({ removeHref }: { removeHref: string }) {
  return (
    <div className={styles.selectedHeading}>
      <h2>Your selected hotel</h2>
      <Link href={removeHref} aria-label="Remove selected hotel">
        <CircleX size={18} /> Remove
      </Link>
    </div>
  );
}

export function SuggestedHotels({
  search,
  holidayQuery,
  saved,
  allHref,
}: {
  search: MockHotelSearchRequest;
  holidayQuery?: string;
  saved: ReturnType<typeof useSavedHotels>;
  allHref: string;
}) {
  const destinationSearch = { ...search, hotelId: undefined, page: 1, pageSize: 4 };
  const priced = hotelSearchRequestSchema.safeParse(destinationSearch).data;
  const rates = useHotelSearch(priced ?? null);
  const request = hotelCatalogRequest(destinationSearch);
  const catalog = useQuery({
    queryKey: ['hotel-catalog', request],
    queryFn: ({ signal }) => hotelsApi.catalog(request, signal),
    enabled: !priced,
    staleTime: 30_000,
    retry: false,
  });
  const query = priced ? rates : catalog;
  const results = priced
    ? rates.data?.hotels
    : catalog.data?.hotels.map((hotel) => ({ hotel, rates: [] }));
  const suggestions = results?.filter(({ hotel }) => hotel.id !== search.hotelId).slice(0, 3);
  return (
    <section className={styles.suggestions} aria-label="Other suggested hotels">
      <div className={styles.selectedHeading}>
        <h2>Other suggested hotels</h2>
        <Link href={allHref}>View all</Link>
      </div>
      {query.error ? (
        <div>
          <RequestError error={query.error} />
          <button onClick={() => void query.refetch()}>Retry suggestions</button>
        </div>
      ) : !suggestions || query.isPlaceholderData ? (
        <p role="status">Finding other hotels…</p>
      ) : !suggestions.length ? (
        <p>No other hotels matched these criteria.</p>
      ) : (
        suggestions.map((item) => (
          <HotelCard
            key={item.hotel.id}
            result={item}
            search={search}
            dealHref={
              holidayQuery
                ? '/holidays/' + encodeURIComponent(item.hotel.id) + '?' + holidayQuery
                : '/hotels/' +
                  encodeURIComponent(item.hotel.id) +
                  '?' +
                  serializeHotelSearch({ ...search, hotelId: item.hotel.id, page: 1 })
            }
            saved={saved.ids.includes(item.hotel.id)}
            saving={saved.pending}
            onToggleSave={() => saved.toggle(item.hotel.id)}
          />
        ))
      )}
    </section>
  );
}
