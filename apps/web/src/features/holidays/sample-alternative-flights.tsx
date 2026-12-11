'use client';

import { ukPassengerAirports } from '@hotel/contracts';
import { Check, ChevronDown, Clock3, PlaneLanding, PlaneTakeoff } from 'lucide-react';
import { type ReactNode, useState } from 'react';

import {
  getPreviewFlight,
  matchingPreviewFlights,
  matchingSampleOrigin,
  type PreviewFlightLeg,
  previewStayPrice,
  type SampleOrigin,
  sampleOriginsForDestination,
} from '@/features/hotel-search/data/preview-flights';
import {
  type PreviewHotel,
  previewMoney,
  type PreviewRoom,
  type PreviewStay,
} from '@/features/hotel-search/data/preview-hotels';

import styles from './sample-alternative-flights.module.css';

const dayLabel = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function SampleFlightLeg({
  leg,
  airline,
  inbound = false,
  compact = false,
}: {
  leg: PreviewFlightLeg;
  airline: string;
  inbound?: boolean;
  compact?: boolean;
}) {
  const Icon = inbound ? PlaneLanding : PlaneTakeoff;
  return (
    <div className={styles.leg} data-compact={compact || undefined}>
      <div className={styles.direction}>
        <Icon size={19} aria-hidden="true" />
        <div>
          <strong>
            <time dateTime={leg.departureDate}>{dayLabel.format(new Date(leg.departureDate))}</time>
          </strong>
          <span>{inbound ? 'Inbound' : 'Outbound'}</span>
        </div>
      </div>
      <div className={styles.carrier}>
        <strong>{airline}</strong>
        <span>{leg.number}</span>
      </div>
      <div className={styles.timeline}>
        <div className={styles.stop}>
          <strong>{leg.departure}</strong>
          <span>
            {leg.from} (<abbr title={leg.from}>{leg.fromCode}</abbr>)
          </span>
        </div>
        <div className={styles.duration}>
          <span>
            <Clock3 size={13} aria-hidden="true" /> {leg.duration}
          </span>
          <span>Direct</span>
        </div>
        <div className={styles.stop}>
          <strong>
            {leg.arrival}
            {leg.arrivalDayOffset > 0 && <sup title={leg.arrivalDate}>+{leg.arrivalDayOffset}</sup>}
          </strong>
          <span>
            {leg.to} (<abbr title={leg.to}>{leg.toCode}</abbr>)
          </span>
        </div>
      </div>
    </div>
  );
}

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details open className={styles.filter}>
      <summary>
        {label}
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div>{children}</div>
    </details>
  );
}

function toggleEntry<T>(entries: T[], value: T) {
  return entries.includes(value) ? entries.filter((entry) => entry !== value) : [...entries, value];
}

function difference(amount: number, perPerson: boolean) {
  if (amount === 0) return 'Same price';
  return (amount > 0 ? '+' : '−') + previewMoney(Math.abs(amount)) + (perPerson ? ' pp' : ' total');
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
  const [selectedOrigins, setSelectedOrigins] = useState<SampleOrigin[]>([]);
  const [selectedTimes, setSelectedTimes] = useState<PreviewStay['flightId'][]>([]);
  const selectedFlight = getPreviewFlight(hotel, stay);
  const origins = sampleOriginsForDestination(hotel.destination).filter((origin) =>
    searchAirports.some((airport) => matchingSampleOrigin([origin], airport)),
  );
  const times = matchingPreviewFlights(stay);
  const partySize = stay.rooms.reduce(
    (sum, occupants) => sum + occupants.adults + occupants.childrenAges.length,
    0,
  );
  function displayPrice(choice: PreviewStay) {
    const { total } = previewStayPrice(hotel, room, choice);
    return perPerson ? Math.round(total / partySize) : total;
  }
  const currentPrice = displayPrice(stay);
  const nights = [...new Set([3, 5, 7, 10, 14, stay.nights])].sort((a, b) => a - b);
  const options = origins
    .flatMap((origin) =>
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
            choice,
            flight,
            selected: origin === selectedFlight?.outbound.fromCode && time.id === stay.flightId,
            price: displayPrice(choice),
          },
        ];
      }),
    )
    .filter(
      ({ origin, choice }) =>
        (!selectedOrigins.length || selectedOrigins.includes(origin)) &&
        (!selectedTimes.length || selectedTimes.includes(choice.flightId)),
    )
    .sort((a, b) => Number(b.selected) - Number(a.selected) || a.price - b.price);

  return (
    <section
      id="alternative-flights"
      aria-labelledby="alternative-flights-heading"
      className={styles.section}
    >
      <h2 id="alternative-flights-heading">Alternative flights</h2>
      <div className={styles.layout}>
        <aside aria-label="Filter sample flights" className={styles.filters}>
          <FilterGroup label="Departure airport">
            {origins.map((origin) => (
              <label key={origin}>
                <input
                  type="checkbox"
                  checked={selectedOrigins.includes(origin)}
                  onChange={() => setSelectedOrigins(toggleEntry(selectedOrigins, origin))}
                />
                {ukPassengerAirports[origin]} ({origin})
              </label>
            ))}
          </FilterGroup>
          <FilterGroup label="Outbound time">
            {times.map((time) => (
              <label key={time.id}>
                <input
                  type="checkbox"
                  checked={selectedTimes.includes(time.id)}
                  onChange={() => setSelectedTimes(toggleEntry(selectedTimes, time.id))}
                />
                {time.outbound}
              </label>
            ))}
          </FilterGroup>
        </aside>
        <div className={styles.list}>
          <div className={styles.nights} role="group" aria-label="Compare lengths of stay">
            {nights.map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={stay.nights === value}
                onClick={() => onStayChange({ ...stay, nights: value })}
              >
                <strong>
                  {value} {value === 1 ? 'night' : 'nights'}
                </strong>
                <span>
                  {stay.nights === value
                    ? 'Selected'
                    : difference(
                        displayPrice({ ...stay, nights: value }) - currentPrice,
                        perPerson,
                      )}
                </span>
              </button>
            ))}
          </div>
          <p className={styles.caption} role="status">
            {options.length} sample {options.length === 1 ? 'itinerary' : 'itineraries'} · All times
            local
          </p>
          <ul className={styles.rows}>
            {options.map(({ origin, choice, flight, selected, price }) => (
              <li
                key={origin + choice.flightId}
                className={styles.option}
                aria-label={flight.outbound.from + ' at ' + flight.outbound.departure}
              >
                <div className={styles.journeys}>
                  <SampleFlightLeg leg={flight.outbound} airline={flight.airline} />
                  <SampleFlightLeg leg={flight.inbound} airline={flight.airline} inbound />
                </div>
                <div className={styles.action}>
                  <strong>
                    {selected ? (
                      <>
                        <Check size={20} aria-hidden="true" /> Selected
                      </>
                    ) : (
                      difference(price - currentPrice, perPerson)
                    )}
                  </strong>
                  <button
                    type="button"
                    onClick={() => onContinue(choice)}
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
        </div>
      </div>
    </section>
  );
}
