'use client';

import {
  dateOnlySchema,
  type Hotel,
  type HotelResultsFilters,
  hotelResultsFiltersSchema,
  type HotelSort,
  type MockHotelSearchRequest,
} from '@hotel/contracts';
import { useQuery } from '@tanstack/react-query';
import { endOfMonth, format, parseISO } from 'date-fns';
import { SearchX, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Skeleton } from '@/components/ui/skeleton';
import { shoppingPreview } from '@/config/env';
import { HotelCard } from '@/features/hotel-search/components/hotel-card';
import { HotelFilters } from '@/features/hotel-search/components/hotel-filters';
import { HotelResultsMap } from '@/features/hotel-search/components/hotel-results-map';
import { LivePriceCheck } from '@/features/hotel-search/components/live-price-check';
import {
  SelectedHotelHeading,
  SuggestedHotels,
} from '@/features/hotel-search/components/suggested-hotels';
import { useLeadGuest } from '@/features/hotel-search/queries/lead-guest';
import { useDebouncedSearch } from '@/features/hotel-search/queries/use-debounced-search';
import { useHotelSearch } from '@/features/hotel-search/queries/use-hotel-search';
import { useSavedHotels } from '@/features/hotel-search/queries/use-saved-hotels';
import type { MapAreaResults } from '@/features/hotel-search/utils/hotel-map';
import { hotelCatalogRequest, searchStayOnly } from '@/features/hotel-search/utils/search-params';
import { updateShoppingUrl, useShoppingParams } from '@/lib/use-shopping-params';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';
import { hotelsApi } from '@/services/api/hotels.api';

import styles from './holiday-results.module.css';
import {
  holidayEnquiryHref,
  holidayResultsHref,
  type HolidaySearchDraft,
  type HolidaySort,
} from './holiday-search-draft';
import { addNights } from './itinerary';

const hotelSorts: Record<HolidaySort, HotelSort> = {
  POPULAR: 'recommended',
  PRICE_ASC: 'price-asc',
  PRICE_DESC: 'price-desc',
  RATING: 'rating',
};

function readFilters(value: string | null): HotelResultsFilters {
  if (!value || value.length > 4000) return {};
  try {
    return hotelResultsFiltersSchema.safeParse(JSON.parse(value)).data ?? {};
  } catch {
    return {};
  }
}

function CatalogFilters({
  filters,
  change,
}: {
  filters: HotelResultsFilters;
  change: (next: HotelResultsFilters) => void;
}) {
  const selected = filters.starRatings ?? [];
  return (
    <div className={styles.catalogFilters}>
      <fieldset>
        <legend>Star rating</legend>
        {[5, 4, 3, 2, 1].map((rating) => (
          <label key={rating}>
            <input
              type="checkbox"
              checked={selected.includes(rating)}
              onChange={() =>
                change({
                  ...filters,
                  starRatings: selected.includes(rating)
                    ? selected.filter((item) => item !== rating)
                    : [...selected, rating],
                })
              }
            />{' '}
            {rating}-star hotel
          </label>
        ))}
      </fieldset>
      <label>
        Hotel name
        <input
          type="search"
          value={filters.name ?? ''}
          maxLength={100}
          onChange={(event) => change({ ...filters, name: event.target.value || undefined })}
        />
      </label>
    </div>
  );
}

