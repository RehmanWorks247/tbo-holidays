'use client';

import { type FlightOffer, ukPassengerAirports } from '@hotel/contracts';
import {
  CalendarCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  Luggage,
  Moon,
  Plane,
  PlaneLanding,
  PlaneTakeoff,
  RotateCw,
  SlidersHorizontal,
  TicketsPlane,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useId, useMemo, useRef, useState } from 'react';

import { FlightError } from '@/features/flights/flight-error';
import {
  FlightCarrier,
  flightDurationMinutes,
  FlightItinerary,
  formatFlightDuration,
} from '@/features/flights/flight-itinerary';
import { formatMoney } from '@/lib/format-money';
import type { SiteLocale } from '@/lib/site-preferences';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import { flightDifference } from './flight-difference';
import styles from './holiday-flight-list.module.css';
import type { HolidayFlightOffer, HolidayFlightOffers } from './use-holiday-flight-offers';

const filterGroups = [
  { id: 'returnTo', title: 'Return to', icon: PlaneLanding },
  { id: 'baggage', title: 'Checked baggage', icon: Luggage },
  { id: 'airports', title: 'Departure airports', icon: PlaneTakeoff },
  { id: 'airlines', title: 'Airlines', icon: TicketsPlane },
  { id: 'connections', title: 'Connections', icon: Plane },
  { id: 'times', title: 'Outbound times', icon: PlaneTakeoff },
  { id: 'inboundTimes', title: 'Inbound times', icon: PlaneLanding },
] as const;
type FilterGroup = (typeof filterGroups)[number]['id'];
type Filters = Partial<Record<FilterGroup, string[]>> & {
  hideRedEye?: boolean;
  maximumMinutes?: number;
};
export const flightPageSize = 10;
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
    returnTo: offer.segments[1]?.at(-1)?.destination === airport ? ['same'] : [],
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

