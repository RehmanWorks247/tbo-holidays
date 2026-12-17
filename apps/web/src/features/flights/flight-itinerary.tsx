import { type FlightSegment, ukPassengerAirports } from '@hotel/contracts';
import { Clock3, Plane, PlaneLanding, PlaneTakeoff } from 'lucide-react';
import { memo } from 'react';

import { formatDate } from '@/lib/format-date';
import type { SiteLocale } from '@/lib/site-preferences';

import holidayStyles from './flight-itinerary.module.css';
import { cabinLabels } from './flight-search-params';
import styles from './flights.module.css';

function airportTime(value: string, locale: SiteLocale) {
  return formatDate(value.slice(0, 10), locale) + ' · ' + value.slice(11, 16);
}

type ItineraryProps = {
  legs: FlightSegment[][];
  locale: SiteLocale;
  layout?: 'standard' | 'holiday' | 'holiday-summary';
  airportNames?: ReadonlyMap<string, string>;
};

const ukAirportNames: Readonly<Record<string, string>> = ukPassengerAirports;
const offsetSuffix = /(?:Z|[+-]\d{2}:\d{2})$/;

export function flightDurationMinutes(departure: string, arrival: string) {
  if (!offsetSuffix.test(departure) || !offsetSuffix.test(arrival)) return;
  const minutes = Math.round((Date.parse(arrival) - Date.parse(departure)) / 60_000);
  if (minutes > 0) return minutes;
}

export function formatFlightDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return [hours && hours + 'h', minutes % 60 && (minutes % 60) + 'm'].filter(Boolean).join(' ');
}

function AirportStop({
  code,
  name,
  time,
  day,
  locale,
}: {
  code: string;
  name?: string;
  time: string;
  day: string;
  locale: SiteLocale;
}) {
  const date = time.slice(0, 10);
  const dayOffset = (Date.parse(date) - Date.parse(day)) / 86_400_000;
  const airportName = ukAirportNames[code] || name;
  const label = airportName?.replace(/ International Airport$/i, '');
  const dateLabel = weekdayDate(date, locale);
  return (
    <div className={holidayStyles.stop}>
      <time dateTime={time} title={dateLabel}>
        {time.slice(11, 16)}
        {dayOffset !== 0 && (
          <sup aria-label={dateLabel}>{dayOffset > 0 ? '+' + dayOffset : dayOffset}</sup>
        )}
      </time>
      <span title={label !== airportName ? airportName : undefined}>
        {label ? label + ' (' + code + ')' : code}
      </span>
    </div>
  );
}

const weekdayDateFormats = new Map<SiteLocale, Intl.DateTimeFormat>();

function weekdayDate(date: string, locale: SiteLocale) {
  let format = weekdayDateFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      calendar: 'gregory',
      timeZone: 'UTC',
    });
    weekdayDateFormats.set(locale, format);
  }
  return format.format(new Date(date));
}

export function FlightCarrier({ airline }: { airline: string }) {
  return (
    <strong className={holidayStyles.airline} dir="auto" data-airline={airline.toLowerCase()}>
      {airline}
    </strong>
  );
}