export function HolidayHotelResults({
  draft,
  sort,
  page,
  today,
  source,
}: {
  draft: HolidaySearchDraft;
  sort: HolidaySort;
  page: number;
  today: string;
  source: 'live' | 'mock';
}) {
  const params = useShoppingParams();
  const filters = readFilters(params.get('filters'));
  const { country } = useLeadGuest();
  const nationality = source === 'mock' ? undefined : country;
  const { currency, hotelRateCurrency, acceptHotelRateCurrency, locale } = useSitePreferences();
  const saved = useSavedHotels();
  const [openFilters, setOpenFilters] = useState(false);
  const isMock = source === 'mock';
  const first = draft.departureMonth
    ? draft.departureMonth + '-01'
    : draft.checkIn
      ? addNights(draft.checkIn, -draft.flexibility)
      : today;
  const earliest = first < today ? today : first;
  const latest = draft.departureMonth
    ? format(endOfMonth(parseISO(first)), 'yyyy-MM-dd')
    : draft.checkIn
      ? addNights(draft.checkIn, draft.flexibility)
      : '9998-12-31';
  const comparison = dateOnlySchema.safeParse(params.get('stayDate'));
  const checkIn =
    comparison.success && comparison.data >= earliest && comparison.data <= latest
      ? comparison.data
      : draft.checkIn;
  const checkOut = checkIn ? addNights(checkIn, draft.nights) : '';
  const exactStay = Boolean(draft.destination && checkIn && checkOut);
  const unlisted = !draft.hotelId && Boolean(draft.hotelName);
  const priced = !unlisted && (isMock || (exactStay && Boolean(nationality)));
  const catalogPrices = !priced && Boolean(checkIn && checkOut);
  const mapFilters: HotelResultsFilters =
    catalogPrices && !filters.priceBasis ? { ...filters, priceBasis: 'per-traveller' } : filters;
  const search: MockHotelSearchRequest = {
    destination: draft.destination || undefined,
    hotelId: draft.hotelId,
    checkIn: checkIn || undefined,
    checkOut: checkOut || undefined,
    rooms: draft.rooms,
    currency: isMock ? currency : (hotelRateCurrency ?? currency),
    nationality: nationality || undefined,
    filters,
    sort: hotelSorts[sort],
    page,
    pageSize: 20,
  };
  const debounced = useDebouncedSearch(search, 'mock');
  // Keep the backend facets in place while a filter changes, only for the same stay.
  const sameStay =
    !debounced.settling ||
    (debounced.request &&
      JSON.stringify(searchStayOnly(search)) === JSON.stringify(searchStayOnly(debounced.request)));
  const availability = useHotelSearch(priced && sameStay ? debounced.request : null);
  const catalogRequest = hotelCatalogRequest(debounced.request ?? search);
  const catalog = useQuery({
    queryKey: ['hotel-catalog', catalogRequest],
    queryFn: ({ signal }) => hotelsApi.catalog(catalogRequest, signal),
    enabled: !exactStay && !priced && !draft.hotelId && !draft.hotelName,
    staleTime: 30_000,
    retry: false,
    refetchInterval: (q) => (q.state.data?.syncing && !q.state.error ? 2500 : false),
  });
  // A hotel and a city can have the same numeric supplier ID. An exact selection uses the hotel endpoint.
  const exact = useQuery({
    queryKey: ['hotel', draft.hotelId],
    queryFn: ({ signal }) => hotelsApi.details(draft.hotelId!, signal),
    enabled: !exactStay && !priced && Boolean(draft.hotelId),
    staleTime: 60_000,
    retry: false,
  });
  const query = priced ? availability : draft.hotelId ? exact : catalog;
  const property = exact.data;
  let catalogHotels: Hotel[] | undefined = catalog.data?.hotels;
  if (draft.hotelId) {
    catalogHotels = property
      ? [property].filter(
          (hotel) =>
            (!filters.starRatings?.length || filters.starRatings.includes(hotel.starRating ?? 0)) &&
            (!filters.name || hotel.name.toLowerCase().includes(filters.name.trim().toLowerCase())),
        )
      : undefined;
  }
  const data = priced
    ? availability.data?.hotels
    : catalogHotels?.map((hotel) => ({ hotel, rates: [] }));
  const pagination = priced
    ? availability.data?.metadata
    : draft.hotelId
      ? undefined
      : catalog.data;
  const total = pagination?.total ?? data?.length;
  const pages = pagination?.totalPages ?? 1;
  const basis = isMock ? 'sample hotel' : 'hotel';
  const availableCurrency =
    query.error instanceof ApiError ? query.error.availableCurrency : undefined;
  function update(
    next: {
      filters?: HotelResultsFilters;
      sort?: HolidaySort;
      page?: number;
    },
    replace = false,
  ) {
    const url = new URL(
      holidayResultsHref(draft, next.sort ?? sort, next.page ?? 1),
      window.location.origin,
    );
    const nextFilters = next.filters ?? filters;
    const filterValue = JSON.stringify(nextFilters);
    if (filterValue !== '{}') url.searchParams.set('filters', filterValue);
    if (checkIn && checkIn !== draft.checkIn) url.searchParams.set('stayDate', checkIn);
    if (window.location.pathname.startsWith('/holidays/maps')) url.pathname = '/holidays/maps';
    updateShoppingUrl(url.pathname + url.search, replace);
  }
  const retained = new URLSearchParams(
    params.toString() || holidayResultsHref(draft).split('?')[1]!,
  );
  retained.delete('nationality');
  retained.delete('dealNationality');
  const holidayQuery = retained.toString();
  const selectedDeal =
    !isMock && priced && draft.hotelId && !debounced.settling ? (
      <Link
        prefetch={false}
        className="font-semibold text-link underline"
        href={'/holidays/' + encodeURIComponent(draft.hotelId) + '?' + holidayQuery}
      >
        Check flights and other dates
      </Link>
    ) : null;
  const cityQuery = new URLSearchParams(holidayQuery);
  for (const key of [
    'hotelId',
    'hotelName',
    'page',
    'flightHotel',
    'flightOrigin',
    'flightArrival',
  ])
    cityQuery.delete(key);
  const cityHref =
    !isMock && draft.hotelId && draft.destination && draft.destination !== draft.hotelId
      ? '/holidays?' + cityQuery
      : undefined;
  const enquiryHotel =
    property ?? availability.data?.hotels.find(({ hotel }) => hotel.id === draft.hotelId)?.hotel;
  const enquiry =
    draft.hotelId && !draft.hotelName && !enquiryHotel
      ? undefined
      : holidayEnquiryHref({
          ...draft,
          hotelName: draft.hotelName ?? enquiryHotel?.name,
          checkIn,
          checkOut,
          departureMonth: checkIn ? undefined : draft.departureMonth,
        });
  function renderFilters(
    idPrefix: string,
    variant: 'list' | 'map' = 'list',
    mapArea?: MapAreaResults,
  ) {
    return priced || variant === 'map' ? (
      <HotelFilters
        mapArea={mapArea}
        mapPrices={catalogPrices}
        variant={priced ? variant : 'catalog-map'}
        idPrefix={idPrefix}
        value={variant === 'map' ? mapFilters : filters}
        currency={search.currency}
        facets={availability.data?.metadata?.facets}
        source={source}
        allDestinations={!draft.destination}
        sampleStay={isMock && !draft.checkIn}
        onChange={(next) =>
          update(
            { filters: next },
            next.name !== filters.name ||
              next.maxPrice !== filters.maxPrice ||
              next.minPrice !== filters.minPrice,
          )
        }
      />
    ) : (
      <CatalogFilters
        filters={filters}
        change={(next) => update({ filters: next }, next.name !== filters.name)}
      />
    );
  }
  if (unlisted)
    return (
      <div className={styles.message}>
        <h1>No listed holidays at {draft.hotelName}</h1>
        <p>
          {shoppingPreview
            ? 'You can still include this hotel in a shared itinerary.'
            : 'Our travel team can check this property and flights for your travel dates.'}
        </p>
        {enquiry && (
          <Link href={enquiry}>
            {shoppingPreview ? 'Plan this stay' : 'Enquire about this hotel'}
          </Link>
        )}
      </div>
    );
  return (
    <section className={styles.results}>
      <div className={styles.heading}>
        <h1>
          {cityHref
            ? 'Holiday results'
            : total === undefined
              ? 'Holiday results'
              : new Intl.NumberFormat(locale).format(total) +
                ' ' +
                basis +
                (total === 1 ? ' found' : 's found')}
        </h1>
        <div className={styles.tools}>
          <button
            className={styles.filterButton}
            type="button"
            aria-expanded={openFilters}
            aria-controls="holiday-filters"
            onClick={() => setOpenFilters(!openFilters)}
          >
            <SlidersHorizontal size={17} /> Filter
          </button>
          {priced && (
            <label>
              Sort by
              <select
                value={sort}
                onChange={(event) => update({ sort: event.target.value as HolidaySort })}
              >
                <option value="POPULAR">Most popular</option>
                <option value="PRICE_ASC">Hotel price, low to high</option>
                <option value="PRICE_DESC">Hotel price, high to low</option>
                <option value="RATING">Guest rating</option>
              </select>
            </label>
          )}
          <HotelResultsMap
            holidays
            sample={isMock}
            total={total ?? 0}
            loading={debounced.settling || !data || query.isPlaceholderData}
            failed={Boolean(query.error)}
            renderAreaFilters={(_, area) => renderFilters('holiday-map', 'map', area)}
            request={{
              search: { ...search, filters: mapFilters },
              results: data ?? [],
              catalog: !priced,
              previewStay: availability.data?.metadata?.previewStay,
              holidayQuery,
              sample: isMock,
            }}
          />
        </div>
      </div>
      <p className={styles.priceNote}>
        {isMock
          ? 'There are no sample flight + hotel deals for this search. Explore matching sample hotels below.'
          : priced
            ? 'Prices shown cover the hotel stay.'
            : 'Hotel and flight fares are quoted separately.'}
      </p>
      <div className={styles.columns}>
        <aside
          className={styles.filters}
          data-open={openFilters}
          id="holiday-filters"
          aria-label="Holiday filters"
        >
          {renderFilters('holiday')}
        </aside>
        <div className={styles.cards}>
          {exactStay && !unlisted && !isMock && (
            <div className={styles.context}>
              <LivePriceCheck current={nationality} onConfirm={() => update({ page: 1 })} />
            </div>
          )}
          {saved.error && <p role="alert">{saved.error}</p>}
          {cityHref && <SelectedHotelHeading removeHref={cityHref} />}
          {query.error && (
            <div className={styles.context}>
              <RequestError context="hotel-search" error={query.error} />
              {availableCurrency && availableCurrency !== search.currency && priced && !isMock ? (
                <button
                  onClick={() => {
                    acceptHotelRateCurrency(availableCurrency);
                    update({ filters: { ...filters, minPrice: undefined, maxPrice: undefined } });
                  }}
                >
                  Show hotel rates in {availableCurrency}
                </button>
              ) : (
                <button onClick={() => void query.refetch()}>Try again</button>
              )}
              {selectedDeal}
            </div>
          )}
          {!query.error && !data && (
            <div role="status" aria-label="Finding hotels">
              <Skeleton className="h-64 rounded-xl" />
            </div>
          )}
          <div
            aria-busy={query.isFetching || debounced.settling}
            inert={debounced.settling}
            className={styles.list}
          >
            {data?.map((item, index) => (
              <div key={item.hotel.id} className={styles.card}>
                <HotelCard
                  result={item}
                  holidayQuery={holidayQuery}
                  dealHref={
                    isMock
                      ? undefined
                      : `/holidays/${encodeURIComponent(item.hotel.id)}?${holidayQuery}`
                  }
                  search={{
                    ...search,
                    hotelId: item.hotel.id,
                    destination: draft.destination || item.hotel.city || item.hotel.id,
                  }}
                  previewStay={availability.data?.metadata?.previewStay}
                  priority={index === 0}
                  saved={saved.ids.includes(item.hotel.id)}
                  saving={saved.pending}
                  onToggleSave={() => saved.toggle(item.hotel.id)}
                />
              </div>
            ))}
          </div>
          {data?.length === 0 && !query.error && (
            <div className={styles.empty}>
              <SearchX size={32} />
              <h2>
                {selectedDeal && !Object.keys(filters).length
                  ? 'No rooms available for this stay'
                  : 'No hotels match your search'}
              </h2>
              {selectedDeal}
              {Object.keys(filters).length > 0 && (
                <button onClick={() => update({ filters: {} })}>Clear filters</button>
              )}
              {enquiry && (
                <Link href={enquiry}>
                  {shoppingPreview ? 'Plan this stay' : 'Ask about this holiday'}
                </Link>
              )}
            </div>
          )}
          {cityHref && !debounced.settling && (
            <SuggestedHotels
              search={search}
              holidayQuery={cityQuery.toString()}
              allHref={cityHref}
              saved={saved}
            />
          )}
          {(page > 1 || (pages ?? 1) > 1) && (
            <nav className={styles.pagination} aria-label="Holiday results pages">
              <button disabled={page <= 1} onClick={() => update({ page: page - 1 })}>
                Previous
              </button>
              <span>
                Page {page}
                {pages ? ' of ' + pages : ''}
              </span>
              <button disabled={page >= (pages ?? 1)} onClick={() => update({ page: page + 1 })}>
                Next
              </button>
            </nav>
          )}
        </div>
      </div>
    </section>
  );
}