// Calculate all of the minimum fares in one pass. A fare can contribute to a
// filter's options if it matches every other active filter.
function filterFlights(rows: Row[], filters: Filters) {
  const options = new Map<FilterGroup, Map<string, FlightOffer | undefined>>();
  for (const { id } of filterGroups) {
    const values = new Map<string, FlightOffer | undefined>();
    if (id === 'times' || id === 'inboundTimes')
      times.forEach((_, i) => values.set(String(i), undefined));
    if (id === 'returnTo') values.set('same', undefined);
    options.set(id, values);
  }
  const filtered: Row[] = [];
  let daytime: FlightOffer | undefined;
  for (const row of rows) {
    const misses = filterGroups.filter(({ id }) => {
      const choices = filters[id];
      return choices?.length && !choices.some((value) => row.facets[id].includes(value));
    });
    const tooLong =
      filters.maximumMinutes !== undefined &&
      (row.longestJourney === undefined || row.longestJourney > filters.maximumMinutes);
    if (!tooLong && !misses.length && !row.redEye && !daytime) daytime = row.offer;
    const hidden = tooLong || (filters.hideRedEye && row.redEye);
    if (!misses.length && !hidden) filtered.push(row);
    // Offers are already sorted by ascending fare.
    for (const { id } of filterGroups) {
      const group = options.get(id)!;
      const matches = !hidden && (!misses.length || (misses.length === 1 && misses[0]?.id === id));
      for (const value of row.facets[id]) {
        if (matches && !group.get(value)) group.set(value, row.offer);
        else if (!group.has(value)) group.set(value, undefined);
      }
    }
  }
  return { filtered, options, daytime };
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

function optionLabel(group: FilterGroup, value: string) {
  switch (group) {
    case 'returnTo':
      return 'Return to same airport';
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
  showPerPerson?: boolean;
  groupBags: boolean;
  onGroupBagsChange: (checked: boolean) => void;
};

function FlightFilterGroup({
  group: { id, title, icon: Icon },
  options,
  filters,
  perPerson,
  reference,
  locale,
  onToggle,
  children,
}: {
  group: (typeof filterGroups)[number];
  options: Map<string, FlightOffer | undefined>;
  filters: Filters;
  perPerson: boolean;
  reference?: FlightOffer;
  locale: SiteLocale;
  onToggle: (group: FilterGroup, value: string) => void;
  children?: ReactNode;
}) {
  const groupId = useId();
  if (id === 'connections' && options.size === 1 && options.has('0')) return null;
  const sorted = [...options].sort(([a], [b]) =>
    optionLabel(id, a).localeCompare(optionLabel(id, b), 'en', { numeric: true }),
  );
  if (id === 'times' || id === 'inboundTimes') sorted.sort(([a], [b]) => Number(a) - Number(b));
  return (
    <details className={styles.group} open>
      <summary>
        {id === 'baggage' ? 'Luggage' : id === 'airports' ? 'Departure from' : title}
        <Icon size={17} aria-hidden="true" />
        <ChevronDown className={styles.chevron} size={16} aria-hidden="true" />
      </summary>
      <fieldset aria-label={title}>
        {children}
        {sorted.map(([value, lowest], index) => {
          const checked = filters[id]?.includes(value) ?? false;
          const difference = lowest && flightDifference(lowest, reference, locale, perPerson);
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
                {id === 'airlines' ? <FlightCarrier airline={value} /> : label}
                {range && <small id={hintId + '-time'}>{range}</small>}
              </span>
              {difference && (
                <span className={styles.filterPrice} id={hintId + '-price'}>
                  {difference}
                  <span className="sr-only">
                    {perPerson ? ' per person' : ' for your whole party'}
                  </span>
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
  row: { offer, airport, departure, facets },
  perPerson,
  selected,
  airportNames,
  onChoose,
  href,
  locale,
}: Pick<Props, 'selected' | 'airportNames' | 'onChoose'> & {
  row: Row;
  perPerson: boolean;
  href: string;
  locale: SiteLocale;
}) {
  const isSelected = selected?.offerId === offer.offerId;
  const fareOnly = href.startsWith('/flights/review?');
  const difference = flightDifference(offer, selected, locale, perPerson);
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
        <div className={styles.badges}>
          <span className={styles.fareTerm} data-restricted={!offer.refundable || undefined}>
            <CalendarCheck size={14} aria-hidden="true" />
            {offer.refundable ? 'Refundable fare' : 'Non-refundable fare'}
          </span>
          <span className={styles.fareTerm}>
            <CircleCheck size={14} aria-hidden="true" />
            {facets.returnTo.length ? 'Same airport return' : 'Different return airport'}
          </span>
        </div>
        <div className={styles.price}>
          <strong>
            {isSelected ? (
              'Selected'
            ) : difference ? (
              <>
                {difference}
                {perPerson && <small> pp</small>}
              </>
            ) : selected ? (
              'Same price'
            ) : (
              formatMoney(offer.price, locale)
            )}
          </strong>
          <span>
            {selected ? formatMoney(offer.price, locale) + ' total' : 'Flight total'}
            {!isSelected && onChoose && (
              <button type="button" className={styles.select} onClick={() => onChoose(offer)}>
                Select flight
              </button>
            )}
          </span>
        </div>
        <Link
          prefetch={false}
          className={styles.continue}
          href={href}
          aria-label={
            'Continue with ' +
            departure +
            ' flight from ' +
            name +
            (fareOnly ? ' only' : ' and hotel')
          }
        >
          {fareOnly ? 'Continue with flight only' : 'Continue'}
        </Link>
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
        <small className="sr-only" id={hintId}>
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
  showPerPerson = true,
  groupBags,
  onGroupBagsChange,
}: Props) {
  const { locale, setCurrency } = useSitePreferences();
  const [filters, setFilters] = useState<Filters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [requestedPage, setPage] = useState(1);
  const resultsRef = useRef<HTMLDivElement>(null);
  const filterId = useId();
  const redEyeHint = useId();
  const rows = useMemo(() => search.offers.map(describeOffer), [search.offers]);
  const { filtered, options, daytime } = useMemo(
    () => filterFlights(rows, filters),
    [rows, filters],
  );
  const perPerson =
    showPerPerson && rows.every(({ offer }) => offer.averagePerTraveller !== undefined);
  const daytimeDifference = daytime && flightDifference(daytime, selected, locale, perPerson);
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
  const pageCount = Math.ceil(ordered.length / flightPageSize);
  const page = Math.min(requestedPage, Math.max(1, pageCount));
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
      <div className={styles.toolbar}>
        <p role="status">{flightCount(search, filtered.length)}</p>
        {hasOffers && (
          <span className={styles.caption}>
            {search.staging && 'Staging fares · '}Flight differences{' '}
            {perPerson ? 'per person' : 'for your group'}
            {selected && ' · Stay lengths from ' + selected.segments[0]?.[0]?.origin} · Local times
          </span>
        )}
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
                options={options.get(group.id)!}
                filters={filters}
                perPerson={perPerson}
                reference={selected}
                locale={locale}
                onToggle={toggleFilter}
              >
                {group.id === 'baggage' && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={groupBags}
                        onChange={(event) => onGroupBagsChange(event.target.checked)}
                      />
                      Add checked bags for all passengers
                    </label>
                    {groupBags && (
                      <small>Choose bags and check the cost at review, where available.</small>
                    )}
                  </>
                )}
              </FlightFilterGroup>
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
                    aria-label="Hide red-eye flights"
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
                  {daytimeDifference && (
                    <span className={styles.filterPrice}>{daytimeDifference}</span>
                  )}
                </label>
                <small className="sr-only" id={redEyeHint}>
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
          {ordered.slice((page - 1) * flightPageSize, page * flightPageSize).map((row) => (
            <FlightOfferCard
              key={row.offer.offerId}
              row={row}
              perPerson={perPerson}
              selected={selected}
              airportNames={airportNames}
              locale={locale}
              onChoose={onChoose}
              href={continueHref(row.offer)}
            />
          ))}
          <FlightPages page={page} pageCount={pageCount} onChange={changePage} />
        </div>
      </div>
    </section>
  );
}

export function FlightPages({
  page,
  pageCount,
  onChange,
}: {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
}) {
  if (pageCount <= 1) return null;
  const pages = [...new Set([1, page - 1, page, page + 1, pageCount])]
    .filter((n) => n >= 1 && n <= pageCount)
    .sort((a, b) => a - b);
  return (
    <nav className={styles.pages} aria-label="Flight results pages">
      <button
        type="button"
        aria-label="Previous flight page"
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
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
            onClick={() => onChange(n)}
          >
            {n}
          </button>
        </span>
      ))}
      <button
        type="button"
        aria-label="Next flight page"
        disabled={page === pageCount}
        onClick={() => onChange(page + 1)}
      >
        <ChevronRight size={17} />
      </button>
    </nav>
  );
}
