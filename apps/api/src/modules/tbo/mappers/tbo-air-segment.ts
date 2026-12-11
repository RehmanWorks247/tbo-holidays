import type { FlightSearchRequest, FlightSegment } from '@hotel/contracts';
import type { z } from 'zod';

import type { airSegment } from '../dto/tbo-air.schemas';
import { plainText } from '../tbo-text';

export function airCabin(
  value: number | string | null | undefined,
): FlightSearchRequest['cabinClass'] | 'unknown' | 'unsupported' {
  const key = String(value ?? '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  switch (key) {
    case '2':
    case 'economy':
      return 'economy';
    case '3':
    case 'premiumeconomy':
      return 'premium_economy';
    case '4':
    case 'business':
      return 'business';
    case '':
    case '0':
    case '1':
    case 'notset':
    case 'all':
    case 'any':
      return 'unknown';
    default:
      return 'unsupported';
  }
}

const baggageText = (value: string | null | undefined) =>
  plainText(value ?? '').replace(
    /(\d)\s*(kg|lb|pc)s?\b/gi,
    (_, n: string, unit: string) => n + ' ' + unit.toUpperCase(),
  );

export function airTerms(
  rawCabin: number | string | null | undefined,
  fare: string | null | undefined,
  checked: string | null | undefined,
  carryOn: string | null | undefined,
) {
  const cabin = airCabin(rawCabin);
  const fareClass = plainText(fare ?? '').toUpperCase();
  const checkedBaggage = baggageText(checked),
    cabinBaggage = baggageText(carryOn);
  return {
    ...(cabin === 'unsupported' || cabin === 'unknown' ? {} : { cabinClass: cabin }),
    ...(fareClass ? { fareClass } : {}),
    ...(checkedBaggage ? { checkedBaggage } : {}),
    ...(cabinBaggage ? { cabinBaggage } : {}),
  };
}

export function publicAirSegment(s: z.infer<typeof airSegment>): FlightSegment {
  return {
    origin: s.Origin.Airport.AirportCode,
    destination: s.Destination.Airport.AirportCode,
    departure: s.Origin.DepTime,
    arrival: s.Destination.ArrTime,
    airline: s.Airline.AirlineCode,
    flightNumber: s.Airline.FlightNumber,
    ...airTerms(s.CabinClass, s.Airline.FareClass, s.Baggage, s.CabinBaggage),
  };
}