export const HolidayLeg = memo(function HolidayLeg({
  segments,
  inbound,
  locale,
  airportNames,
  compact = false,
  directDuration,
}: {
  segments: FlightSegment[];
  compact?: boolean;
  /** The preview supplies a duration for its direct flights with local-only times. */
  directDuration?: string;
  inbound: boolean;
  locale: SiteLocale;
  airportNames?: ReadonlyMap<string, string>;
}) {
  const first = segments[0];
  if (!first) return null;
  const date = first.departure.slice(0, 10);
  const Icon = inbound ? PlaneLanding : PlaneTakeoff;
  const connections = segments.length - 1;
  const Segments = connections || compact ? 'ol' : 'div';
  const Segment = connections || compact ? 'li' : 'div';
  return (
    <div className={holidayStyles.leg}>
      <div className={holidayStyles.direction}>
        {compact ? (
          <Icon size={20} aria-hidden="true" />
        ) : (
          <Plane size={17} data-inbound={inbound || undefined} aria-hidden="true" />
        )}
        <div>
          {compact ? (
            <strong>{formatDate(date, locale)}</strong>
          ) : (
            <time dateTime={date}>{weekdayDate(date, locale)}</time>
          )}
          <span>{inbound ? 'Inbound' : 'Outbound'}</span>
          {connections > 0 && (
            <small>
              {connections} {connections === 1 ? 'connection' : 'connections'}
            </small>
          )}
        </div>
      </div>
      <Segments className={holidayStyles.segments}>
        {segments.map((segment, index) => {
          const elapsed = flightDurationMinutes(segment.departure, segment.arrival);
          const duration = elapsed ? formatFlightDuration(elapsed) : !connections && directDuration;
          const flightNumber =
            /^[A-Z0-9]{2,3}$/.test(segment.airline) && /^\d+[A-Z]?$/.test(segment.flightNumber)
              ? segment.airline + segment.flightNumber
              : segment.flightNumber;
          const terms = [
            segment.cabinClass && cabinLabels[segment.cabinClass],
            segment.fareClass && 'Fare class ' + segment.fareClass,
            segment.checkedBaggage && 'Checked baggage · ' + segment.checkedBaggage,
            segment.cabinBaggage && 'Cabin baggage · ' + segment.cabinBaggage,
          ].filter(Boolean);
          return (
            <Segment key={index} className={holidayStyles.segment}>
              <div className={holidayStyles.carrier}>
                {compact ? (
                  <strong>{segment.airline}</strong>
                ) : (
                  <FlightCarrier airline={segment.airline} />
                )}
                <span>{flightNumber}</span>
              </div>
              <div className={holidayStyles.timeline}>
                <AirportStop
                  code={segment.origin}
                  name={airportNames?.get(segment.origin)}
                  time={segment.departure}
                  day={date}
                  locale={locale}
                />
                <div className={holidayStyles.badges}>
                  {duration && (
                    <span>
                      <Clock3 size={13} aria-hidden="true" />
                      {duration}
                    </span>
                  )}
                  <span>
                    {connections
                      ? 'Flight ' + (index + 1) + ' of ' + segments.length
                      : compact
                        ? 'No connections'
                        : 'Direct'}
                  </span>
                </div>
                <AirportStop
                  code={segment.destination}
                  name={airportNames?.get(segment.destination)}
                  time={segment.arrival}
                  day={date}
                  locale={locale}
                />
              </div>
              {terms.length > 0 && (
                <details className={holidayStyles.terms}>
                  <summary
                    aria-label={compact ? undefined : 'Cabin and fare details for ' + flightNumber}
                  >
                    {compact ? 'Cabin and fare details' : 'Details'}
                  </summary>
                  <ul>
                    {terms.map((term) => (
                      <li key={term}>{term}</li>
                    ))}
                  </ul>
                </details>
              )}
            </Segment>
          );
        })}
      </Segments>
    </div>
  );
});

export function FlightItinerary({
  legs,
  locale,
  layout = 'standard',
  airportNames,
}: ItineraryProps) {
  if (layout !== 'standard')
    return (
      <div
        className={holidayStyles.itinerary}
        data-compact={layout === 'holiday-summary' || undefined}
      >
        {legs.map((segments, index) => (
          <HolidayLeg
            segments={segments}
            inbound={index > 0}
            compact={layout === 'holiday-summary'}
            locale={locale}
            airportNames={airportNames}
            key={index}
          />
        ))}
      </div>
    );
  return (
    <div className={styles.section}>
      {legs.map((segments, leg) => (
        <div key={leg}>
          <h3>
            {leg === 0 ? 'Outbound' : 'Return'} · {segments[0]?.origin} →{' '}
            {segments.at(-1)?.destination}
          </h3>
          <ol className={styles.leg}>
            {segments.map((segment, index) => (
              <li key={index}>
                <span>
                  {segment.airline} · {segment.flightNumber}
                </span>
                <p>
                  {segment.origin}{' '}
                  <time dateTime={segment.departure}>{airportTime(segment.departure, locale)}</time>
                  {' → '}
                  {segment.destination}{' '}
                  <time dateTime={segment.arrival}>{airportTime(segment.arrival, locale)}</time>
                </p>
                {segment.cabinClass && (
                  <p>
                    Cabin · {cabinLabels[segment.cabinClass]}
                    {segment.fareClass && ' · Fare class ' + segment.fareClass}
                  </p>
                )}
                {!segment.cabinClass && segment.fareClass && (
                  <p>Fare class · {segment.fareClass}</p>
                )}
                {segment.checkedBaggage && <p>Checked baggage · {segment.checkedBaggage}</p>}
                {segment.cabinBaggage && <p>Cabin baggage · {segment.cabinBaggage}</p>}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}
