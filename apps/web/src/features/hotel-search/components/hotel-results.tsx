'use client';

import type {
  HotelCatalogResponse,
  HotelDestinationsResponse,
  HotelResultsFilters,
  HotelSort,
  MockHotelSearchRequest,
} from '@hotel/contracts';
import {
  ArrowLeft,
  ArrowRight,
  BedDouble,
  ChevronDown,
  CircleX,
  Info,
  SearchX,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { publicEnvironment } from '@/config/env';
import { LivePriceCheck } from '@/features/hotel-search/components/live-price-check';
import { useLeadGuest } from '@/features/hotel-search/queries/lead-guest';
import { useDebouncedSearch } from '@/features/hotel-search/queries/use-debounced-search';
import { useHotelDestinations } from '@/features/hotel-search/queries/use-hotel-destinations';
import { useHotelSearch } from '@/features/hotel-search/queries/use-hotel-search';
import { useSavedHotels } from '@/features/hotel-search/queries/use-saved-hotels';
import { activeFilterChips, removeFilterChip } from '@/features/hotel-search/utils/filter-chips';
import type { MapAreaResults } from '@/features/hotel-search/utils/hotel-map';
import {
  hotelSearchHref,
  parseHotelSearch,
  parseSupplierHotelSearch,
  searchStayOnly,
  serializeHotelLink,
  serializeHotelSearch,
} from '@/features/hotel-search/utils/search-params';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { usePageMessages } from '@/providers/use-page-messages';

import { HotelCatalog } from './hotel-catalog';
import { HotelCollection } from './hotel-collection';
import { HotelFilters } from './hotel-filters';
import styles from './hotel-results.module.css';
import { HotelResultsMap } from './hotel-results-map';
import { HotelSearchError } from './hotel-search-error';
import { HotelStagingNotice } from './hotel-staging-notice';
import { SelectedHotelHeading, SuggestedHotels } from './suggested-hotels';
import { TravelSearch } from './travel-search';

export function HotelResults({
  initialCatalog,
  initialDestinations,
}: {
  initialCatalog?: { query: string; data: HotelCatalogResponse };
  initialDestinations?: HotelDestinationsResponse;
} = {}) {
  const {
    messages: { results: copy },
    locale,
    dir,
  } = usePageMessages();
  const { currency, hotelRateCurrency } = useSitePreferences();
  const params = useSearchParams();
  const destinations = useHotelDestinations(initialDestinations);
  const mode = destinations.data?.source ?? 'live';
  const { country } = useLeadGuest();
  const draftSearch = useMemo(() => {
    const query = new URLSearchParams(params);
    query.delete('nationality');
    return parseHotelSearch(query, 'mock', currency);
  }, [params, currency]);
  const request = useMemo(() => {
    if (mode === 'mock') return draftSearch;
    const query = new URLSearchParams(params);
    query.delete('nationality');
    if (country) query.set('nationality', country);
    return parseSupplierHotelSearch(query, hotelRateCurrency);
  }, [params, mode, draftSearch, hotelRateCurrency, country]);
  const browsing = !params.get('checkIn') && !params.get('checkOut');
  const catalogRequest = mode === 'live' && browsing ? draftSearch : null;
  const requestRef = useRef(request);
  useEffect(() => {
    requestRef.current = request;
  }, [request]);
  const debounced = useDebouncedSearch(request, mode);
  const search = useHotelSearch(debounced.request);
  const saved = useSavedHotels();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);
  const sameStay =
    request &&
    debounced.request &&
    JSON.stringify(searchStayOnly(request)) === JSON.stringify(searchStayOnly(debounced.request));
  const data = sameStay ? search.data : undefined;
  const currentError = !debounced.settling && sameStay ? search.error : null;
  const metadata = data?.metadata;
  const filters = request?.filters ?? {};
  const active = activeFilterChips(filters, request?.currency ?? currency, locale);
  const updating = debounced.settling || search.isFetching;
  const total = metadata?.total ?? data?.hotels.length ?? 0;
  const page = metadata?.page ?? request?.page ?? 1;
  const totalPages = metadata?.totalPages ?? 1;
  const sampleStay =
    mode === 'mock' && (!request?.checkIn || !request?.checkOut || !request?.rooms);
  const destination =
    metadata?.destination ??
    destinations.data?.destinations.find((item) => item.id === request?.destination)?.name ??
    request?.destination;
  const formSearch = request ?? draftSearch;
  const formKey = formSearch
    ? JSON.stringify({ ...searchStayOnly(formSearch), currency: undefined })
    : 'new';

  const selectedHotel =
    mode === 'live' && request?.hotelId && !updating ? (
      <Link
        prefetch={false}
        className="font-semibold text-link underline"
        href={hotelSearchHref(request, request.hotelId)}
      >
        View hotel and change dates
      </Link>
    ) : null;
  const cityHref =
    request?.hotelId &&
    mode === 'live' &&
    request.destination &&
    request.destination !== request.hotelId
      ? '/hotels?' + serializeHotelLink({ ...request, hotelId: undefined, page: 1 })
      : undefined;
  function update(next: MockHotelSearchRequest, replace = false) {
    requestRef.current = next;
    window.history[replace ? 'replaceState' : 'pushState'](
      null,
      '',
      `/hotels?${serializeHotelLink(next)}`,
    );
  }
  function changeFilters(next: HotelResultsFilters) {
    const current = requestRef.current;
    if (!current) return;
    update(
      { ...current, filters: next, page: 1 },
      current.filters?.name !== next.name ||
        current.filters?.minPrice !== next.minPrice ||
        current.filters?.maxPrice !== next.maxPrice,
    );
  }
  function renderFilters(
    idPrefix: string,
    variant: 'list' | 'map' = 'list',
    mapArea?: MapAreaResults,
  ) {
    return (
      request && (
        <HotelFilters
          mapArea={mapArea}
          variant={variant}
          value={filters}
          source={metadata?.source ?? mode}
          onChange={changeFilters}
          facets={metadata?.facets}
          currency={request.currency}
          sampleStay={sampleStay}
          allDestinations={!request.destination}
          onReset={() => changeFilters({})}
          idPrefix={idPrefix}
        />
      )
    );
  }

  function changePage(nextPage: number) {
    const current = requestRef.current;
    if (!current) return;
    update({ ...current, page: nextPage });
    resultsRef.current?.scrollIntoView({ behavior: 'instant', block: 'start' });
  }

  return (
    <div className={styles.page} dir={dir} data-hotel-results>
      <section className={styles.searchBand} aria-label="Your hotel search" lang="en">
        <TravelSearch key={formKey} initialProduct="hotels-only" initialSearch={formSearch} />
        {destinations.data?.source === 'live' &&
        publicEnvironment.hotelSupplierEnvironment === 'staging' ? (
          <HotelStagingNotice />
        ) : null}
      </section>

      {catalogRequest ? (
        <HotelCatalog search={catalogRequest} initialCatalog={initialCatalog} />
      ) : mode === 'live' && !country ? (
        <Skeleton className="h-64" aria-label="Checking room rates" />
      ) : !request ? (
        <div className={styles.intro}>
          <BedDouble size={40} aria-hidden="true" />
          <h1 lang="en">Find your next favourite hotel</h1>
          <p>
            {params.size
              ? 'This search link is incomplete or invalid. Choose your destination and dates above.'
              : copy.chooseSearch}
          </p>
          {mode === 'live' ? (
            <p lang="en">
              Search by country, city or hotel name, then choose your dates and guests to see live
              availability and prices.
            </p>
          ) : null}
          {destinations.isPending ? <p role="status">Loading destinations…</p> : null}
          {destinations.error ? (
            <RequestError context="hotel-search" error={destinations.error} />
          ) : null}
        </div>
      ) : (
        <section className={styles.resultsArea}>
          <div className={styles.resultsHeader}>
            <div className={styles.resultsHeading} lang="en">
              <h1>
                {cityHref
                  ? 'Hotel results'
                  : data
                    ? new Intl.NumberFormat(locale).format(total) +
                      (total === 1 ? ' hotel found' : ' hotels found')
                    : 'Hotel results'}
              </h1>
              {mode === 'live' && request.nationality && (
                <LivePriceCheck
                  current={request.nationality}
                  onConfirm={() => update({ ...request, page: 1 })}
                />
              )}
              <button className={styles.resetLink} onClick={() => changeFilters({})}>
                <CircleX size={15} aria-hidden="true" /> Reset filters
              </button>
            </div>
            <div className={styles.toolbar} lang="en">
              <p role="status" aria-live="polite">
                {data
                  ? updating
                    ? 'Updating…'
                    : ''
                  : currentError
                    ? 'We couldn’t load your hotels. Please try again.'
                    : 'Finding your hotel…'}
              </p>
              <div className={styles.toolbarActions}>
                <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
                  <DialogTrigger asChild>
                    <button className={styles.mobileFilters}>
                      <SlidersHorizontal size={17} /> Filters{' '}
                      {active.length ? <b>{active.length}</b> : null}
                    </button>
                  </DialogTrigger>
                  <DialogContent className={styles.filterDialog} lang="en">
                    <DialogTitle>Refine your stay</DialogTitle>
                    <DialogDescription>
                      Choose your filters. Results update automatically.
                    </DialogDescription>
                    {renderFilters('mobile')}
                    <button className={styles.applyFilters} onClick={() => setFiltersOpen(false)}>
                      Show {new Intl.NumberFormat(locale).format(total)}{' '}
                      {total === 1 ? 'hotel' : 'hotels'}
                    </button>
                  </DialogContent>
                </Dialog>
                <label className={styles.sort}>
                  <span>Sort by:</span>
                  <select
                    aria-label="Sort hotels"
                    value={request.sort ?? 'recommended'}
                    onChange={(event) =>
                      update({ ...request, sort: event.target.value as HotelSort, page: 1 })
                    }
                  >
                    <option value="recommended">Recommended</option>
                    <option value="price-asc">Price: low to high</option>
                    <option value="price-desc">Price: high to low</option>
                    <option value="rating">Guest rating</option>
                    <option value="stars">Star rating</option>
                    <option value="name">Hotel name A–Z</option>
                    {request.sort === 'beach-distance' ||
                    metadata?.facets.beachDistances?.some(({ count }) => count > 0) ? (
                      <option value="beach-distance">Nearest beach</option>
                    ) : null}
                  </select>
                  <ChevronDown size={14} />
                </label>
                <HotelResultsMap
                  total={total}
                  sample={mode === 'mock'}
                  loading={debounced.settling || !data || search.isPlaceholderData}
                  failed={Boolean(currentError)}
                  renderAreaFilters={(_, area) => renderFilters('map', 'map', area)}
                  request={{
                    search: request,
                    results: data?.hotels ?? [],
                    previewStay: metadata?.previewStay,
                    sample: mode === 'mock',
                  }}
                />
              </div>
            </div>
          </div>
          <div className={styles.resultsContext} lang="en">
            <p>
              {!request.destination && mode === 'mock'
                ? 'Explore sample hotels across all destinations'
                : destination
                  ? `Find your next stay in ${destination}`
                  : 'Find your next favourite stay'}
            </p>
            {(metadata?.source ?? destinations.data?.source) === 'mock' ? (
              <p className={styles.demoNotice} role="note">
                <Info size={14} aria-hidden="true" /> Sample hotels, prices &amp; reviews · Preview
                only
              </p>
            ) : null}
          </div>
          <div className={styles.resultsLayout}>
            <div className={styles.desktopFilters}>{renderFilters('desktop')}</div>
            <div className={styles.resultsColumn} ref={resultsRef}>
              {active.length ? (
                <div className={styles.activeFilters} lang="en">
                  {active.map((chip) => (
                    <button
                      key={`${chip.key}-${chip.value ?? ''}`}
                      onClick={() => changeFilters(removeFilterChip(filters, chip))}
                      aria-label={`Remove ${chip.label}`}
                    >
                      {chip.label}
                      <X size={13} />
                    </button>
                  ))}
                  <button className={styles.clearAll} onClick={() => changeFilters({})}>
                    Clear all
                  </button>
                </div>
              ) : null}
              {cityHref && <SelectedHotelHeading removeHref={cityHref} />}
              {saved.error ? (
                <p className={styles.storageMessage} role="status">
                  {saved.error}
                </p>
              ) : null}
              {currentError ? (
                <div className={styles.error}>
                  <HotelSearchError
                    error={currentError}
                    request={request}
                    retry={() => void search.refetch()}
                  />
                  {selectedHotel}
                </div>
              ) : null}
              {!data && !currentError ? (
                <div
                  className={styles.skeletons}
                  role="status"
                  aria-label={copy.checkingAvailability}
                >
                  {[1, 2, 3].map((id) => (
                    <Skeleton key={id} className="h-72 rounded-xl" />
                  ))}
                </div>
              ) : null}
              {data ? (
                <div
                  className={styles.hotelList}
                  aria-busy={updating}
                  inert={updating}
                  data-updating={updating || undefined}
                >
                  <HotelCollection
                    key={serializeHotelSearch({ ...request, sort: undefined, page: undefined })}
                    results={data.hotels}
                    search={request}
                    previewStay={metadata?.previewStay}
                    saved={saved}
                  />
                  {!data.hotels.length ? (
                    <div className={styles.empty} lang="en">
                      <SearchX size={42} />
                      <h2>No stays match just yet</h2>
                      <p>
                        {active.length
                          ? 'Try widening your budget or removing a filter to find more places to stay.'
                          : 'No rooms are available for these dates and guests. Try different dates or another destination.'}
                      </p>
                      {selectedHotel}
                      {active.length ? (
                        <button onClick={() => changeFilters({})}>Reset filters</button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {cityHref && !updating && (
                <SuggestedHotels search={request} allHref={cityHref} saved={saved} />
              )}
              {totalPages > 1 ? (
                <nav className={styles.pagination} aria-label="Hotel results pages" lang="en">
                  <button
                    disabled={page <= 1 || updating}
                    onClick={() => changePage(page - 1)}
                    aria-label="Previous page"
                  >
                    <ArrowLeft size={17} />
                  </button>
                  {[...new Set([1, page - 2, page - 1, page, page + 1, page + 2, totalPages])]
                    .filter((number) => number >= 1 && number <= totalPages)
                    .sort((a, b) => a - b)
                    .map((number, index, pages) => (
                      <span key={number}>
                        {index > 0 && number - pages[index - 1]! > 1 ? (
                          <span className={styles.ellipsis}>…</span>
                        ) : null}
                        <button
                          aria-label={`Page ${number}`}
                          aria-current={number === page ? 'page' : undefined}
                          disabled={updating}
                          onClick={() => changePage(number)}
                        >
                          {number}
                        </button>
                      </span>
                    ))}
                  <button
                    disabled={page >= totalPages || updating}
                    onClick={() => changePage(page + 1)}
                    aria-label="Next page"
                  >
                    <ArrowRight size={17} />
                  </button>
                </nav>
              ) : null}
              {data?.hotels.length ? (
                <p className={styles.priceNote} lang="en">
                  {sampleStay
                    ? 'Sample prices use the example dates and guests shown on each hotel card, including applicable taxes.'
                    : 'Prices shown are the total for your selected stay and all rooms, including applicable taxes.'}{' '}
                  Charges payable at the property are listed with the room details.
                </p>
              ) : null}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
