import type { ukPassengerAirports } from '@hotel/contracts';

import directory from './airport-route-directories.json';

type AirportCode = keyof typeof ukPassengerAirports;
type PublishedRoute = { country: string; places: string[]; origins: readonly AirportCode[] };

// Editorial route suggestions for enquiries. Sources and gateways are recorded in
// docs/booking-flow.md. Some itineraries have a connection or a ground transfer.
const emiratesOrigins = ['BHX', 'EDI', 'GLA', 'LGW', 'LHR', 'STN', 'MAN', 'NCL'] as const;
const routes: PublishedRoute[] = [
  { country: 'AE', places: ['Dubai'], origins: emiratesOrigins },
  { country: 'ID', places: ['Bali', 'Denpasar'], origins: emiratesOrigins },
  { country: 'SA', places: ['Makkah', 'Mecca', 'Jeddah'], origins: ['BHX', 'LHR', 'MAN'] },
  { country: 'SA', places: ['Madinah', 'Medina'], origins: ['LHR', 'MAN'] },
  { country: 'MY', places: ['Kuala Lumpur'], origins: ['LHR'] },
  { country: 'JP', places: ['Tokyo'], origins: ['LHR'] },
  { country: 'GB', places: ['London'], origins: ['EDI', 'MAN'] },
  { country: 'TR', places: ['Antalya', 'Istanbul'], origins: ['EDI', 'MAN'] },
  { country: 'IE', places: ['Dublin'], origins: ['EDI', 'MAN'] },
  { country: 'NL', places: ['Amsterdam'], origins: ['EDI', 'MAN'] },
  { country: 'FR', places: ['Paris'], origins: ['EDI', 'MAN'] },
  { country: 'IT', places: ['Rome', 'Roma'], origins: ['EDI', 'MAN'] },
  { country: 'ES', places: ['Madrid', 'Alicante', 'Benidorm'], origins: ['EDI', 'MAN'] },
];

const normalise = (value: string) =>
  value
    .trim()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('ø', 'o')
    .replaceAll('ł', 'l')
    .replaceAll('’', "'");

// Look up a whole place name, then match the selected country. Entries may
// name a city, island or gateway. An island entry applies to that name only.
const byPlace = new Map<string, Map<string, Set<AirportCode>>>();
function addRoute(place: string, country: string, origins: readonly AirportCode[]) {
  const key = normalise(place);
  const byCountry = byPlace.get(key) ?? new Map<string, Set<AirportCode>>();
  const departures = byCountry.get(country) ?? new Set<AirportCode>();
  byPlace.set(key, byCountry);
  byCountry.set(country, departures);
  for (const airport of origins) departures.add(airport);
}
for (const { places, country, origins } of routes) {
  for (const place of places) addRoute(place, country, origins);
}
for (const origin of ['EDI', 'MAN'] as const) {
  for (const [country, places] of Object.entries(directory[origin])) {
    for (const place of places) addRoute(place, country, [origin]);
  }
}

export function publishedDepartures(city: string, countryCode?: string): readonly AirportCode[] {
  const byCountry = byPlace.get(normalise(city));
  if (!byCountry) return [];
  const country = countryCode?.trim().toUpperCase();
  const departures = country
    ? byCountry.get(country)
    : byCountry.size === 1
      ? byCountry.values().next().value
      : undefined;
  return Array.from(departures ?? []);
}
