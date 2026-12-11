'use client';

import { type FlightOffer, formatMinorAmount, ukPassengerAirports } from '@hotel/contracts';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Luggage,
  Moon,
  Plane,
  PlaneTakeoff,
  RotateCw,
  SlidersHorizontal,
  TicketsPlane,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';

import { FlightError } from '@/features/flights/flight-error';
import {
  flightDurationMinutes,
  FlightItinerary,
  formatFlightDuration,
} from '@/features/flights/flight-itinerary';
import { formatMoney } from '@/lib/format-money';
import type { SiteLocale } from '@/lib/site-preferences';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import styles from './holiday-flight-list.module.css';
import type { HolidayFlightOffer, HolidayFlightOffers } from './use-holiday-flight-offers';

const filterGroups = [
  { id: 'connections', title: 'Connections', icon: Plane },
  { id: 'baggage', title: 'Checked baggage', icon: Luggage },
  { id: 'airports', title: 'Departure airports', icon: PlaneTakeoff },
  { id: 'airlines', title: 'Airlines', icon: TicketsPlane },
  { id: 'times', title: 'Outbound times', icon: Clock3 },
  { id: 'inboundTimes', title: 'Inbound times', icon: Clock3 },
] as const;
type FilterGroup = (typeof filterGroups)[number]['id'];
type Filters = Partial<Record<FilterGroup, string[]>> & {
  hideRedEye?: boolean;
  maximumMinutes?: number;
};
const batchSize = 12;
const airportLabels: Readonly<Record<string, string>> = ukPassengerAirports;
const times = [
  { name: 'Early morning', start: '00:00', end: '06:59' },
  { name: 'Morning', start: '07:00', end: '11:59' },
  { name: 'Afternoon', start: '12:00', end: '17:59' },
  { name: 'Evening', start: '18:00', end: '20:59' },
  { name: 'Late evening', start: '21:00', end: '23:59' },
] as const;

function timeBand(departure?: string) {
  if (!departure) return [];
  const time = departure.slice(11, 16);
  return [String(times.findIndex(({ end }) => time <= end))];
}

function describeOffer(offer: HolidayFlightOffer) {
  const outbound = offer.segments[0]?.[0];
  const airport = outbound?.origin ?? '';
  const departure = outbound?.departure.slice(11, 16) ?? '';
  const connections = Math.max(...offer.segments.map((leg) => leg.length - 1));
  const segments = offer.segments.flat();
  const airlines = [...new Set(segments.map((segment) => segment.airline))];
  const allowance = outbound?.checkedBaggage;
  const baggage =
    allowance && segments.every((s) => s.checkedBaggage === allowance) ? [allowance] : [];
  const redEye = segments.some(
    ({ departure, arrival }) =>
      departure.slice(11, 16) >= '21:00' &&
      arrival.slice(11, 16) < '09:00' &&
      arrival.slice(0, 10) > departure.slice(0, 10),
  );
  const durations = offer.segments.map((leg) => {
    const first = leg[0];
    const last = leg.at(-1);
    return first && last && flightDurationMinutes(first.departure, last.arrival);
  });
  const longestJourney =
    durations.length === 2 && durations.every((value) => value !== undefined)
      ? Math.max(...durations)
      : undefined;
  const facets = {
    airports: [airport],
    connections: [String(connections)],
    airlines,
    times: timeBand(outbound?.departure),
    inboundTimes: timeBand(offer.segments[1]?.[0]?.departure),
    baggage,
  };
  return { offer, airport, departure, facets, redEye, longestJourney };
}

type Row = ReturnType<typeof describeOffer>;

function matchesFilters(row: Row, filters: Filters, except?: FilterGroup) {
  if (filters.hideRedEye && row.redEye) return false;
  if (
    filters.maximumMinutes !== undefined &&
    (row.longestJourney === undefined || row.longestJourney > filters.maximumMinutes)
  )
    return false;
  return filterGroups.every(({ id }) => {
    const choices = filters[id];
    return (
      id === except || !choices?.length || choices.some((value) => row.facets[id].includes(value))
    );
  });
}

