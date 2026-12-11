import { type FlightSearchRequest, flightSearchRequestSchema } from '@hotel/contracts';

export type FlightSearchFields = Partial<Record<keyof FlightSearchRequest, string>>;
export const flightFieldNames = [
  'origin',
  'destination',
  'departureDate',
  'returnDate',
  'adults',
  'children',
  'infants',
  'cabinClass',
] as const;
export const passengerFields = [
  { name: 'adults', singular: 'adult', label: 'Adults (12+)', min: 1, max: 9 },
  { name: 'children', singular: 'child', label: 'Children (2–11)', min: 0, max: 8 },
  { name: 'infants', singular: 'infant', label: 'Infants (under 2)', min: 0, max: 9 },
] as const;
export const cabinLabels = {
  economy: 'Economy',
  premium_economy: 'Premium economy',
  business: 'Business',
} as const;

export function parseFlightSearch(
  fields: FlightSearchFields,
  currency: FlightSearchRequest['currency'],
) {
  return flightSearchRequestSchema.safeParse({
    origin: fields.origin,
    destination: fields.destination,
    departureDate: fields.departureDate,
    returnDate: fields.returnDate || undefined,
    adults: Number(fields.adults ?? 1),
    children: Number(fields.children ?? 0),
    infants: Number(fields.infants ?? 0),
    cabinClass: fields.cabinClass || 'economy',
    currency,
  });
}

export function flightsHref(fields: FlightSearchFields, submitted = false) {
  const params = new URLSearchParams();
  for (const key of flightFieldNames) if (fields[key]) params.set(key, fields[key]);
  if (submitted) params.set('search', '1');
  return params.size ? '/flights?' + params : '/flights';
}
