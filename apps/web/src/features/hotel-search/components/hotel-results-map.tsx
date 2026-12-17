'use client';

import { useQuery } from '@tanstack/react-query';
import { Map as MapIcon, SlidersHorizontal } from 'lucide-react';
import dynamic from 'next/dynamic';
import { type ReactElement, type ReactNode, useEffect, useMemo, useState } from 'react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { hotelsApi } from '@/services/api/hotels.api';

import {
  type MapArea,
  type MapAreaResults,
  type MapPlace,
  type MapSearch,
  markerPlaces,
  pageMarkers,
} from '../utils/hotel-map';
import { hotelCatalogRequest } from '../utils/search-params';
import styles from './hotel-results-map.module.css';

const MapCanvas = dynamic(() => import('./hotel-map-canvas'), {
  ssr: false,
  loading: () => (
    <p className={styles.message} role="status">
      Opening map…
    </p>
  ),
});

type MapProps = {
  total: number;
  renderAreaFilters: (area?: MapArea, results?: MapAreaResults) => ReactNode;
  trigger?: ReactElement;
  holidays?: boolean;
  sample?: boolean;
  loading?: boolean;
  failed?: boolean;
} & ({ request: MapSearch; places?: never } | { places: MapPlace[]; request?: never });

function isHolidayMap() {
  return /^\/holidays\/maps\/?$/.test(window.location.pathname);
}

export function HotelResultsMap(props: MapProps) {
  const [open, setOpen] = useState(() =>
    Boolean(props.holidays && typeof window !== 'undefined' && isHolidayMap()),
  );
  const { request, total, trigger, holidays } = props;
  useEffect(() => {
    if (!holidays) return;
    const restore = () => setOpen(isHolidayMap());
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [holidays]);
  function changeOpen(next: boolean) {
    setOpen(next);
    if (!holidays || !/^\/holidays(?:\/maps)?\/?$/.test(window.location.pathname)) return;
    window.history.replaceState(
      null,
      '',
      (next ? '/holidays/maps' : '/holidays') + window.location.search,
    );
  }
  const canMap =
    !request ||
    total > request.results.length ||
    request.results.some(
      ({ hotel }) => hotel.latitude !== undefined && hotel.longitude !== undefined,
    );
  // A filter can remove the last pin. Keep the dialog and its controls available for recovery.
  if (!open && !canMap) return null;
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        {trigger ?? (
          <button className={styles.trigger} type="button" lang="en">
            <MapIcon size={17} aria-hidden="true" /> {holidays ? 'Map' : 'View map'}
          </button>
        )}
      </DialogTrigger>
      {open && <MapDialog {...props} />}
    </Dialog>
  );
}