// Option prices account for the other active filters. An airport with no
// matching itinerary stays visible so the traveller can change their filters.
function facetOptions(rows: Row[], group: FilterGroup, filters: Filters) {
  const options = new Map<string, FlightOffer['price'] | undefined>();
  for (const row of rows) {
    const matches = matchesFilters(row, filters, group);
    for (const value of row.facets[group]) {
      if (!options.has(value)) options.set(value, undefined);
      const lowest = options.get(value);
      if (matches && (!lowest || row.offer.price.totalAmount < lowest.totalAmount)) {
        options.set(value, row.offer.price);
      }
    }
  }
  return [...options].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
}

function flightCount(search: HolidayFlightOffers, matching: number) {
  if (search.offers.length) {
    const count = matching + (matching === 1 ? ' return flight' : ' return flights');
    return search.searching ? count + ' · Checking more flights…' : count;
  }
  if (search.loading || search.searching) return 'Checking return flights…';
  if (!search.error && !search.expired)
    return search.failures.length
      ? 'No return flights were found from the other departure airports.'
      : 'No return flights are available for this stay.';
}

function priceDifference(
  price: FlightOffer['price'],
  reference: FlightOffer['price'] | undefined,
  locale: SiteLocale,
) {
  if (!reference || reference.currency !== price.currency) return;
  const amount = price.totalAmount - reference.totalAmount;
  if (amount === 0) return;
  return (amount > 0 ? '+' : '−') + formatMinorAmount(Math.abs(amount), price.currency, locale);
}

function optionLabel(group: FilterGroup, value: string) {
  switch (group) {
    case 'airports':
      return airportLabels[value] || value;
    case 'connections':
      return value === '0'
        ? 'No connections'
        : value + (value === '1' ? ' connection' : ' connections');
    case 'times':
    case 'inboundTimes':
      return times[Number(value)]?.name ?? value;
    default:
      return value;
  }
}

type Props = {
  search: HolidayFlightOffers;
  selected?: HolidayFlightOffer;
  airportNames?: ReadonlyMap<string, string>;
  continueHref: (offer: HolidayFlightOffer) => string;
  onChoose?: (offer: HolidayFlightOffer) => void;
  onCurrencyChange?: (currency: HolidayFlightOffers['currency']) => void;
  lengths?: ReactNode;
};

function FlightFilterGroup({
  group: { id, title, icon: Icon },
  rows,
  filters,
  reference,
  locale,
  onToggle,
}: {
  group: (typeof filterGroups)[number];
  rows: Row[];
  filters: Filters;
  reference?: FlightOffer['price'];
  locale: SiteLocale;
  onToggle: (group: FilterGroup, value: string) => void;
}) {
  const groupId = useId();
  const options = facetOptions(rows, id, filters);
  if (!options.length) return null;
  return (
    <details className={styles.group} open>
      <summary>
        {title}
        <Icon size={17} aria-hidden="true" />
        <ChevronDown className={styles.chevron} size={16} aria-hidden="true" />
      </summary>
      <fieldset aria-label={title}>
        {options.map(([value, lowest], index) => {
          const checked = filters[id]?.includes(value) ?? false;
          const difference = lowest && priceDifference(lowest, reference, locale);
          const band = id === 'times' || id === 'inboundTimes' ? times[Number(value)] : undefined;
          const range = band && band.start + '–' + band.end;
          const label = optionLabel(id, value);
          const hintId = groupId + '-' + index;
          const descriptions = [range && hintId + '-time', difference && hintId + '-price']
            .filter(Boolean)
            .join(' ');
          return (
            <label key={value}>
              <input
                type="checkbox"
                aria-label={label}
                aria-describedby={descriptions || undefined}
                checked={checked}
                disabled={!checked && !lowest}
                onChange={() => onToggle(id, value)}
              />
              <span>
                {label}
                {range && <small id={hintId + '-time'}>{range}</small>}
              </span>
              {difference && (
                <span className={styles.filterPrice} id={hintId + '-price'}>
                  {difference}
                  <span className="sr-only"> for your whole party</span>
                </span>
              )}
            </label>
          );
        })}
      </fieldset>
    </details>
  );
}

