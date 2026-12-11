import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { EnquiryPlacesResponse } from '@hotel/contracts';

type City = EnquiryPlacesResponse['cities'][number];
type IndexedCity = { city: City; names: string[]; country: string };
const countryNames = new Intl.DisplayNames(['en-GB'], { type: 'region' });
const normalise = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

// The property operators and data attribution are recorded in docs/location-data.md.
const hotels: EnquiryPlacesResponse['hotels'] = [
  {
    name: 'Makkah Clock Royal Tower, A Fairmont Hotel',
    city: 'Makkah',
    countryCode: 'SA',
    image: '/images/hotels/verified/makkah-clock-royal-tower.jpg',
  },
  { name: 'Pullman Zamzam Madina', city: 'Madinah', countryCode: 'SA' },
  {
    name: 'Jumeirah Burj Al Arab',
    city: 'Dubai',
    countryCode: 'AE',
    image: '/images/hotels/verified/burj-al-arab.jpg',
  },
  { name: 'Conrad Makkah', city: 'Makkah', countryCode: 'SA' },
  { name: 'Raffles Makkah Palace', city: 'Makkah', countryCode: 'SA' },
  { name: 'Raffles Jeddah', city: 'Jeddah', countryCode: 'SA' },
  { name: 'Jumeirah Mina Al Salam', city: 'Dubai', countryCode: 'AE' },
  { name: 'Raffles Dubai', city: 'Dubai', countryCode: 'AE' },
  { name: 'The Savoy', city: 'London', countryCode: 'GB' },
  { name: 'Le Royal Monceau – Raffles Paris', city: 'Paris', countryCode: 'FR' },
  { name: 'Conrad Istanbul Bosphorus', city: 'Istanbul', countryCode: 'TR' },
  { name: 'Conrad Tokyo', city: 'Tokyo', countryCode: 'JP' },
  { name: 'Raffles Bali', city: 'Bali', countryCode: 'ID' },
  { name: 'Raffles Singapore', city: 'Singapore', countryCode: 'SG' },
  { name: 'Raffles Grand Hotel d’Angkor', city: 'Siem Reap', countryCode: 'KH' },
  { name: 'Raffles Doha', city: 'Doha', countryCode: 'QA' },
  { name: 'Raffles Europejski Warsaw', city: 'Warsaw', countryCode: 'PL' },
  { name: 'Raffles Udaipur', city: 'Udaipur', countryCode: 'IN' },
];
const commonNames: Record<string, string[]> = {
  '104515': ['Mecca'],
  '109223': ['Medina'],
  '5128581': ['New York', 'NYC'],
  '1275339': ['Bombay'],
  '1816670': ['Peking'],
};
const featuredIds = ['104515', '109223', '292223', '745044', '1850147'];
let index: IndexedCity[] | undefined;

function cityIndex() {
  if (index) return index;
  const rows = readFileSync(join(__dirname, 'data', 'enquiry-cities.tsv'), 'utf8')
    .trimEnd()
    .split('\n');
  const firstWithName = new Map<string, City>();
  const countries = new Map<string, string>();
  const cities = rows.map((row) => {
    const [id, name, ascii, countryCode, region, highs, sheet, cell] = row.split('\t');
    if (!id || !name || !countryCode || !highs) throw new Error('Invalid bundled city directory.');
    const city = {
      id,
      name,
      countryCode,
      region: region ?? '',
      monthlyHighC: highs.split(',').map(Number),
      ...(sheet && cell !== undefined ? { satellite: { sheet, cell: Number(cell) } } : {}),
      ambiguous: false,
    };
    const key = countryCode + ':' + normalise(name);
    const first = firstWithName.get(key);
    if (first) {
      first.ambiguous = true;
      city.ambiguous = true;
    } else firstWithName.set(key, city);
    const names = [name, ascii || '', ...(commonNames[id] ?? [])].filter(Boolean).map(normalise);
    let country = countries.get(countryCode);
    if (!country) {
      country = normalise(countryNames.of(countryCode) || countryCode);
      countries.set(countryCode, country);
    }
    return { city, names, country };
  });
  for (const hotel of hotels) {
    // Bali is an island. Its populated gateway is Denpasar; the UI identifies
    // its representative climate location separately from the property name.
    const cityName = hotel.city === 'Bali' ? 'Denpasar' : hotel.city;
    hotel.place = firstWithName.get(hotel.countryCode + ':' + normalise(cityName));
  }
  index = cities;
  return cities;
}

export function findEnquiryPlaces(input: string): EnquiryPlacesResponse {
  const query = normalise(input);
  const places = cityIndex();
  if (!query) {
    const cities = featuredIds.flatMap(
      (id) => places.find((item) => item.city.id === id)?.city ?? [],
    );
    return { cities, hotels: hotels.slice(0, 3) };
  }
  if (query.length < 2) return { cities: [], hotels: [] };
  // Source rows are population-ordered. Keep exact names ahead of prefixes,
  // including when another, more populous city shares the prefix.
  const exact: City[] = [];
  const prefixes: City[] = [];
  const countries: City[] = [];
  for (const { city, names, country } of places) {
    if (names.includes(query)) {
      exact.push(city);
      if (exact.length === 6) break;
    } else if (prefixes.length < 6 && names.some((name) => name.startsWith(query))) {
      prefixes.push(city);
    } else if (countries.length < 6 && country.startsWith(query)) countries.push(city);
  }
  const matches = hotels.filter((hotel) =>
    normalise(hotel.name + ' ' + hotel.city + ' ' + countryNames.of(hotel.countryCode)).includes(
      query,
    ),
  );
  return { cities: [...exact, ...prefixes, ...countries].slice(0, 6), hotels: matches.slice(0, 5) };
}
