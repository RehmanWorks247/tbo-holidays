import type { Hotel, RoomOccupancy } from './hotels';

export function parseFlightAirports(text: string) {
  return text
    .trim()
    .split('\n')
    .map((line) => {
      const [code = '', city = '', name = '', country = '', lat, lon, eligible] = line.split('\t');
      const latitude = lat ? Number(lat) : NaN;
      const longitude = lon ? Number(lon) : NaN;
      // Cached four-column directories still support standalone airport suggestions.
      const hasCoordinates =
        Number.isFinite(latitude) &&
        Math.abs(latitude) <= 90 &&
        Number.isFinite(longitude) &&
        Math.abs(longitude) <= 180;
      return {
        code,
        city,
        name,
        country,
        label: [city, name, country].filter(Boolean).join(' · '),
        search: [code, city, name, country].join(' ').toLowerCase(),
        latitude: hasCoordinates ? latitude : undefined,
        longitude: hasCoordinates ? longitude : undefined,
        holidayArrival: eligible === '1' && /^[A-Z]{3}$/.test(code) && /^[A-Z]{2}$/.test(country),
      };
    });
}

export type FlightAirport = ReturnType<typeof parseFlightAirports>[number];

const gateways: Record<string, [string, string]> = {
  makkah: ['SA', 'JED'],
  mecca: ['SA', 'JED'],
  jeddah: ['SA', 'JED'],
  madinah: ['SA', 'MED'],
  medina: ['SA', 'MED'],
  dubai: ['AE', 'DXB'],
  bali: ['ID', 'DPS'],
  denpasar: ['ID', 'DPS'],
  antalya: ['TR', 'AYT'],
};
export function arrivalGateway(city: string, countryCode?: string) {
  const match = gateways[city.trim().toLowerCase()];
  return match && (!countryCode || countryCode === match[0]) ? match[1] : undefined;
}

export function holidayFlightParty(rooms: RoomOccupancy[]) {
  const ages = rooms.flatMap((room) => room.childrenAges);
  return {
    adults:
      rooms.reduce((sum, room) => sum + room.adults, 0) + ages.filter((age) => age >= 12).length,
    children: ages.filter((age) => age >= 2 && age < 12).length,
    infants: ages.filter((age) => age < 2).length,
  };
}

type HotelLocation = Pick<Hotel, 'city' | 'countryCode' | 'latitude' | 'longitude'>;

const radiusKm = 100;
const radians = Math.PI / 180;

function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const halfLat = ((lat2 - lat1) * radians) / 2;
  const halfLon = ((lon2 - lon1) * radians) / 2;
  const a =
    Math.sin(halfLat) ** 2 +
    Math.cos(lat1 * radians) * Math.cos(lat2 * radians) * Math.sin(halfLon) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
}

function cityName(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function resolveHolidayArrival(
  hotel: HotelLocation,
  airports: readonly FlightAirport[],
): string | undefined {
  const country = hotel.countryCode?.trim().toUpperCase();
  if (!country) return;
  // Supplier cities sometimes include the region after a comma.
  const city = cityName(hotel.city?.split(',')[0] ?? '');
  const gateway = arrivalGateway(city, country);
  if (gateway) return gateway;
  const candidates = airports.filter(
    (airport) => airport.holidayArrival && airport.country === country,
  );
  const matchesCity = (airport: FlightAirport) => Boolean(city) && cityName(airport.city) === city;
  const { latitude, longitude } = hotel;
  if (latitude === undefined || longitude === undefined) {
    const matches = candidates.filter(matchesCity);
    return matches.length === 1 ? matches[0]?.code : undefined;
  }
  const nearby = candidates
    .flatMap((airport) => {
      if (airport.latitude === undefined || airport.longitude === undefined) return [];
      const distance = distanceKm(latitude, longitude, airport.latitude, airport.longitude);
      return distance <= radiusKm
        ? [{ code: airport.code, distance, matchesCity: matchesCity(airport) }]
        : [];
    })
    .sort((a, b) => Number(b.matchesCity) - Number(a.matchesCity) || a.distance - b.distance);
  const [first, second] = nearby;
  if (!first || (second?.matchesCity === first.matchesCity && second.distance === first.distance))
    return;
  return first.code;
}