function FlightOfferCard({
  row: { offer, airport, departure },
  selected,
  airportNames,
  onChoose,
  href,
  locale,
}: Pick<Props, 'selected' | 'airportNames' | 'onChoose'> & {
  row: Row;
  href: string;
  locale: SiteLocale;
}) {
  const isSelected = selected?.offerId === offer.offerId;
  const difference = priceDifference(offer.price, selected?.price, locale);
  const name = airportLabels[airport] ?? airportNames?.get(airport) ?? airport;
  return (
    <article className={styles.card} aria-label={'Return flight from ' + name + ' at ' + departure}>
      <div className={styles.itinerary}>
        <FlightItinerary
          legs={offer.segments}
          layout="holiday"
          locale={locale}
          airportNames={airportNames}
        />
      </div>
      <div className={styles.action}>
        {offer.refundable && <span className={styles.fareTerm}>Refundable fare</span>}
        <div className={styles.price}>
          {isSelected ? (
            <strong className={styles.selected}>
              <Check size={19} aria-hidden="true" />
              Selected
            </strong>
          ) : (
            difference && <strong>{difference}</strong>
          )}
          {isSelected || difference ? (
            <span>{formatMoney(offer.price, locale)} total</span>
          ) : (
            <strong>{formatMoney(offer.price, locale)} total</strong>
          )}
        </div>
        <Link
          prefetch={false}
          className={styles.continue}
          href={href}
          aria-label={'Continue with ' + departure + ' flight from ' + name}
        >
          Continue
        </Link>
        {!isSelected && onChoose && (
          <button type="button" className={styles.select} onClick={() => onChoose(offer)}>
            Select flight
          </button>
        )}
      </div>
    </article>
  );
}

function JourneyDurationFilter({
  rows,
  maximum,
  onChange,
}: {
  rows: Row[];
  maximum?: number;
  onChange: (value: number | undefined) => void;
}) {
  const hintId = useId();
  const durations = rows.flatMap(({ longestJourney }) =>
    longestJourney === undefined ? [] : [longestJourney],
  );
  if (!durations.length) return null;
  const shortest = Math.min(...durations);
  const longest = Math.max(...durations);
  // The unrestricted end also includes offers without offset-qualified timings.
  const unrestricted = longest + (durations.length < rows.length ? 1 : 0);
  const text =
    maximum === undefined ? 'Any duration' : 'Up to ' + formatFlightDuration(maximum) + ' each way';
  return (
    <details className={styles.group} open>
      <summary>
        Journey duration <Clock3 size={17} aria-hidden="true" />
        <ChevronDown className={styles.chevron} size={16} aria-hidden="true" />
      </summary>
      <div className={styles.durationFilter}>
        <strong>{text}</strong>
        <input
          type="range"
          aria-label="Maximum journey duration"
          aria-valuetext={text}
          aria-describedby={hintId}
          min={shortest}
          max={unrestricted}
          disabled={shortest === unrestricted}
          value={maximum ?? unrestricted}
          onChange={(event) => {
            const value = Number(event.target.value);
            onChange(value === unrestricted ? undefined : value);
          }}
        />
        <div className={styles.durationLimits}>
          <span>{formatFlightDuration(shortest)}</span>
          <span>{formatFlightDuration(longest)}</span>
        </div>
        <small id={hintId}>
          Includes connections in each direction. A time limit shows journeys with confirmed
          durations.
        </small>
      </div>
    </details>
  );
}

