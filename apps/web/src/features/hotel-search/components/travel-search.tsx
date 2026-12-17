'use client';

import { departureAirports, type MockHotelSearchRequest } from '@hotel/contracts';
import { Pencil, X } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';

import {
  type HolidaySearchDraft,
  initialHolidaySearchDraft,
} from '@/features/holidays/holiday-search-draft';
import { travelDate } from '@/features/holidays/itinerary';
import { PackageSearchForm } from '@/features/holidays/package-search-form';
import { useHotelDestinations } from '@/features/hotel-search/queries/use-hotel-destinations';
import { useHydrated } from '@/lib/use-hydrated';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { useSiteMessages } from '@/providers/use-site-messages';

import { HotelSearchForm, type HotelTabDraft } from './hotel-search-form';
import styles from './travel-search.module.css';

const products = ['flights-and-hotels', 'hotels-only'] as const;
type TravelProduct = (typeof products)[number];

export function TravelSearch({
  initialProduct,
  inspirationLabel,
  initialSearch,
  initialDraft,
}: {
  initialProduct: TravelProduct;
  inspirationLabel?: string;
  initialSearch?: MockHotelSearchRequest | null;
  initialDraft?: HolidaySearchDraft;
}) {
  const { currency } = useSitePreferences();
  const { messages } = useSiteMessages();
  const catalogue = useHotelDestinations();
  const hydrated = useHydrated();
  const [product, setProduct] = useState(initialProduct);
  const [draft, setDraft] = useState(() => initialDraft ?? initialHolidaySearchDraft());
  const [expanded, setExpanded] = useState(false);
  const controlsId = useId();
  const [hotelStart, setHotelStart] = useState<MockHotelSearchRequest>();
  const hotelSearch = hotelStart
    ? {
        ...hotelStart,
        currency: initialSearch?.currency ?? currency,
        filters: initialSearch?.filters,
        sort: initialSearch?.sort,
      }
    : initialSearch;
  const readHotel = useRef<(() => HotelTabDraft) | null>(null);

  function select(next: TravelProduct) {
    setExpanded(true);
    if (product === next) return;
    if (product === 'hotels-only' && readHotel.current) {
      const stay = readHotel.current();
      setDraft((previous) => ({ ...previous, ...stay }));
    } else if (next === 'hotels-only') {
      setHotelStart({
        currency: initialSearch?.currency ?? currency,
        destination: draft.destination,
        hotelId: draft.hotelId,
        checkIn: draft.checkIn,
        checkOut: draft.checkOut,
        rooms: draft.rooms,
      });
    }
    setProduct(next);
  }

  useEffect(() => {
    function openLinkedTab() {
      const id = window.location.hash.slice(1);
      if (id === 'flights-only') window.location.replace('/flights');
      else if (products.some((key) => key === id)) document.getElementById(id)?.click();
    }
    openLinkedTab();
    window.addEventListener('hashchange', openLinkedTab);
    return () => window.removeEventListener('hashchange', openLinkedTab);
  }, []);

  function move(event: KeyboardEvent<HTMLAnchorElement>, current: TravelProduct) {
    let next: TravelProduct;
    if (event.key === ' ') next = current;
    else if (event.key === 'Home') next = products[0];
    else if (event.key === 'End') next = products[products.length - 1]!;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
      next = current === 'flights-and-hotels' ? 'hotels-only' : 'flights-and-hotels';
    else return;
    event.preventDefault();
    select(next);
    document.getElementById(next)?.focus();
  }

  const isResults = Boolean(initialDraft || initialSearch);
  const summaryPlace =
    initialDraft?.hotelName ||
    initialDraft?.destinationLabel ||
    (hydrated &&
      catalogue.data?.destinations.find((city) => city.id === initialSearch?.destination)?.name) ||
    initialSearch?.destination ||
    initialDraft?.destination ||
    'Any destination';
  const summaryRooms = initialDraft?.rooms ?? initialSearch?.rooms ?? draft.rooms;
  const adults = summaryRooms.reduce((count, room) => count + room.adults, 0);
  const children = summaryRooms.reduce((count, room) => count + room.childrenAges.length, 0);
  const nights =
    initialDraft?.nights ??
    (initialSearch?.checkIn && initialSearch.checkOut
      ? Math.round(
          (Date.parse(initialSearch.checkOut) - Date.parse(initialSearch.checkIn)) / 86_400_000,
        )
      : undefined);
  const departure = initialDraft?.checkIn || initialSearch?.checkIn;
  const month = initialDraft?.departureMonth;
  const dateSummary = departure
    ? travelDate(departure)
    : month
      ? new Intl.DateTimeFormat('en-GB', {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(month + '-01T12:00:00Z'))
      : 'Any date';
  return (
    <div>
      {isResults && (
        <button
          type="button"
          className={styles.mobileSummary}
          aria-controls={controlsId}
          aria-expanded={expanded}
          lang="en"
          onClick={() => setExpanded(!expanded)}
        >
          <span>
            <strong>{summaryPlace}</strong>
            <small>
              {initialDraft && (
                <>
                  {departureAirports[initialDraft.airport]}
                  {initialDraft.additionalAirports?.length
                    ? ' + ' + initialDraft.additionalAirports.length
                    : ''}{' '}
                  ·{' '}
                </>
              )}
              {dateSummary}
              {nights ? ' · ' + nights + (nights === 1 ? ' night' : ' nights') : ''}
            </small>
            <small>
              {summaryRooms.length} {summaryRooms.length === 1 ? 'room' : 'rooms'} · {adults}{' '}
              {adults === 1 ? 'adult' : 'adults'}
              {children ? ' · ' + children + (children === 1 ? ' child' : ' children') : ''}
            </small>
          </span>
          <span>
            {expanded ? 'Close' : 'Edit search'}{' '}
            {expanded ? (
              <X size={15} aria-hidden="true" />
            ) : (
              <Pencil size={15} aria-hidden="true" />
            )}
          </span>
        </button>
      )}
      <div id={controlsId} className={isResults && !expanded ? styles.collapsed : undefined}>
        <div className={styles.productBar}>
          <div className={styles.tabs} role="tablist" aria-label="Travel search">
            {products.map((key) => {
              const isHotel = key === 'hotels-only';
              return (
                <a
                  key={key}
                  href={'#' + key}
                  id={key}
                  role="tab"
                  aria-controls={key + '-panel'}
                  aria-selected={product === key}
                  lang={isHotel ? undefined : 'en'}
                  tabIndex={product === key ? 0 : -1}
                  onKeyDown={(event) => move(event, key)}
                  onClick={(event) => {
                    event.preventDefault();
                    select(key);
                  }}
                >
                  {isHotel ? messages.header.hotels : 'Flights + Hotel'}
                </a>
              );
            })}
          </div>
          {inspirationLabel && (
            <a href="#holiday-inspiration" className={styles.inspire}>
              {inspirationLabel}
            </a>
          )}
        </div>
        <div
          role="tabpanel"
          id="flights-and-hotels-panel"
          aria-labelledby="flights-and-hotels"
          hidden={product !== 'flights-and-hotels'}
        >
          {product === 'flights-and-hotels' && (
            <PackageSearchForm draft={draft} onChange={setDraft} />
          )}
        </div>
        <div
          role="tabpanel"
          id="hotels-only-panel"
          aria-labelledby="hotels-only"
          hidden={product !== 'hotels-only'}
        >
          {product === 'hotels-only' && (
            <HotelSearchForm
              variant="results"
              initialSearch={hotelSearch}
              initialLocationLabel={draft.destinationLabel}
              initialHotelName={draft.hotelName}
              initialCountryCode={draft.destinationCountryCode}
              initialRegion={draft.destinationRegion}
              initialNights={draft.nights}
              initialDepartureMonth={draft.departureMonth}
              draftRef={readHotel}
            />
          )}
        </div>
      </div>
    </div>
  );
}
