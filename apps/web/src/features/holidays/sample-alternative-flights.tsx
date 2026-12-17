'use client';

import { ukPassengerAirports } from '@hotel/contracts';
import {
  CalendarCheck,
  ChevronDown,
  CircleCheck,
  Moon,
  PlaneLanding,
  PlaneTakeoff,
  SlidersHorizontal,
} from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';

import { HolidayLeg } from '@/features/flights/flight-itinerary';
import itineraryStyles from '@/features/flights/flight-itinerary.module.css';
import {
  getPreviewFlight,
  matchingPreviewFlights,
  matchingSampleOrigin,
  type PreviewFlight,
  previewStayPrice,
  sampleOriginsForDestination,
} from '@/features/hotel-search/data/preview-flights';
import {
  type PreviewHotel,
  previewMoney,
  type PreviewRoom,
  type PreviewStay,
} from '@/features/hotel-search/data/preview-hotels';

import { FlightPages, flightPageSize } from './holiday-flight-list';
import styles from './holiday-flight-list.module.css';
import sample from './sample-alternative-flights.module.css';

export function SampleItinerary({ flight, compact }: { flight: PreviewFlight; compact?: boolean }) {
  const airportNames = new Map([[flight.outbound.toCode, flight.outbound.to]]);
  return (
    <div className={itineraryStyles.itinerary} data-compact={compact || undefined}>
      {[flight.outbound, flight.inbound].map((leg, index) => (
        <HolidayLeg
          key={leg.number}
          inbound={index === 1}
          compact={compact}
          locale="en-GB"
          airportNames={airportNames}
          directDuration={leg.duration}
          segments={[
            {
              origin: leg.fromCode,
              destination: leg.toCode,
              departure: leg.departureDate + 'T' + leg.departure + ':00',
              arrival: leg.arrivalDate + 'T' + leg.arrival + ':00',
              airline: flight.airline,
              flightNumber: leg.number,
            },
          ]}
        />
      ))}
    </div>
  );
}

const airportLabels: Readonly<Record<string, string>> = ukPassengerAirports;
const groups = [
  { key: 'origin', label: 'Departure from', Icon: PlaneTakeoff },
  { key: 'outbound', label: 'Outbound times', Icon: PlaneTakeoff },
  { key: 'inbound', label: 'Inbound times', Icon: PlaneLanding },
] as const;
type Group = (typeof groups)[number]['key'];
type Filters = Partial<Record<Group, string[]>> & { hideOvernight?: boolean };

function difference(amount: number) {
  return (amount > 0 ? '+' : '−') + previewMoney(Math.abs(amount));
}

function sampleOptions(
  hotel: PreviewHotel,
  stay: PreviewStay,
  searchAirports: PreviewStay['departureAirport'][],
) {
  const selectedFlight = getPreviewFlight(hotel, stay);
  const origins = sampleOriginsForDestination(hotel.destination).filter((origin) =>
    searchAirports.some((airport) => matchingSampleOrigin([origin], airport)),
  );
  const times = matchingPreviewFlights(stay);
  return origins.flatMap((origin) =>
    times.flatMap((time) => {
      const choice = {
        ...stay,
        departureAirport: origin,
        additionalAirports: undefined,
        flightId: time.id,
      };
      const flight = getPreviewFlight(hotel, choice);
      if (!flight) return [];
      return [
        {
          origin,
          outbound: time.outbound,
          inbound: time.inbound,
          choice,
          flight,
          overnight: flight.outbound.arrivalDayOffset > 0 || flight.inbound.arrivalDayOffset > 0,
          selected: origin === selectedFlight?.outbound.fromCode && time.id === stay.flightId,
        },
      ];
    }),
  );
}

