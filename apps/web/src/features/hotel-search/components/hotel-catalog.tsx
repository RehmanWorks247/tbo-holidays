'use client';

import type { HotelCatalogResponse, MockHotelSearchRequest } from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRef } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Skeleton } from '@/components/ui/skeleton';
import { catalogEmptyTitle } from '@/features/hotel-search/messages/catalog-empty-title';
import {
  hotelCatalogRequest,
  serializeHotelCatalog,
  serializeHotelLink,
} from '@/features/hotel-search/utils/search-params';
import { usePageMessages } from '@/providers/use-page-messages';
import { hotelsApi } from '@/services/api/hotels.api';

import { useDebouncedSearch } from '../queries/use-debounced-search';
import { useSavedHotels } from '../queries/use-saved-hotels';
import { HotelCollection } from './hotel-collection';
import { HotelFilters } from './hotel-filters';
import styles from './hotel-results.module.css';
import { HotelResultsMap } from './hotel-results-map';
import { SelectedHotelHeading, SuggestedHotels } from './suggested-hotels';

export function HotelCatalog({
  search,
  initialCatalog,
}: {
  search: MockHotelSearchRequest;
  initialCatalog?: { query: string; data: HotelCatalogResponse };
}) {
  const saved = useSavedHotels();
  const { locale, messages } = usePageMessages();
  const resultsRef = useRef<HTMLElement>(null);
  const request = hotelCatalogRequest(search);
  const debounced = useDebouncedSearch(search, 'mock');
  const editingName =
    debounced.settling && debounced.request?.filters?.name !== search.filters?.name;
  const allHotels = request.query.trim().length === 0;
  const loadingMessage = allHotels
    ? 'Updating the hotel catalogue.'
    : 'Loading more matching hotels.';
  const catalog = useQuery({
    queryKey: ['hotel-catalog', request],
    enabled: !editingName,
    initialData:
      initialCatalog?.query === serializeHotelCatalog(request) ? initialCatalog.data : undefined,
    queryFn: ({ signal }) => hotelsApi.catalog(request, signal),
    staleTime: 30_000,
    retry: false,
    refetchInterval: (query) => (!query.state.error && query.state.data?.syncing ? 2_500 : false),
  });
  const data = catalog.data;
  const filtered = Boolean(request.name || request.stars);
  const clearHref = `/hotels?${serializeHotelLink({ ...search, filters: undefined, page: 1 })}`;

  const cityHref =
    search.hotelId && search.destination && search.hotelId !== search.destination
      ? '/hotels?' + serializeHotelLink({ ...search, hotelId: undefined, page: 1 })
      : undefined;
  const results = (data?.hotels ?? [])
    .filter((hotel) => !search.hotelId || search.hotelId === hotel.id)
    .map((hotel) => ({ hotel, rates: [] }));
  const catalogFilters = (
    <form
      key={JSON.stringify([request.query, request.name, request.stars])}
      className={styles.catalogFilters}
      aria-label="Filter hotel catalogue"
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const name = String(values.get('name') ?? '').trim();
        const starRatings = values.getAll('stars').map(Number);
        const filters = {
          ...(name ? { name } : {}),
          ...(starRatings.length ? { starRatings } : {}),
        };
        window.history.pushState(
          null,
          '',
          `/hotels?${serializeHotelLink({ ...search, page: 1, filters })}`,
        );
      }}
    >
      <label className={styles.catalogName}>
        Hotel name
        <input
          type="search"
          name="name"
          maxLength={100}
          placeholder="Search by hotel name"
          defaultValue={request.name ?? ''}
        />
      </label>
      <fieldset>
        <legend>Star rating</legend>
        <div>
          {[5, 4, 3, 2, 1].map((rating) => (
            <label key={rating}>
              <input
                type="checkbox"
                name="stars"
                value={rating}
                aria-label={`${rating} star${rating === 1 ? '' : 's'}`}
                defaultChecked={search.filters?.starRatings?.includes(rating)}
              />
              {rating} ★
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit">Apply filters</button>
      {filtered ? (
        <Link
          href={clearHref}
          onClick={(event) => {
            event.preventDefault();
            window.history.pushState(null, '', clearHref);
          }}
        >
          Clear filters
        </Link>
      ) : null}
    </form>
  );
  return (
    <section ref={resultsRef} className={styles.resultsArea} lang="en" aria-label="Hotel catalogue">
      <div className={styles.resultsHeading}>
        <h1>{allHotels ? 'All hotels' : 'Explore hotels'}</h1>
        <HotelResultsMap
          total={search.hotelId ? results.length : (data?.total ?? 0)}
          loading={editingName || catalog.isPending}
          failed={Boolean(catalog.error)}
          renderAreaFilters={(_, area) => (
            <HotelFilters
              mapArea={area}
              mapPrices={Boolean(search.checkIn && search.checkOut)}
              variant="catalog-map"
              idPrefix="catalog-map"
              value={search.filters ?? {}}
              onChange={(filters) => {
                const replace = filters.name !== search.filters?.name;
                window.history[replace ? 'replaceState' : 'pushState'](
                  null,
                  '',
                  `/hotels?${serializeHotelLink({ ...search, filters, page: 1 })}`,
                );
              }}
            />
          )}
          request={{ search, results, catalog: true }}
        />
      </div>
      <div className={styles.resultsContext}>
        <p>
          {allHotels ? 'Discover places to stay around the world.' : 'Browse real hotel details.'}{' '}
          Choose dates and guests above to check room availability and prices.
        </p>
      </div>
      {catalogFilters}
      <p className={styles.catalogStatus} role="status" aria-live="polite">
        {data ? (
          `${new Intl.NumberFormat(locale).format(data.total)} ${data.total === 1 ? 'hotel' : 'hotels'}${data.syncing ? (catalog.error ? ' loaded before loading was interrupted.' : ` loaded so far. ${loadingMessage}`) : ' found'}`
        ) : catalog.isPending ? (
          <span lang={locale}>{messages.app.loading}</span>
        ) : (
          ''
        )}
      </p>
      {saved.error ? <p role="alert">{saved.error}</p> : null}
      {catalog.error ? (
        <div className={styles.error}>
          <RequestError context="hotel-search" error={catalog.error} />
          <button type="button" onClick={() => void catalog.refetch()}>
            Try again
          </button>
        </div>
      ) : null}
      {catalog.isPending || (data?.syncing && !data.hotels.length && !catalog.error) ? (
        <div className={styles.skeletons} aria-label="Loading hotel catalogue" role="status">
          {[1, 2, 3].map((id) => (
            <Skeleton key={id} className="h-64 rounded-xl" />
          ))}
        </div>
      ) : null}
      <div className={styles.hotelList} aria-busy={catalog.isFetching}>
        {cityHref && <SelectedHotelHeading removeHref={cityHref} />}
        <HotelCollection
          key={JSON.stringify([request.query, request.name, request.stars])}
          results={results}
          search={search}
          saved={saved}
        />
        {data && !catalog.error && !data.syncing && !data.hotels.length ? (
          <div className={styles.empty}>
            <SearchX size={42} aria-hidden="true" />
            {data.total > 0 ? (
              <>
                <h2>This page has no hotels</h2>
                <Link href={`/hotels?${serializeHotelLink({ ...search, page: 1 })}`}>
                  View the first page
                </Link>
              </>
            ) : filtered ? (
              <>
                <h2>No hotels match these filters</h2>
                <Link href={clearHref}>Clear filters</Link>
              </>
            ) : allHotels ? (
              <div lang={locale}>
                <h2>{catalogEmptyTitle[locale]}</h2>
                <button type="button" onClick={() => void catalog.refetch()}>
                  {messages.app.tryAgain}
                </button>
              </div>
            ) : (
              <>
                <h2>No hotels match this search</h2>
                <p>Try another country, city or hotel name.</p>
              </>
            )}
          </div>
        ) : null}
      </div>
      {cityHref && <SuggestedHotels allHref={cityHref} search={search} saved={saved} />}
      {data && data.totalPages > 1 && data.page <= data.totalPages ? (
        <nav className={styles.pagination} aria-label="Hotel catalogue pages">
          {data.page > 1 ? (
            <Link
              href={`/hotels?${serializeHotelLink({ ...search, page: data.page - 1 })}`}
              aria-label="Previous page"
            >
              <ArrowLeft size={17} aria-hidden="true" />
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span>
            Page {data.page} of {data.totalPages}
          </span>
          {data.page < data.totalPages ? (
            <Link
              href={`/hotels?${serializeHotelLink({ ...search, page: data.page + 1 })}`}
              aria-label="Next page"
            >
              Next
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </section>
  );
}
