'use client';

import {
  ArrowRight,
  Building2,
  CalendarDays,
  ChevronDown,
  CirclePoundSterling,
  Heart,
  type LucideIcon,
  MapPin,
  Plane,
  PlaneLanding,
  PlaneTakeoff,
  RotateCcw,
  Search,
  SearchX,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  ThumbsUp,
  Utensils,
  Waves,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';

import {
  holidayResultsHref,
  type HolidaySearchDraft,
  type HolidaySort,
  previewEnquiryHref,
} from '@/features/holidays/holiday-search-draft';
import { addNights, travelDate } from '@/features/holidays/itinerary';
import {
  canonicalSampleAirport,
  getPreviewFlight,
  matchingPreviewFlights,
  previewAirports,
  previewPackageAvailable,
  previewStayPrice,
} from '@/features/hotel-search/data/preview-flights';
import {
  previewDestinations,
  previewHotels,
  previewHref,
  previewMoney,
  type PreviewStay,
  previewStaySchema,
  readPreviewStay,
} from '@/features/hotel-search/data/preview-hotels';
import { updateShoppingUrl, useShoppingParams } from '@/lib/use-shopping-params';

import { usePhotoFallback } from '../queries/use-hotel-photos';
import { inMapArea, type MapArea } from '../utils/hotel-map';
import { HotelCardGallery } from './hotel-card-gallery';
import { HotelFilterSection, MapPriceToggle } from './hotel-filters';
import filterStyles from './hotel-filters.module.css';
import { HotelResultsMap } from './hotel-results-map';
import styles from './preview-hotel-results.module.css';
import { PreviewSearchForm } from './preview-search-form';

type PreviewHotel = (typeof previewHotels)[number];
type PreviewRoom = PreviewHotel['rooms'][number];

const boardOptions = [
  'All inclusive',
  'Full board',
  'Breakfast and dinner',
  'Breakfast included',
  'Self catering',
  'Room only',
];
const facilityOptions = [...new Set(previewHotels.flatMap((hotel) => hotel.facilities))].sort();
const standardFacilities = facilityOptions.filter((item) => item !== 'Outdoor pool');

function FilterGroup({
  title,
  mapIcon: Icon,
  children,
}: {
  title: string;
  mapIcon?: LucideIcon;
  children: ReactNode;
}) {
  if (Icon) {
    return (
      <HotelFilterSection
        title={title}
        icon={<Icon size={17} fill={Icon === Star ? 'currentColor' : 'none'} aria-hidden="true" />}
      >
        {children}
      </HotelFilterSection>
    );
  }
  return (
    <details className={styles.filterGroup} aria-label={title} open>
      <summary>
        {title} <ChevronDown size={16} aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

function lowestRoom(
  hotel: PreviewHotel,
  refundableOnly: boolean,
  boards: string[],
): PreviewRoom | undefined {
  return hotel.rooms
    .filter(
      (room) =>
        (!refundableOnly || room.refundable) && (!boards.length || boards.includes(room.board)),
    )
    .reduce<PreviewRoom | undefined>(
      (lowest, room) => (!lowest || room.weekPriceMinor < lowest.weekPriceMinor ? room : lowest),
      undefined,
    );
}

function resultPrice(
  hotel: PreviewHotel,
  stay: PreviewStay,
  room: PreviewRoom | undefined,
): number {
  return room ? previewStayPrice(hotel, room, stay).total : 0;
}

function FlightsIncluded({ hotel, stay }: { hotel: PreviewHotel; stay: PreviewStay }) {
  const flight = getPreviewFlight(hotel, stay);
  if (!flight) return null;
  return (
    <details className={styles.flights}>
      <summary>
        <Plane size={18} aria-hidden="true" />
        <span>Flights included</span>
        <small>Return flights · {flight.airline}</small>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className={styles.flightDetails}>
        {[
          { label: 'Outbound', leg: flight.outbound, Icon: PlaneTakeoff },
          { label: 'Inbound', leg: flight.inbound, Icon: PlaneLanding },
        ].map(({ label, leg, Icon }) => (
          <div className={styles.flightLeg} key={label}>
            <div className={styles.flightDirection}>
              <Icon size={18} aria-hidden="true" />
              <strong>{label}</strong>
              <small>
                {flight.airline} · {leg.number}
              </small>
            </div>
            <div className={styles.flightTimes}>
              <div>
                <strong>{leg.departure}</strong>
                <span>{leg.fromCode}</span>
                <small>
                  {leg.from} · {leg.departureDate}
                </small>
              </div>
              <div className={styles.flightDuration}>
                <small>{leg.duration}</small>
                <span aria-hidden="true">
                  <i />
                  <Plane size={14} />
                </span>
                <small>Direct</small>
              </div>
              <div>
                <strong>
                  {leg.arrival}
                  {leg.arrivalDayOffset ? <sup>+{leg.arrivalDayOffset}</sup> : null}
                </strong>
                <span>{leg.toCode}</span>
                <small>
                  {leg.to} · {leg.arrivalDate}
                </small>
              </div>
            </div>
          </div>
        ))}
        <p>Illustrative flights and local times. No flight availability has been checked.</p>
      </div>
    </details>
  );
}

function MapThumbnail() {
  return (
    <svg viewBox="0 0 640 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="640" height="400" fill="#eef0e6" />
      <path d="M430 -20C380 90 520 110 480 240S390 370 410 430H700V-20Z" fill="#bbdfe8" />
      <path d="M0 25H165V115H30ZM205 245H320V375H170ZM505 155H640V295H540Z" fill="#d4e4c5" />
      <g fill="none" stroke="#fff" strokeWidth="13">
        <path d="M-20 140L660 70M-20 290L670 340M85 -20L165 420M310 -20L255 420M-20 390L640 145" />
      </g>
      <g fill="none" stroke="#d9d9c9" strokeWidth="2">
        <path d="M-20 140L660 70M-20 290L670 340M85 -20L165 420M310 -20L255 420M-20 390L640 145" />
      </g>
      <g fill="none" stroke="#fff" strokeWidth="5">
        <path d="M0 205L430 190M0 65L405 35M220 0L205 400M350 0L385 400M40 0L70 400" />
      </g>
    </svg>
  );
}

function HotelCard({
  hotel,
  stay,
  room,
  saved,
  onSave,
  priority,
  perPerson,
  canonical,
  href,
  total,
  displayPrice,
  stayLabel,
}: {
  hotel: PreviewHotel;
  stay: PreviewStay;
  room: PreviewRoom;
  saved: boolean;
  onSave: () => void;
  priority: boolean;
  perPerson: boolean;
  canonical: boolean;
  href: string;
  total: number;
  displayPrice: string;
  stayLabel: string;
}) {
  const { usable, loaded, reject } = usePhotoFallback();
  const photos = hotel.images.length ? hotel.images : [hotel.image];
  const withFlights = stay.product === 'hotel-flights';
  const saveButton = (
    <button
      type="button"
      onClick={onSave}
      className={styles.saveButton}
      aria-label={`${saved ? 'Unsave' : 'Save'} ${hotel.name}`}
      aria-pressed={saved}
      title="Saved for this preview visit"
    >
      <Heart size={21} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" />
    </button>
  );
  return (
    <article className={styles.hotelCard}>
      <div className={styles.photoArea}>
        <HotelCardGallery
          name={hotel.name}
          href={href}
          gallery={{ images: usable(photos), loaded, reject }}
          sample
          priority={priority}
        />
        {saveButton}
        {canonical && room.refundable && (
          <span className={styles.photoLabel}>
            <ShieldCheck size={15} aria-hidden="true" /> Free cancellation option
          </span>
        )}
      </div>
      <div className={styles.hotelInfo}>
        <div className={styles.titleRow}>
          <h2>
            <Link href={href}>{hotel.name}</Link>
          </h2>
          <span className={styles.stars} aria-label={`${hotel.stars} stars`}>
            {Array.from({ length: hotel.stars }, (_, index) => (
              <Star key={index} size={12} fill="currentColor" aria-hidden="true" />
            ))}
          </span>
        </div>
        <p className={styles.location}>{hotel.location}</p>
        <div className={styles.reviews}>
          <strong>{hotel.reviewScore.toFixed(1)}</strong>
          <span>
            {hotel.reviewScore >= 9 ? 'Exceptional' : 'Very good'}{' '}
            <small>· {hotel.reviewCount.toLocaleString('en-GB')} sample reviews</small>
          </span>
        </div>
        <div className={styles.cardBottom}>
          <div className={styles.stayFacts}>
            <p>
              <CalendarDays size={17} aria-hidden="true" />
              {stayLabel}
            </p>
            <p>
              <Utensils size={17} aria-hidden="true" />
              {room.board}
            </p>
            {canonical && withFlights ? (
              <FlightsIncluded hotel={hotel} stay={stay} />
            ) : (
              <p>
                <ShieldCheck size={17} aria-hidden="true" />
                {room.refundable ? 'Free cancellation option' : 'Non-refundable option'}
              </p>
            )}
          </div>
          <div className={styles.price}>
            <span>
              {canonical
                ? 'Holiday from'
                : withFlights
                  ? 'Sample hotel + flights from'
                  : `Sample ${stay.nights}-night stay from`}
            </span>
            <strong>
              {displayPrice}
              {perPerson && <span className={styles.priceUnit}> pp</span>}
            </strong>
            <small>{perPerson ? previewMoney(total) + ' total' : 'Illustrative total'} · GBP</small>
            {!canonical && (
              <Link href={href} className={styles.primaryButton}>
                {withFlights ? 'View holiday' : 'View rooms'}{' '}
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            )}
          </div>
        </div>
        {canonical && (
          <Link href={href} className={styles.viewDeal}>
            View deal
          </Link>
        )}
      </div>
      {!canonical && withFlights ? <FlightsIncluded hotel={hotel} stay={stay} /> : null}
    </article>
  );
}

function updatePreviewStay(stay: PreviewStay) {
  updateShoppingUrl(previewHref('/preview/hotels', stay));
}

function updateResultParams(values: Record<string, string | undefined>, replace = false) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === '') url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  updateShoppingUrl(url.pathname + url.search, replace);
}

function comparisonDates(stay: PreviewStay, month?: string) {
  const flex = stay.flexibility ?? 0;
  const first = month ? month + '-01' : addNights(stay.preferredDeparture ?? stay.checkIn, -flex);
  const today = new Date().toISOString().slice(0, 10);
  if (!month && !flex) return [];
  return Array.from({ length: month ? 31 : flex * 2 + 1 }, (_, offset) =>
    addNights(first, offset),
  ).filter(
    (day) =>
      (!month || day.startsWith(month)) &&
      (day >= today || day === stay.checkIn) &&
      day <= '2099-12-31',
  );
}

export function PreviewHotelResults() {
  const params = useShoppingParams();
  const stay = readPreviewStay(params);
  return <SampleResults stay={stay} params={params} dates={comparisonDates(stay)} />;
}

export function SampleHolidayResults({
  draft,
  stay,
  sort,
}: {
  draft: HolidaySearchDraft;
  stay: PreviewStay;
  sort: HolidaySort;
}) {
  const params = useShoppingParams();
  const dates = comparisonDates(stay, draft.departureMonth);
  const date = params.get('sampleDate');
  const flight = previewStaySchema
    .pick({ flightId: true, outboundTime: true, returnTime: true })
    .safeParse({
      flightId: params.get('flightId') ?? undefined,
      outboundTime: params.get('outboundTime') ?? undefined,
      returnTime: params.get('returnTime') ?? undefined,
    });
  const selectedStay = {
    ...stay,
    ...(flight.success ? flight.data : {}),
    ...(date && dates.includes(date) ? { checkIn: date, exampleDeparture: undefined } : {}),
  };
  return (
    <SampleResults
      stay={selectedStay}
      params={params}
      dates={dates}
      draft={draft}
      initialSort={sort}
    />
  );
}

function SampleResults({
  stay,
  params,
  dates,
  draft,
  initialSort,
}: {
  stay: PreviewStay;
  params: URLSearchParams;
  dates: string[];
  draft?: HolidaySearchDraft;
  initialSort?: HolidaySort;
}) {
  const withFlights = stay.product === 'hotel-flights';
  const returnSearch = draft ? params.toString() : undefined;
  const name = params.get('filterName')?.slice(0, 150) ?? '';
  const limit = params.get('maxPrice');
  const maxPrice = limit && /^\d{1,9}$/.test(limit) ? Number(limit) : null;
  const stars = (params.get('stars') ?? '')
    .split(',')
    .map(Number)
    .filter((value) => [3, 4, 5].includes(value));
  const queriedBoards = (params.get('boardBasis') ?? '').split(',');
  const boards = boardOptions.filter((board) => queriedBoards.includes(board));
  const selectedFacilities = (params.get('facilities') ?? '').split(',');
  const facilities = facilityOptions.filter((facility) => selectedFacilities.includes(facility));
  const minScore = [8, 9].includes(Number(params.get('score'))) ? Number(params.get('score')) : 0;
  const refundableOnly = params.get('refundable') === '1';
  const sort = params.get('sort') ?? initialSort ?? 'POPULAR';
  const perPerson = params.has('priceView')
    ? params.get('priceView') === 'perPerson'
    : Boolean(draft);
  function updateStay(next: PreviewStay) {
    if (!draft) {
      updateResultParams({
        checkIn: next.checkIn,
        exampleDeparture: next.exampleDeparture ? 'true' : undefined,
        departureAirport: next.departureAirport,
        additionalAirports: next.additionalAirports?.join(','),
        flightId: next.flightId,
        outboundTime: next.outboundTime,
        returnTime: next.returnTime,
      });
      return;
    }
    const airportCodes = [next.departureAirport, ...(next.additionalAirports ?? [])].map(
      (id) => canonicalSampleAirport[id],
    );
    updateResultParams({
      departureAirports: airportCodes.join(','),
      sampleDate: dates.includes(next.checkIn) && !next.exampleDeparture ? next.checkIn : undefined,
      flightId: next.flightId !== 'standard' ? next.flightId : undefined,
      outboundTime: next.outboundTime,
      returnTime: next.returnTime,
    });
  }
  const flightOptions = matchingPreviewFlights(stay);
  function changeFlightTime(key: 'outboundTime' | 'returnTime', value: string) {
    const time =
      value === 'morning' || value === 'afternoon' || value === 'evening' ? value : undefined;
    const next = { ...stay, [key]: time };
    const choices = matchingPreviewFlights(next);
    if (choices[0] && !choices.some((option) => option.id === next.flightId))
      next.flightId = choices[0].id;
    updateStay(next);
  }
  const [saved, setSaved] = useState<string[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const destination = previewDestinations.find((item) => item.id === stay.destination);
  const availableHotels = previewHotels.filter(
    (hotel) =>
      previewPackageAvailable(hotel, stay) &&
      (!stay.destination ||
        hotel.destination === stay.destination ||
        (destination &&
          (hotel.location + ' ' + hotel.name)
            .toLocaleLowerCase('en-GB')
            .includes(destination.name.toLocaleLowerCase('en-GB')))),
  );
  const guests = stay.rooms.reduce(
    (count, room) => count + room.adults + room.childrenAges.length,
    0,
  );
  const priceDivisor = perPerson ? guests : 1;
  const budget = maxPrice === null ? null : Math.round(maxPrice / priceDivisor);
  const stayLabel =
    travelDate(stay.checkIn) + ' · ' + stay.nights + (stay.nights === 1 ? ' night' : ' nights');
  const filtered = availableHotels.flatMap((hotel) => {
    const room = lowestRoom(hotel, refundableOnly, boards);
    if (
      !room ||
      hotel.reviewScore < minScore ||
      !facilities.every((facility) => hotel.facilities.includes(facility)) ||
      !hotel.name.toLocaleLowerCase('en-GB').includes(name.trim().toLocaleLowerCase('en-GB')) ||
      (stars.length && !stars.includes(hotel.stars))
    )
      return [];
    const total = resultPrice(hotel, stay, room);
    if (maxPrice !== null && total > maxPrice) return [];
    const href = previewHref(`/preview/hotels/${hotel.id}`, stay, {
      room: room.id,
      ...(returnSearch !== undefined ? { returnSearch } : {}),
    });
    const displayPrice = previewMoney(Math.round(total / priceDivisor));
    return [{ hotel, room, total, href, displayPrice }];
  });
  if (sort === 'PRICE_ASC' || sort === 'PRICE_DESC') {
    filtered.sort((a, b) => (a.total - b.total) * (sort === 'PRICE_ASC' ? 1 : -1));
  } else if (sort === 'RATING') {
    filtered.sort((a, b) => b.hotel.reviewScore - a.hotel.reviewScore);
  } else if (stay.product === 'hotel-flights') {
    filtered.sort(
      (a, b) =>
        Number(b.hotel.destination === 'amsterdam') - Number(a.hotel.destination === 'amsterdam'),
    );
  }
  function toggleChoice<T extends number | string>(key: string, selected: T[], value: T) {
    const next = selected.includes(value)
      ? selected.filter((item) => item !== value)
      : [...selected, value];
    updateResultParams({ [key]: next.join(',') });
  }
  const activeCount =
    Number(Boolean(name)) +
    Number(maxPrice !== null) +
    Number(withFlights && Boolean(stay.outboundTime)) +
    Number(withFlights && Boolean(stay.returnTime)) +
    stars.length +
    Number(refundableOnly) +
    facilities.length +
    boards.length +
    Number(minScore > 0);

  function resetFilters() {
    updateResultParams({
      filterName: undefined,
      maxPrice: undefined,
      outboundTime: undefined,
      returnTime: undefined,
      flightId: undefined,
      stars: undefined,
      facilities: undefined,
      boardBasis: undefined,
      score: undefined,
      refundable: undefined,
    });
  }

  const priceMode = draft ? (
    <div className={styles.priceSwitch}>
      <span>Per person</span>
      <button
        type="button"
        aria-label="Total price"
        aria-pressed={!perPerson}
        onClick={() => updateResultParams({ priceView: perPerson ? 'total' : 'perPerson' })}
      >
        <span className={styles.switchTrack} aria-hidden="true" />
        Total price
      </button>
    </div>
  ) : (
    <div className={styles.priceMode} role="group" aria-label="Show prices">
      <button
        type="button"
        aria-pressed={perPerson}
        onClick={() => updateResultParams({ priceView: 'perPerson' })}
      >
        Per person
      </button>
      <button
        type="button"
        aria-pressed={!perPerson}
        onClick={() => updateResultParams({ priceView: 'total' })}
      >
        Total price
      </button>
    </div>
  );
  function filterPanel(inMap: boolean, area?: MapArea) {
    // Panning changes the options and counts, never the underlying results or selected filters.
    const facetHotels = area
      ? availableHotels.filter((hotel) => inMapArea(hotel, area))
      : availableHotels;
    const boardCount = (board: string) =>
      facetHotels.filter((hotel) => hotel.rooms.some((room) => room.board === board)).length;
    const facilityCount = (facility: string) =>
      facetHotels.filter((hotel) => hotel.facilities.includes(facility)).length;
    const starCount = (rating: number) =>
      facetHotels.filter((hotel) => hotel.stars === rating).length;
    const scoreCount = (score: number) =>
      facetHotels.filter((hotel) => hotel.reviewScore >= score).length;
    const refundableCount = facetHotels.filter((hotel) =>
      hotel.rooms.some((room) => room.refundable),
    ).length;
    const maximum = facetHotels.reduce(
      (highest, hotel) =>
        hotel.rooms.reduce(
          (price, room) => Math.max(price, resultPrice(hotel, stay, room)),
          highest,
        ),
      inMap ? 0 : 250000,
    );
    const budgetLimit = Math.ceil(Math.max(maximum / priceDivisor, budget ?? 0) / 5000) * 5000;

    const option = inMap ? filterStyles.option : styles.checkbox;
    const optionText = inMap ? filterStyles.optionText : undefined;

    function countLabel(count: number) {
      return inMap ? (
        <span className={filterStyles.count} aria-hidden="true">
          {count}
        </span>
      ) : null;
    }
    function facilityOption(facility: string) {
      const count = facilityCount(facility);
      return (
        <label key={facility} className={option}>
          <input
            type="checkbox"
            checked={facilities.includes(facility)}
            disabled={!facilities.includes(facility) && !count}
            onChange={() => toggleChoice('facilities', facilities, facility)}
          />
          <span className={optionText}>{facility}</span>
          {countLabel(count)}
        </label>
      );
    }
    const poolFilter = (
      <FilterGroup title="Pool" mapIcon={inMap ? Waves : undefined}>
        {facilityOption('Outdoor pool')}
      </FilterGroup>
    );
    const flexibilityFilter = (
      <FilterGroup
        title={inMap ? 'Flexibility' : 'A little more flexibility'}
        mapIcon={inMap ? ShieldCheck : undefined}
      >
        <label className={option}>
          <input
            type="checkbox"
            checked={refundableOnly}
            disabled={inMap && !refundableOnly && !refundableCount}
            onChange={(event) =>
              updateResultParams({ refundable: event.target.checked ? '1' : undefined })
            }
          />
          <span className={optionText}>Free cancellation option</span>
          {countLabel(refundableCount)}
        </label>
      </FilterGroup>
    );
    const ratingFilter = (
      <FilterGroup
        title={inMap ? 'Star rating' : 'Hotel star rating'}
        mapIcon={inMap ? Star : undefined}
      >
        {[5, 4, 3].map((rating) => (
          <label key={rating} className={option}>
            <input
              type="checkbox"
              checked={stars.includes(rating)}
              disabled={inMap && !stars.includes(rating) && !starCount(rating)}
              onChange={() => toggleChoice('stars', stars, rating)}
            />
            {inMap ? (
              <span className={optionText}>{rating}-star hotel</span>
            ) : (
              <span aria-label={`${rating} stars`}>
                {Array.from({ length: rating }, (_, index) => (
                  <Star key={index} size={14} fill="currentColor" aria-hidden="true" />
                ))}
              </span>
            )}
            {countLabel(starCount(rating))}
          </label>
        ))}
      </FilterGroup>
    );
    const nameInput = (
      <div className={inMap ? filterStyles.searchInput : undefined}>
        <Search size={17} aria-hidden="true" />
        <input
          aria-label={inMap ? 'Hotel name' : undefined}
          value={name}
          maxLength={150}
          onChange={(event) => updateResultParams({ filterName: event.target.value }, true)}
          placeholder="Search hotel name"
        />
      </div>
    );
    const options = (
      <>
        {(!inMap || activeCount > 0) && (
          <div className={styles.filterTitle}>
            <h2>Filters</h2>
            {activeCount ? <span>{activeCount}</span> : null}
            {inMap && (
              <button type="button" onClick={resetFilters} className={styles.resetButton}>
                Reset filters
              </button>
            )}
          </div>
        )}
        <FilterGroup title="Popular filters" mapIcon={inMap ? Sparkles : undefined}>
          <div className={inMap ? filterStyles.popularFilters : styles.quickFilters}>
            {[4, 5].map((rating) => (
              <button
                key={rating}
                type="button"
                aria-pressed={stars.includes(rating)}
                disabled={!stars.includes(rating) && !starCount(rating)}
                onClick={() => toggleChoice('stars', stars, rating)}
              >
                {rating}-star hotel
              </button>
            ))}
            <button
              type="button"
              aria-pressed={minScore === 8}
              disabled={inMap && minScore !== 8 && !scoreCount(8)}
              onClick={() => updateResultParams({ score: minScore === 8 ? undefined : '8' })}
            >
              8+ guest score
            </button>
            <button
              type="button"
              aria-pressed={boards.includes('All inclusive')}
              disabled={!boards.includes('All inclusive') && !boardCount('All inclusive')}
              onClick={() => toggleChoice('boardBasis', boards, 'All inclusive')}
            >
              All inclusive
            </button>
            <button
              type="button"
              aria-pressed={facilities.includes('Private beach')}
              disabled={!facilities.includes('Private beach') && !facilityCount('Private beach')}
              onClick={() => toggleChoice('facilities', facilities, 'Private beach')}
            >
              Beach
            </button>
          </div>
        </FilterGroup>
        {inMap && flexibilityFilter}
        {inMap && poolFilter}
        <FilterGroup title="Board basis" mapIcon={inMap ? Utensils : undefined}>
          {boardOptions.map((board) => {
            const count = boardCount(board);
            return (
              <label key={board} className={option}>
                <input
                  type="checkbox"
                  checked={boards.includes(board)}
                  disabled={!count && !boards.includes(board)}
                  onChange={() => toggleChoice('boardBasis', boards, board)}
                />
                <span className={optionText}>{board}</span>
                <small className={inMap ? filterStyles.count : styles.filterCount}>{count}</small>
              </label>
            );
          })}
        </FilterGroup>
        {inMap && ratingFilter}
        {inMap ? (
          <FilterGroup title="Hotel name" mapIcon={Search}>
            {nameInput}
          </FilterGroup>
        ) : (
          <label className={styles.nameFilter}>
            Hotel name
            {nameInput}
          </label>
        )}
        {budgetLimit > 0 && (
          <FilterGroup title="Your budget" mapIcon={inMap ? CirclePoundSterling : undefined}>
            <p className={styles.budgetValue}>
              Up to <strong>{previewMoney(budget ?? budgetLimit)}</strong>
            </p>
            <input
              aria-label={
                withFlights ? 'Maximum sample holiday price' : 'Maximum sample stay price'
              }
              type="range"
              className={inMap ? filterStyles.budgetRange : undefined}
              min={0}
              max={budgetLimit}
              step={5000}
              value={budget ?? budgetLimit}
              onChange={(event) =>
                updateResultParams(
                  {
                    maxPrice:
                      Number(event.target.value) === budgetLimit
                        ? undefined
                        : String(Number(event.target.value) * priceDivisor),
                  },
                  true,
                )
              }
            />
            <div className={styles.rangeLabels}>
              <span>£0</span>
              <span>{previewMoney(budgetLimit)}</span>
            </div>
            <small>
              {perPerson
                ? 'Sample price per person'
                : withFlights
                  ? 'Illustrative hotel + flights total'
                  : 'Illustrative total for the stay'}
            </small>
          </FilterGroup>
        )}
        {!inMap && ratingFilter}
        {!inMap && flexibilityFilter}
        <FilterGroup title="Guest score" mapIcon={inMap ? ThumbsUp : undefined}>
          {[0, 8, 9].map((score) => (
            <label key={score} className={option}>
              <input
                type="radio"
                name={inMap ? 'map-rating' : 'preview-rating'}
                checked={minScore === score}
                disabled={inMap && score > 0 && minScore !== score && !scoreCount(score)}
                onChange={() => updateResultParams({ score: score ? String(score) : undefined })}
              />
              <span className={optionText}>
                {score ? `${score}+ out of 10` : 'Any guest score'}
              </span>
              {countLabel(scoreCount(score))}
            </label>
          ))}
        </FilterGroup>
        <FilterGroup title="Facilities" mapIcon={inMap ? Building2 : undefined}>
          {standardFacilities.map(facilityOption)}
        </FilterGroup>
        {!inMap && poolFilter}
        {withFlights ? (
          <FilterGroup title="Flight options" mapIcon={inMap ? Plane : undefined}>
            {(['outboundTime', 'returnTime'] as const).map((key) => (
              <label key={key} className={styles.timeFilter}>
                {key === 'outboundTime' ? 'Outbound departure time' : 'Return departure time'}
                <select
                  value={stay[key] ?? ''}
                  onChange={(event) => changeFlightTime(key, event.target.value)}
                >
                  <option value="">Any time</option>
                  <option value="morning">Morning · before 12:00</option>
                  <option value="afternoon">Afternoon · 12:00–17:59</option>
                  <option value="evening">Evening · from 18:00</option>
                </select>
              </label>
            ))}
            {!flightOptions.length ? <p>No sample flights match both times.</p> : null}
            {flightOptions.map((flight) => (
              <label key={flight.id} className={option}>
                <input
                  type="radio"
                  name={inMap ? 'map-flight' : 'preview-flight'}
                  checked={stay.flightId === flight.id}
                  onChange={() => updateStay({ ...stay, flightId: flight.id })}
                />
                <span className={optionText}>
                  {flight.label}
                  {flight.priceMinor ? ` (+${previewMoney(flight.priceMinor)} per traveller)` : ''}
                </span>
              </label>
            ))}
          </FilterGroup>
        ) : null}
      </>
    );
    return inMap ? (
      <aside
        className={`${filterStyles.filters} ${filterStyles.mapFilters} ${styles.mapFilters}`}
        aria-label="Filter sample hotels"
      >
        <MapPriceToggle
          perPerson={perPerson}
          onChange={(next) => updateResultParams({ priceView: next ? 'perPerson' : 'total' })}
        />
        {options}
      </aside>
    ) : (
      <div
        id="preview-filter-options"
        className={`${styles.filterPanel} ${filtersOpen ? styles.filterPanelOpen : ''}`}
      >
        {options}
      </div>
    );
  }
  const map = (
    <HotelResultsMap
      sample
      holidays={withFlights}
      total={filtered.length}
      places={filtered.map(({ hotel, room, total, displayPrice, href }) => ({
        id: hotel.id,
        latitude: hotel.latitude,
        longitude: hotel.longitude,
        name: hotel.name,
        location: hotel.location,
        stars: hotel.stars,
        reviewScore: hotel.reviewScore,
        reviewCount: hotel.reviewCount,
        image: hotel.image,
        href,
        price: displayPrice + (perPerson ? ' pp' : ''),
        priceAmount: total,
        stay: stayLabel,
        flightsIncluded: withFlights,
        board: room.board,
      }))}
      renderAreaFilters={(area) => filterPanel(true, area)}
      trigger={
        draft ? undefined : (
          <button type="button" className={styles.mapPreview}>
            <MapThumbnail />
            <MapPin
              className={styles.mapPin}
              size={33}
              fill="var(--primary)"
              color="var(--primary-foreground)"
              aria-hidden="true"
            />
            <span>Show on map</span>
          </button>
        )
      }
    />
  );
  return (
    <div
      className={draft ? styles.page + ' ' + styles.canonical : styles.page}
      lang="en"
      dir="ltr"
      data-hotel-results={draft ? undefined : true}
    >
      {!draft && (
        <section
          className={styles.searchBand}
          aria-label={withFlights ? 'Find your holiday' : 'Find your hotel'}
        >
          <div className={styles.inner}>
            <PreviewSearchForm
              key={JSON.stringify(stay)}
              initialStay={stay}
              onSearch={updatePreviewStay}
            />
          </div>
        </section>
      )}
      <div className={styles.resultsArea}>
        {!draft && withFlights && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm">
            <span>
              {stay.exampleDeparture
                ? 'Example departure on ' + travelDate(stay.checkIn) + '. '
                : ''}
              These sample holidays use illustrative fares.
            </span>
            <Link className="font-semibold underline" href={previewEnquiryHref(stay)}>
              Plan a real package enquiry
            </Link>
          </div>
        )}
        {withFlights && (dates.length > 0 || Boolean(stay.additionalAirports?.length)) && (
          <div className="mb-4 flex flex-wrap gap-4">
            {dates.length > 0 && (
              <label className="grid gap-1 text-sm">
                Compare flexible departure dates
                <select
                  className="rounded border bg-card p-2"
                  value={stay.checkIn}
                  onChange={(event) => {
                    updateStay({
                      ...stay,
                      checkIn: event.target.value,
                      exampleDeparture: undefined,
                    });
                  }}
                >
                  {dates.map((day) => (
                    <option key={day} value={day}>
                      {travelDate(day)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!!stay.additionalAirports?.length && (
              <label className="grid gap-1 text-sm">
                Compare your departure airports
                <select
                  className="rounded border bg-card p-2"
                  value={stay.departureAirport}
                  onChange={(event) => {
                    const options = [stay.departureAirport, ...(stay.additionalAirports ?? [])];
                    const selected = options.find((item) => item === event.target.value);
                    if (selected)
                      updateStay({
                        ...stay,
                        departureAirport: selected,
                        additionalAirports: options.filter(
                          (id) => id !== selected && id !== 'any',
                        ) as PreviewStay['additionalAirports'],
                      });
                  }}
                >
                  {[stay.departureAirport, ...stay.additionalAirports].map((code) => (
                    <option key={code} value={code}>
                      {previewAirports.find((row) => row.id === code)?.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        <div className={styles.headingRow}>
          <div className={styles.heading}>
            <h1 aria-live="polite">
              {draft
                ? filtered.length + (filtered.length === 1 ? ' holiday found' : ' holidays found')
                : withFlights
                  ? 'Holiday Results'
                  : 'Hotel Results'}
            </h1>
            {(!draft || activeCount > 0) && (
              <button type="button" onClick={resetFilters} className={styles.resetButton}>
                <RotateCcw size={14} aria-hidden="true" />
                Reset filters
              </button>
            )}
          </div>
          {!draft && (
            <p className={styles.resultCount} aria-live="polite">
              <strong>
                {filtered.length} {withFlights ? 'holidays found' : 'hotels'}
              </strong>
              {destination ? ` in ${destination.name}` : ' to explore'}
            </p>
          )}
          {!draft && withFlights && priceMode}
          <label className={styles.sort}>
            Sort by
            <select
              value={sort}
              onChange={(event) =>
                updateResultParams({ sort: event.target.value, page: undefined })
              }
            >
              <option value="POPULAR">Most popular</option>
              <option value="PRICE_ASC">Price: low to high</option>
              <option value="PRICE_DESC">Price: high to low</option>
              <option value="RATING">Guest rating</option>
            </select>
          </label>
          {draft && map}
        </div>
        {draft && (
          <p className={styles.canonicalNotice}>
            Sample holidays · Illustrative fares, photos and reviews
            {stay.exampleDeparture ? ' · Example departure ' + travelDate(stay.checkIn) : ''}.{' '}
            <Link href={previewEnquiryHref(stay)}>Plan a real package enquiry</Link>
          </p>
        )}
        <div className={styles.layout}>
          <aside className={styles.sidebar} aria-label="Filter sample hotels">
            {draft ? priceMode : map}

            <button
              type="button"
              className={styles.mobileFiltersButton}
              aria-expanded={filtersOpen}
              aria-controls="preview-filter-options"
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <SlidersHorizontal size={17} aria-hidden="true" />
              Filters{activeCount ? ` (${activeCount})` : ''}
              <span>{filtersOpen ? 'Hide' : 'Show'}</span>
            </button>
            {filterPanel(false)}
          </aside>
          <section
            className={styles.hotelList}
            aria-label={withFlights ? 'Sample holidays' : 'Sample hotels'}
          >
            {!draft && (
              <p className={styles.sampleNotice}>
                Sample prices cover {stay.nights} {stay.nights === 1 ? 'night' : 'nights'} in{' '}
                {stay.rooms.length} {stay.rooms.length === 1 ? 'room' : 'rooms'}
                {withFlights ? ' and return flights for all selected travellers' : ''}. Photos and
                reviews are illustrative.
              </p>
            )}
            {filtered.length ? (
              filtered.map(({ hotel, ...deal }, index) => (
                <HotelCard
                  key={hotel.id}
                  hotel={hotel}
                  stay={stay}
                  stayLabel={stayLabel}
                  {...deal}
                  saved={saved.includes(hotel.id)}
                  onSave={() =>
                    setSaved(
                      saved.includes(hotel.id)
                        ? saved.filter((id) => id !== hotel.id)
                        : [...saved, hotel.id],
                    )
                  }
                  priority={index === 0}
                  perPerson={perPerson}
                  canonical={Boolean(draft)}
                />
              ))
            ) : (
              <div className={styles.empty}>
                <SearchX size={36} aria-hidden="true" />
                <h2>No hotels match these filters</h2>
                <p>Try a different destination or give yourself a few more options.</p>
                <button type="button" className={styles.primaryButton} onClick={resetFilters}>
                  Clear filters
                </button>
                <Link
                  href={
                    draft
                      ? holidayResultsHref(
                          {
                            ...draft,
                            destination: '',
                            destinationLabel: undefined,
                            destinationCountryCode: undefined,
                            destinationRegion: undefined,
                            hotelId: undefined,
                            hotelName: undefined,
                          },
                          initialSort,
                        )
                      : previewHref('/preview/hotels', { ...stay, destination: '' })
                  }
                >
                  Explore all destinations
                </Link>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
