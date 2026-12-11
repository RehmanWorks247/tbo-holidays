import {
  arrivalGateway,
  holidayFlightParty,
  type HolidayPlan,
  ukPassengerAirports,
} from '@hotel/contracts';

import { addNights } from '@/features/holidays/itinerary';

import { type FlightSearchFields, flightsHref } from './flight-search-params';

export { arrivalGateway } from '@hotel/contracts';

export function flightParty(rooms: HolidayPlan['rooms']): FlightSearchFields {
  const { adults, children, infants } = holidayFlightParty(rooms);
  return { adults: String(adults), children: String(children), infants: String(infants) };
}

export function plannerFlightLinks(plan: HolidayPlan) {
  const party = flightParty(plan.rooms);
  const first = plan.stops[0]!;
  const last = plan.stops.at(-1)!;
  const returnDate = addNights(
    plan.firstCheckIn ?? plan.departure,
    plan.stops.reduce((sum, stop) => sum + stop.nights, 0),
  );
  const origins = [plan.airport, ...(plan.additionalAirports ?? [])];
  return origins
    .flatMap((selected) => {
      const origin = Object.hasOwn(ukPassengerAirports, selected) ? selected : undefined;
      const suffix = origin ? ' from ' + origin : '';
      if (plan.stops.length === 1)
        return [
          {
            label: 'Find return flights' + suffix + ' to ' + first.city,
            href: flightsHref({
              ...party,
              origin,
              destination: arrivalGateway(first.city, first.countryCode) ?? first.city,
              departureDate: plan.departure,
              returnDate,
            }),
          },
        ];
      return [
        {
          label: 'Find outbound flights' + suffix + ' to ' + first.city,
          href: flightsHref({
            ...party,
            origin,
            destination: arrivalGateway(first.city, first.countryCode) ?? first.city,
            departureDate: plan.departure,
          }),
        },
        {
          label: 'Find flights home from ' + last.city + (origin ? ' to ' + origin : ''),
          href: flightsHref({
            ...party,
            origin: arrivalGateway(last.city, last.countryCode) ?? last.city,
            destination: origin,
            departureDate: returnDate,
          }),
        },
      ];
    })
    .filter((item, index, items) => items.findIndex((other) => other.href === item.href) === index);
}
