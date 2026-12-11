import { departureAirports, type HolidayPlan } from '@hotel/contracts';
import { BedDouble, MapPin, PlaneTakeoff } from 'lucide-react';
import Link from 'next/link';

import { plannerFlightLinks } from '@/features/flights/planner-flights';
import { hotelSearchHref } from '@/features/hotel-search/utils/search-params';
import { useSitePreferences } from '@/providers/site-preferences-provider';

import { stayDates, travelDate } from './itinerary';
import styles from './planner.module.css';

const regionNames = new Intl.DisplayNames(['en-GB'], { type: 'region' });

export function ItinerarySummary({
  plan,
  hotelLinks = false,
}: {
  plan: HolidayPlan;
  hotelLinks?: boolean;
}) {
  const stays = stayDates(plan);
  const { currency, hotelRateCurrency } = useSitePreferences();
  const people = plan.rooms.reduce((total, r) => total + r.adults + r.childrenAges.length, 0);
  return (
    <div className={styles.summary}>
      <p className={styles.route}>
        <PlaneTakeoff aria-hidden="true" />
        {[plan.airport, ...(plan.additionalAirports ?? [])]
          .map((code) => departureAirports[code])
          .join(' or ')}
      </p>
      {hotelLinks && (
        <nav aria-label="Search flights for your itinerary" className="grid gap-1">
          {plannerFlightLinks(plan).map(({ href, label }) => (
            <Link className="text-primary underline" href={href} key={href}>
              {label}
            </Link>
          ))}
        </nav>
      )}
      {plan.requestedFlights && (
        <div>
          <h3 className="font-semibold">Requested flights</h3>
          {plan.requestedFlights.map((leg, index) => (
            <p key={index}>
              {index === 0 ? 'Outbound' : 'Return'} · {leg.origin} → {leg.destination} ·{' '}
              {travelDate(leg.departure.slice(0, 10))} {leg.departure.slice(11, 16)} –{' '}
              {leg.arrival.slice(0, 10) !== leg.departure.slice(0, 10) &&
                travelDate(leg.arrival.slice(0, 10)) + ' '}
              {leg.arrival.slice(11, 16)} local · {leg.services.join(' → ')}
            </p>
          ))}
        </div>
      )}
      {plan.requestedFlightExtras && (
        <section>
          <h3 className="font-semibold">Requested flight services</h3>
          <ul>
            {plan.requestedFlightExtras.map((extra, index) => (
              <li key={index}>
                {extra.passengers.length === 1 ? 'Passenger' : 'Passengers'}{' '}
                {extra.passengers.join(', ')} · {extra.description}
                {extra.origin &&
                  extra.destination &&
                  ' · ' + extra.origin + ' → ' + extra.destination}
              </li>
            ))}
          </ul>
        </section>
      )}
      <ol className={styles.timeline}>
        {stays.map((stay) => {
          const supplierHotelId =
            stay.hotelId && /^\d+$/.test(stay.hotelId) ? stay.hotelId : undefined;
          return (
            <li key={stay.city}>
              <MapPin size={18} aria-hidden="true" />
              <div>
                <strong>
                  {[stay.city, stay.region, stay.countryCode && regionNames.of(stay.countryCode)]
                    .filter(Boolean)
                    .join(', ')}
                </strong>
                {stay.hotelName && (
                  <p>
                    {stay.hotelId?.startsWith('mock-')
                      ? 'Sample hotel preference'
                      : 'Requested hotel'}{' '}
                    · {stay.hotelName}
                  </p>
                )}
                {stay.requestedRoom && (
                  <p>
                    Requested room and board · {stay.requestedRoom.names.join(' + ')}
                    {stay.requestedRoom.board && ' · ' + stay.requestedRoom.board}
                  </p>
                )}
                <p>
                  {travelDate(stay.checkIn)} – {travelDate(stay.checkOut)} · {stay.nights}{' '}
                  {stay.nights === 1 ? 'night' : 'nights'}
                </p>
                {hotelLinks ? (
                  <Link
                    href={hotelSearchHref(
                      {
                        destination: stay.destinationId ?? stay.city,
                        hotelId: stay.hotelId,
                        checkIn: stay.checkIn,
                        checkOut: stay.checkOut,
                        rooms: plan.rooms,
                        currency: (supplierHotelId && hotelRateCurrency) || currency,
                      },
                      supplierHotelId,
                    )}
                  >
                    {supplierHotelId && stay.hotelName
                      ? `See rooms at ${stay.hotelName}`
                      : `Browse hotels in ${stay.city}`}
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      <div className={styles.preferences}>
        <BedDouble size={19} aria-hidden="true" />
        <div>
          <p>
            {people} {people === 1 ? 'traveller' : 'travellers'} · {plan.rooms.length}{' '}
            {plan.rooms.length === 1 ? 'room' : 'rooms'}
            {(!plan.stops.some((stay) => stay.requestedRoom?.board) ||
              plan.board !== 'Any board') &&
              ' · ' + plan.board}
          </p>
          {plan.rooms.map((r, i) => (
            <p key={i}>
              Room {i + 1} · {r.adults} {r.adults === 1 ? 'adult' : 'adults'}
              {r.childrenAges.length ? ' · Child ages ' + r.childrenAges.join(', ') : ''}
            </p>
          ))}
          <p>
            {plan.flexibility
              ? 'Flexible by ' + plan.flexibility + ' days'
              : 'Fixed departure date'}
            {plan.outboundTime && ' · Outbound: ' + plan.outboundTime.toLowerCase()}
            {plan.returnTime && ' · Return: ' + plan.returnTime.toLowerCase()}
            {plan.checkedBags !== undefined &&
              (plan.checkedBags === 0
                ? ' · Hand luggage only'
                : ' · Checked bags for the group: ' + plan.checkedBags)}
            {plan.direct ? ' · Direct flights preferred' : ''}
            {plan.transfers ? ' · Airport transfers requested' : ''}
          </p>
        </div>
      </div>
    </div>
  );
}