export function SampleAlternativeFlights({
  hotel,
  room,
  stay,
  searchAirports,
  perPerson,
  onStayChange,
  onContinue,
}: {
  hotel: PreviewHotel;
  room: PreviewRoom;
  stay: PreviewStay;
  searchAirports: PreviewStay['departureAirport'][];
  perPerson: boolean;
  onStayChange: (stay: PreviewStay) => void;
  onContinue: (stay: PreviewStay) => void;
}) {
  const [filters, setFilters] = useState<Filters>({});
  const [showFilters, setShowFilters] = useState(false);
  const [requestedPage, setPage] = useState(1);
  const filterId = useId();
  const results = useRef<HTMLDivElement>(null);
  // Keep the fixture's local time zone calculations out of filter and pagination updates.
  const options = useMemo(
    () => sampleOptions(hotel, stay, searchAirports),
    [hotel, stay, searchAirports],
  );
  const partySize = stay.rooms.reduce(
    (sum, occupants) => sum + occupants.adults + occupants.childrenAges.length,
    0,
  );
  function displayPrice(choice: PreviewStay) {
    const { total } = previewStayPrice(hotel, room, choice);
    return perPerson ? Math.round(total / partySize) : total;
  }
  const currentPrice = displayPrice(stay);
  const unit = perPerson ? ' pp' : ' total';
  const nights = [...new Set([3, 5, 7, 8, 14, stay.nights, 6])].slice(0, 6).sort((a, b) => a - b);
  const rows = options.map((item) => ({
    ...item,
    delta: displayPrice(item.choice) - currentPrice,
  }));
  function matches(row: (typeof rows)[number], except?: Group) {
    return (
      !(filters.hideOvernight && row.overnight) &&
      groups.every(
        ({ key }) => key === except || !filters[key]?.length || filters[key]?.includes(row[key]),
      )
    );
  }
  const filtered = rows
    .filter((row) => matches(row))
    .sort((a, b) => Number(b.selected) - Number(a.selected) || a.delta - b.delta);
  const count = groups.reduce(
    (n, { key }) => n + (filters[key]?.length ?? 0),
    Number(Boolean(filters.hideOvernight)),
  );
  const pageCount = Math.ceil(filtered.length / flightPageSize);
  const page = Math.max(1, Math.min(pageCount, requestedPage));
  function updateFilters(next: Filters) {
    setFilters(next);
    setPage(1);
  }
  function toggle(group: Group, value: string) {
    const values = filters[group] ?? [];
    updateFilters({
      ...filters,
      [group]: values.includes(value)
        ? values.filter((item) => item !== value)
        : [...values, value],
    });
  }

  return (
    <section
      id="alternative-flights"
      aria-labelledby="alternative-flights-heading"
      className={styles.list}
    >
      <div className={styles.toolbar}>
        <h2 id="alternative-flights-heading" className={sample.heading}>
          Alternative flights
        </h2>
        <p role="status">
          {filtered.length} sample {filtered.length === 1 ? 'itinerary' : 'itineraries'} · All times
          local
        </p>
      </div>
      <button
        type="button"
        className={styles.filterToggle}
        aria-expanded={showFilters}
        aria-controls={filterId}
        onClick={() => setShowFilters(!showFilters)}
      >
        <SlidersHorizontal size={16} aria-hidden="true" /> Flight filters
        {count ? ' (' + count + ')' : ''}
      </button>
      <div className={styles.layout} data-has-offers>
        <aside
          id={filterId}
          aria-label="Filter sample flights"
          className={styles.filters}
          data-open={showFilters || undefined}
        >
          {groups.map(({ key, label, Icon }) => (
            <details open className={styles.group} key={key}>
              <summary>
                {label}
                <Icon size={17} aria-hidden="true" />
                <ChevronDown className={styles.chevron} size={16} aria-hidden="true" />
              </summary>
              <fieldset aria-label={label}>
                {[...new Set(rows.map((row) => row[key]))].sort().map((value) => {
                  const checked = filters[key]?.includes(value) ?? false;
                  const lowest = Math.min(
                    ...rows
                      .filter((row) => row[key] === value && matches(row, key))
                      .map((row) => row.delta),
                  );
                  const name = key === 'origin' ? airportLabels[value] + ' (' + value + ')' : value;
                  return (
                    <label key={value}>
                      <input
                        type="checkbox"
                        aria-label={name}
                        checked={checked}
                        disabled={!checked && !Number.isFinite(lowest)}
                        onChange={() => toggle(key, value)}
                      />
                      <span>
                        {key === 'origin'
                          ? name
                          : value < '12:00'
                            ? 'Morning'
                            : value < '18:00'
                              ? 'Afternoon'
                              : 'Evening'}
                        {key !== 'origin' && <small>{value}</small>}
                      </span>
                      {Number.isFinite(lowest) && lowest !== 0 && (
                        <span className={styles.filterPrice}>
                          {difference(lowest)}
                          <span className="sr-only">{unit}</span>
                        </span>
                      )}
                    </label>
                  );
                })}
              </fieldset>
            </details>
          ))}
          {(filters.hideOvernight || rows.some((row) => row.overnight)) && (
            <details open className={styles.group}>
              <summary>
                Overnight flights <Moon size={17} aria-hidden="true" />
                <ChevronDown className={styles.chevron} size={16} aria-hidden="true" />
              </summary>
              <fieldset aria-label="Overnight flights">
                <label>
                  <input
                    type="checkbox"
                    checked={filters.hideOvernight ?? false}
                    onChange={(event) =>
                      updateFilters({ ...filters, hideOvernight: event.target.checked })
                    }
                  />
                  Hide overnight flights
                </label>
              </fieldset>
            </details>
          )}
          {count > 0 && (
            <button type="button" className={styles.textAction} onClick={() => updateFilters({})}>
              Clear filters
            </button>
          )}
        </aside>
        <div className={styles.results} ref={results} tabIndex={-1}>
          <div className={styles.lengths} role="group" aria-label="Compare lengths of stay">
            {nights.map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={stay.nights === value}
                onClick={() => {
                  if (stay.nights !== value) {
                    setPage(1);
                    onStayChange({ ...stay, nights: value });
                  }
                }}
              >
                <strong>
                  {value} {value === 1 ? 'night' : 'nights'}
                </strong>
                <span>
                  {stay.nights === value
                    ? 'Selected'
                    : difference(displayPrice({ ...stay, nights: value }) - currentPrice) + unit}
                </span>
              </button>
            ))}
          </div>
          {!filtered.length && (
            <div className={styles.notice}>
              <p>No sample flights match these filters.</p>
              <button type="button" className={styles.textAction} onClick={() => updateFilters({})}>
                Show all flights
              </button>
            </div>
          )}
          <ul className={sample.rows}>
            {filtered
              .slice((page - 1) * flightPageSize, page * flightPageSize)
              .map(({ origin, choice, flight, selected, delta }) => (
                <li
                  key={origin + choice.flightId}
                  className={styles.card}
                  aria-label={flight.outbound.from + ' at ' + flight.outbound.departure}
                >
                  <div className={styles.itinerary}>
                    <SampleItinerary flight={flight} />
                  </div>
                  <div className={styles.action}>
                    <div className={styles.badges}>
                      <span className={styles.fareTerm}>
                        <CalendarCheck size={14} aria-hidden="true" />
                        {room.refundable ? 'Refundable room' : 'Non-refundable room'}
                      </span>
                      <span className={styles.fareTerm}>
                        <CircleCheck size={14} aria-hidden="true" /> Same airport return
                      </span>
                    </div>
                    <div className={styles.price}>
                      <strong>
                        {selected ? (
                          'Selected'
                        ) : delta === 0 ? (
                          'Same price'
                        ) : (
                          <>
                            {difference(delta)}
                            <small>{unit}</small>
                          </>
                        )}
                      </strong>
                    </div>
                    <button
                      type="button"
                      className={styles.continue}
                      onClick={() => {
                        setPage(1);
                        onContinue(choice);
                      }}
                      aria-label={
                        'Continue with the ' +
                        flight.outbound.departure +
                        ' flight from ' +
                        flight.outbound.from
                      }
                    >
                      Continue
                    </button>
                  </div>
                </li>
              ))}
          </ul>
          {pageCount > 1 && (
            <FlightPages
              page={page}
              pageCount={pageCount}
              onChange={(next) => {
                setPage(next);
                results.current?.scrollIntoView({ block: 'start' });
                results.current?.focus({ preventScroll: true });
              }}
            />
          )}
        </div>
      </div>
    </section>
  );
}