function MapDialog({
  renderAreaFilters,
  total,
  holidays,
  sample,
  request,
  places,
  loading,
  failed,
}: MapProps) {
  const { locale } = useSitePreferences();
  const [showFilters, setShowFilters] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [area, setArea] = useState<MapAreaResults>();
  const search = request?.search;
  const catalog = useMemo(
    () =>
      request?.catalog && search
        ? { ...hotelCatalogRequest(search), hotelId: search.hotelId, page: 1, pageSize: 20 }
        : undefined,
    [request?.catalog, search],
  );
  const allPages = Boolean(request && total > request.results.length);
  // Worldwide holidays start around the Mediterranean. Fetch just that window,
  // without waiting for a separate aggregation of the entire world.
  const world = Boolean(
    catalog &&
    !catalog.query &&
    !catalog.name &&
    (total > 2_000 || (holidays && loading && !total)),
  );
  const viewportOnly = Boolean(holidays && world);
  const mapQuery = useQuery({
    queryKey: ['hotel-map', catalog ? 'catalog' : 'search', catalog ?? search],
    queryFn: ({ signal }) =>
      catalog ? hotelsApi.catalogMap(catalog, signal) : hotelsApi.searchMap(search!, signal),
    enabled: allPages && !viewportOnly && !loading && !failed,
    staleTime: 30_000,
    gcTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const data = allPages && !viewportOnly ? mapQuery.data : undefined;
  const pins = useMemo(() => {
    if (places) return places;
    if (loading || failed || (allPages && !data)) return [];
    return markerPlaces(data?.hotels ?? pageMarkers(request.results), request, locale);
  }, [places, loading, failed, allPages, data, request, locale]);
  const located = data?.located ?? pins.length;
  const pending = Boolean(loading || (allPages && !viewportOnly && mapQuery.isPending));
  const error = allPages && !viewportOnly && mapQuery.isError;
  const available = !failed && !error && (pending || viewportOnly || located > 0);
  const count = available && area ? area.count : (data?.total ?? total);
  const full = expanded && available;
  const format = new Intl.NumberFormat(locale);
  const noun = holidays && !request ? 'holiday' : 'hotel';
  const note = [
    sample
      ? 'Sample prices and approximate locations'
      : holidays && (!request?.catalog || search?.checkIn) && 'Prices cover the hotel stay',
    !viewportOnly &&
      !pending &&
      !error &&
      !failed &&
      located < (data?.total ?? total) &&
      `${format.format(located)} on map`,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <DialogContent
      className={styles.dialog}
      lang="en"
      closeLabel="Close map"
      data-expanded={full}
      onEscapeKeyDown={(event) => {
        if (full || showFilters) {
          event.preventDefault();
          setExpanded(false);
          setShowFilters(false);
        }
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (event.currentTarget as HTMLElement).querySelector('h2')?.focus();
      }}
    >
      <header className={styles.heading}>
        <div>
          <DialogTitle tabIndex={-1} className={styles.title} aria-live="polite">
            {(loading || (viewportOnly && !area)) && !failed
              ? 'Finding hotels…'
              : `${format.format(count)} ${noun}${count === 1 ? '' : 's'} found`}
          </DialogTitle>
          <DialogDescription className={note ? styles.note : 'sr-only'}>
            {note || 'Choose a hotel on the map to view its details.'}
          </DialogDescription>
        </div>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={showFilters}
          aria-controls="map-filters"
          onClick={() => setShowFilters(!showFilters)}
        >
          <SlidersHorizontal size={16} aria-hidden="true" /> {showFilters ? 'Map' : 'Filters'}
        </button>
      </header>
      <div className={styles.body} data-filters={showFilters}>
        <div className={styles.filters} id="map-filters">
          {renderAreaFilters(area?.bounds, area)}
          <button type="button" className={styles.show} onClick={() => setShowFilters(false)}>
            Show on map
          </button>
        </div>
        <div className={styles.stage}>
          {failed ? (
            <p className={styles.message} role="alert">
              Hotel results are unavailable. Change your filters or close the map to retry.
            </p>
          ) : error ? (
            <div className={styles.message} role="alert">
              <p>We couldn’t load all hotel locations.</p>
              <button type="button" onClick={() => void mapQuery.refetch()}>
                Try again
              </button>
            </div>
          ) : !located && !pending && !viewportOnly ? (
            <p role="status" className={styles.message}>
              {count
                ? 'These hotels don’t have map coordinates.'
                : 'No hotels match. Try removing a filter.'}
            </p>
          ) : (
            <>
              <MapCanvas
                places={pins}
                clusters={pending ? undefined : data?.clusters}
                catalog={catalog}
                request={request}
                holidays={holidays}
                world={world}
                starCounts={data?.starCounts}
                viewportOnly={viewportOnly}
                onAreaChange={setArea}
                expanded={full}
                onExpand={() => setExpanded(!full)}
              />
              {pending && (
                <span role="status" className={styles.alert}>
                  Loading hotel locations…
                </span>
              )}
            </>
          )}
        </div>
      </div>
    </DialogContent>
  );
}
