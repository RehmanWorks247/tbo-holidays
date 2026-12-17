'use client';

import { type FlightOffer, type FlightSearchRequest } from '@hotel/contracts';
import Link from 'next/link';
import { useState } from 'react';

import { TravelBanner } from '@/components/shared/travel-banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatMoney } from '@/lib/format-money';
import { useSitePreferences } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';

import { FlightError } from './flight-error';
import { FlightForm } from './flight-form';
import { FlightItinerary } from './flight-itinerary';
import { type FlightSearchFields, flightsHref, parseFlightSearch } from './flight-search-params';
import styles from './flights.module.css';
import { useFlightOffers } from './use-flight-offers';

export function FlightSearch({
  fields,
  submitted,
}: {
  fields: FlightSearchFields;
  submitted: boolean;
}) {
  const { currency } = useSitePreferences();
  const criteria = parseFlightSearch(fields, currency);
  return (
    <div className={styles.page} lang="en">
      {submitted ? (
        <h1>Search flights</h1>
      ) : (
        <TravelBanner
          title="Search flights"
          photo="dubai.jpg"
          description="Compare one-way and return flights from your chosen airport."
        />
      )}
      <Card>
        <FlightForm key={flightsHref(fields)} initial={fields} />
      </Card>
      {submitted &&
        (criteria.success ? (
          <FlightResults criteria={criteria.data} returnTo={flightsHref(fields, true)} />
        ) : (
          <p role="alert">Check the airports, dates and number of travellers, then search again.</p>
        ))}
    </div>
  );
}

export function FlightResults({
  criteria,
  returnTo,
  selection,
  airportNames,
}: {
  criteria: FlightSearchRequest;
  returnTo: string;
  selection?: { offerId?: string; choose: (id: string) => void };
  airportNames?: ReadonlyMap<string, string>;
}) {
  const { locale, setCurrency } = useSitePreferences();
  const [directOnly, setDirectOnly] = useState(false);
  const [refundableOnly, setRefundableOnly] = useState(false);
  const { query, expired } = useFlightOffers(criteria);
  const availableCurrency =
    query.error instanceof ApiError ? query.error.availableCurrency : undefined;
  if (availableCurrency && availableCurrency !== criteria.currency)
    return (
      <div role="alert" className={styles.section}>
        <p>
          The airline returned a fare in {availableCurrency}. Search in this currency to see the
          quoted total.
        </p>
        <div>
          <Button variant="outline" onClick={() => setCurrency(availableCurrency)}>
            Show fares in {availableCurrency}
          </Button>
        </div>
      </div>
    );
  if (
    query.error instanceof ApiError &&
    query.error.code === 'FLIGHT_SPLIT_FARE' &&
    criteria.returnDate
  ) {
    const party = {
      adults: String(criteria.adults),
      children: String(criteria.children),
      infants: String(criteria.infants),
      cabinClass: criteria.cabinClass,
    };
    return (
      <section className={styles.section}>
        <FlightError error={query.error} />
        <div className={styles.tripActions}>
          <Button asChild variant="outline">
            <Link
              href={flightsHref(
                {
                  ...party,
                  origin: criteria.origin,
                  destination: criteria.destination,
                  departureDate: criteria.departureDate,
                },
                true,
              )}
            >
              Search outbound flights
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link
              href={flightsHref(
                {
                  ...party,
                  origin: criteria.destination,
                  destination: criteria.origin,
                  departureDate: criteria.returnDate,
                },
                true,
              )}
            >
              Search return flights
            </Link>
          </Button>
        </div>
      </section>
    );
  }
  if (query.isError)
    return (
      <div className={styles.section}>
        <FlightError error={query.error} />
        <Button variant="outline" onClick={() => query.refetch()}>
          Try flight search again
        </Button>
      </div>
    );
  if (!query.data) return <p role="status">Searching for flights…</p>;
  if (expired)
    return (
      <section className={styles.section}>
        <p role="status">
          These flight offers have expired. Refresh to see current fares and availability.
        </p>
        <div>
          <Button disabled={query.isFetching} onClick={() => query.refetch()}>
            Refresh flights
          </Button>
        </div>
      </section>
    );
  const offers = query.data.offers.filter(
    (offer) =>
      (!directOnly || offer.segments.every((leg) => leg.length === 1)) &&
      (!refundableOnly || offer.refundable),
  );

  return (
    <section className={styles.section} aria-label="Flight results">
      {query.data.environment === 'staging' && (
        <p>Staging flights · Fares and reservations are for testing only.</p>
      )}
      <div className={styles.tripHeading}>
        <h2>
          {offers.length} {offers.length === 1 ? 'flight option' : 'flight options'}
        </h2>
        <div className="flex flex-wrap items-center gap-4">
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => query.refetch()}
          >
            Refresh flights
          </Button>
          <label>
            <input
              type="checkbox"
              checked={directOnly}
              onChange={(event) => setDirectOnly(event.target.checked)}
            />{' '}
            {selection ? 'No connections' : 'Nonstop only'}
          </label>
          <label>
            <input
              type="checkbox"
              checked={refundableOnly}
              onChange={(event) => setRefundableOnly(event.target.checked)}
            />{' '}
            Refundable fares
          </label>
        </div>
      </div>
      {!offers.length ? (
        <p role="status">No flights match these choices. Try another airport, date or filter.</p>
      ) : (
        <p>All times are local to the airport. Fares cover your whole party.</p>
      )}
      {offers.map((offer: FlightOffer) => (
        <article key={offer.offerId} className={styles.trip}>
          <FlightItinerary
            legs={offer.segments}
            locale={locale}
            layout={selection || airportNames ? 'holiday' : 'standard'}
            airportNames={airportNames}
          />
          <div className={styles.tripActions}>
            <div>
              <strong>{formatMoney(offer.price, locale)}</strong> · {offer.price.currency}
              <p className={styles.hint}>
                {offer.refundable ? 'Refundable fare, conditions apply' : 'Non-refundable fare'}
              </p>
            </div>
            {selection ? (
              <Button
                type="button"
                aria-pressed={selection.offerId === offer.offerId}
                onClick={() => selection.choose(offer.offerId)}
              >
                {selection.offerId === offer.offerId ? 'Selected flight' : 'Select flight'}
              </Button>
            ) : (
              <Button asChild>
                <Link
                  prefetch={false}
                  href={
                    '/flights/review?' + new URLSearchParams({ offerId: offer.offerId, returnTo })
                  }
                >
                  Review fare
                </Link>
              </Button>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