export function HolidayFlightList({
  search,
  selected,
  airportNames,
  continueHref,
  onChoose,
  onCurrencyChange,
  lengths,
}: Props) {
  const { locale, setCurrency } = useSitePreferences();
  const [filters, setFilters] = useState<Filters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [requestedPage, setPage] = useState(1);
  const resultsRef = useRef<HTMLDivElement>(null);
  const filterId = useId();
  const redEyeHint = useId();
  const rows = useMemo(() => search.offers.map(describeOffer), [search.offers]);
  const filtered = rows.filter((row) => matchesFilters(row, filters));
  const active =
    filterGroups.reduce((count, { id }) => count + (filters[id]?.length ?? 0), 0) +
    Number(Boolean(filters.hideRedEye)) +
    Number(filters.maximumMinutes !== undefined);
  const ordered = selected
    ? [
        ...filtered.filter((row) => row.offer.offerId === selected.offerId),
        ...filtered.filter((row) => row.offer.offerId !== selected.offerId),
      ]
    : filtered;
  const pageCount = Math.ceil(ordered.length / batchSize);
  const page = Math.min(requestedPage, Math.max(1, pageCount));
  const pages = [...new Set([1, page - 1, page, page + 1, pageCount])]
    .filter((n) => n >= 1 && n <= pageCount)
    .sort((a, b) => a - b);
  function changePage(next: number) {
    setPage(next);
    resultsRef.current?.scrollIntoView({ block: 'start' });
    resultsRef.current?.focus({ preventScroll: true });
  }
  function toggleFilter(group: FilterGroup, value: string) {
    setFilters((current) => {
      const choices = current[group] ?? [];
      return {
        ...current,
        [group]: choices.includes(value)
          ? choices.filter((choice) => choice !== value)
          : [...choices, value],
      };
    });
    setPage(1);
  }
  const hasOffers = rows.length > 0;
  const alternativeCurrency = search.availableCurrency;
  const validationError = search.error && !search.failures.length ? search.error : undefined;
  const failedAirports = [
    ...new Set(search.failures.map(({ origin }) => airportLabels[origin] || origin)),
  ];
  return (
    <section className={styles.list} aria-label="Flight results">
      {hasOffers && (
        <button
          type="button"
          className={styles.filterToggle}
          aria-expanded={showFilters}
          aria-controls={filterId}
          onClick={() => setShowFilters(!showFilters)}
        >
          <SlidersHorizontal size={16} aria-hidden="true" /> Flight filters
          {active ? ' (' + active + ')' : ''}
        </button>
      )}
      <div className={styles.layout} data-has-offers={hasOffers || undefined}>
        {hasOffers && (
          <aside
            id={filterId}
            className={styles.filters}
            data-open={showFilters || undefined}
            aria-label="Filter flights"
          >
            {filterGroups.map((group) => (
              <FlightFilterGroup
                key={group.id}
                group={group}
                rows={rows}
                filters={filters}
                reference={selected?.price}
                locale={locale}
                onToggle={toggleFilter}
              />
            ))}
            <JourneyDurationFilter
              rows={rows}
              maximum={filters.maximumMinutes}
              onChange={(maximumMinutes) => {
                setFilters((current) => ({ ...current, maximumMinutes }));
                setPage(1);
              }}
            />
            <details className={styles.group} open>
              <summary>
                Red-eye flights <Moon size={17} aria-hidden="true" />
                <ChevronDown className={styles.chevron} size={16} aria-hidden="true" />
              </summary>
              <fieldset aria-label="Red-eye flights">
                <label>
                  <input
                    type="checkbox"
                    checked={filters.hideRedEye ?? false}
                    disabled={!filters.hideRedEye && !rows.some((row) => row.redEye)}
                    aria-describedby={redEyeHint}
                    onChange={(event) => {
                      const hideRedEye = event.target.checked;
                      setFilters((current) => ({ ...current, hideRedEye }));
                      setPage(1);
                    }}
                  />
                  Hide red-eye flights
                </label>
                <small id={redEyeHint}>
                  Excludes flights with a segment leaving at or after 21:00 and arriving before
                  09:00 on a later local date.
                </small>
              </fieldset>
            </details>
            {active > 0 && (
              <button
                type="button"
                className={styles.textAction}
                onClick={() => {
                  setFilters({});
                  setPage(1);
                }}
              >
                Clear filters
              </button>
            )}
          </aside>
        )}
        <div className={styles.results} ref={resultsRef} tabIndex={-1}>
          {lengths}
          {!hasOffers && search.origins.length > 0 && (
            <details className={styles.searchedAirports} open={search.origins.length <= 6}>
              <summary>Departure airports in this search ({search.origins.length})</summary>
              <ul>
                {search.origins.map((code) => (
                  <li key={code}>{airportLabels[code] || airportNames?.get(code) || code}</li>
                ))}
              </ul>
            </details>
          )}
          {validationError ? (
            <p role="alert" className={styles.notice}>
              {validationError.message}
            </p>
          ) : search.error ? (
            <FlightError error={search.error} />
          ) : null}
          {alternativeCurrency && alternativeCurrency !== search.currency && (
            <button
              type="button"
              className={styles.textAction}
              onClick={() => (onCurrencyChange ?? setCurrency)(alternativeCurrency)}
            >
              Show fares in {alternativeCurrency}
            </button>
          )}
          {search.expired && (
            <p role="status" className={styles.notice}>
              Some flight fares have expired. Refresh to check current prices.
            </p>
          )}
          {failedAirports.length > 0 && failedAirports.length < search.origins.length && (
            <p role="status" className={styles.notice}>
              Couldn’t check flights from {failedAirports.join(', ')}.
            </p>
          )}
          <div className={styles.toolbar}>
            <p role="status">{flightCount(search, filtered.length)}</p>
            {!search.loading && !validationError && (
              <button
                type="button"
                className={styles.textAction}
                disabled={search.searching}
                onClick={search.refresh}
              >
                <RotateCw size={14} aria-hidden="true" />
                {search.failures.length ? 'Retry unavailable airports' : 'Refresh flights'}
              </button>
            )}
          </div>
          {hasOffers && (
            <p className={styles.caption}>
              {search.staging && 'Staging fares. '}Flight fares and price differences are for your
              whole party. All times are local.
            </p>
          )}
          {hasOffers && !filtered.length && (
            <div className={styles.notice}>
              <p>
                {search.searching
                  ? 'Checking the remaining departures…'
                  : 'No flights match these filters.'}
              </p>
              <button type="button" className={styles.textAction} onClick={() => setFilters({})}>
                Show all flights
              </button>
            </div>
          )}
          {ordered.slice((page - 1) * batchSize, page * batchSize).map((row) => (
            <FlightOfferCard
              key={row.offer.offerId}
              row={row}
              selected={selected}
              airportNames={airportNames}
              locale={locale}
              onChoose={onChoose}
              href={continueHref(row.offer)}
            />
          ))}
          {pageCount > 1 && (
            <nav className={styles.pages} aria-label="Flight results pages">
              <button
                type="button"
                aria-label="Previous flight page"
                disabled={page === 1}
                onClick={() => changePage(page - 1)}
              >
                <ChevronLeft size={17} />
              </button>
              {pages.map((n, i) => (
                <span key={n}>
                  {i > 0 && n - pages[i - 1]! > 1 && <span aria-hidden="true">…</span>}
                  <button
                    type="button"
                    aria-current={n === page ? 'page' : undefined}
                    aria-label={'Flight page ' + n}
                    onClick={() => changePage(n)}
                  >
                    {n}
                  </button>
                </span>
              ))}
              <button
                type="button"
                aria-label="Next flight page"
                disabled={page === pageCount}
                onClick={() => changePage(page + 1)}
              >
                <ChevronRight size={17} />
              </button>
            </nav>
          )}
        </div>
      </div>
    </section>
  );
}
