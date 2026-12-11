import { departureAirports, type HolidayPlan } from '@hotel/contracts';

import {
  previewDestinations,
  type PreviewHotel,
  previewHotels,
  type PreviewRoom,
  type PreviewStay,
} from './preview-hotels';

/** Local presentation fixtures. No airline availability or bookable fare is implied. */
export const canonicalSampleAirport = {
  any: 'ANY',
  london: 'LON',
  midlands: 'MID',
  SEN: 'SEN',
  LGW: 'LGW',
  LHR: 'LHR',
  MAN: 'MAN',
  BHX: 'BHX',
  EDI: 'EDI',
} as const satisfies Record<PreviewStay['departureAirport'], HolidayPlan['airport']>;

export const previewAirports = (
  Object.keys(canonicalSampleAirport) as PreviewStay['departureAirport'][]
).map((id) => {
  const code = canonicalSampleAirport[id];
  return { id, code, name: departureAirports[code] };
});

export function sampleAirport(code: HolidayPlan['airport']) {
  return previewAirports.find((item) => item.code === code)?.id;
}

export const previewFlightOptions = [
  {
    id: 'standard',
    label: 'Best value flights',
    priceMinor: 0,
    outbound: '19:35',
    inbound: '14:50',
  },
  {
    id: 'early',
    label: 'Morning departure',
    priceMinor: 2000,
    outbound: '08:35',
    inbound: '09:50',
  },
  { id: 'evening', label: 'Later return', priceMinor: 3000, outbound: '13:35', inbound: '20:50' },
] as const;
type FlightOption = (typeof previewFlightOptions)[number];

export function matchingPreviewFlights(stay: Pick<PreviewStay, 'outboundTime' | 'returnTime'>) {
  const period = (clock: string) =>
    clock < '12:00' ? 'morning' : clock < '18:00' ? 'afternoon' : 'evening';
  return previewFlightOptions.filter(
    (choice) =>
      (!stay.outboundTime || period(choice.outbound) === stay.outboundTime) &&
      (!stay.returnTime || period(choice.inbound) === stay.returnTime),
  );
}

export interface PreviewFlightLeg {
  number: string;
  from: string;
  fromCode: string;
  to: string;
  toCode: string;
  departure: string;
  departureDate: string;
  arrival: string;
  arrivalDate: string;
  arrivalDayOffset: number;
  duration: string;
}
export interface PreviewFlight {
  airline: string;
  outbound: PreviewFlightLeg;
  inbound: PreviewFlightLeg;
}

type Airport = { name: string; code: string; zone: string };
export type SampleOrigin = Exclude<PreviewStay['departureAirport'], 'any' | 'london' | 'midlands'>;
type Destination = Airport & {
  minutes: number;
  returnFareMinor: number;
  origins: readonly SampleOrigin[];
};
const destinations: Record<string, Destination> = {
  makkah: {
    origins: ['LHR', 'MAN', 'BHX', 'EDI'],
    name: 'Jeddah King Abdulaziz',
    code: 'JED',
    minutes: 375,
    zone: 'Asia/Riyadh',
    returnFareMinor: 34000,
  },
  madinah: {
    origins: ['LHR', 'MAN', 'EDI'],
    name: 'Madinah Prince Mohammad bin Abdulaziz',
    code: 'MED',
    minutes: 360,
    zone: 'Asia/Riyadh',
    returnFareMinor: 36000,
  },
  amsterdam: {
    origins: ['SEN', 'LGW', 'LHR', 'MAN', 'BHX', 'EDI'],
    name: 'Amsterdam',
    code: 'AMS',
    minutes: 60,
    zone: 'Europe/Amsterdam',
    returnFareMinor: 9000,
  },
  benidorm: {
    origins: ['LGW', 'SEN', 'MAN', 'BHX', 'EDI'],
    name: 'Alicante',
    code: 'ALC',
    minutes: 150,
    zone: 'Europe/Madrid',
    returnFareMinor: 13000,
  },
  dublin: {
    origins: ['LHR', 'LGW', 'MAN', 'BHX', 'EDI'],
    name: 'Dublin',
    code: 'DUB',
    minutes: 80,
    zone: 'Europe/Dublin',
    returnFareMinor: 7500,
  },
  dubai: {
    origins: ['LHR', 'LGW', 'MAN', 'BHX', 'EDI'],
    name: 'Dubai',
    code: 'DXB',
    minutes: 420,
    zone: 'Asia/Dubai',
    returnFareMinor: 35000,
  },
  london: {
    origins: ['MAN', 'BHX', 'EDI'],
    name: 'London Heathrow',
    code: 'LHR',
    minutes: 80,
    zone: 'Europe/London',
    returnFareMinor: 8000,
  },
};

/** These are the demo's own routes. The same origin lists drive its picker and itineraries. */
export function sampleDestination(value: string, countryCode?: string) {
  const key = value.toLowerCase().trim();
  const aliases: Record<string, string> = {
    mecca: 'makkah',
    medina: 'madinah',
    netherlands: 'holland',
  };
  const search = aliases[key] ?? key;
  return previewDestinations.find(
    (item) =>
      (!countryCode || item.countryCode === countryCode.trim().toUpperCase()) &&
      (item.id === search || item.name.toLowerCase() === search),
  );
}

export function sampleOriginsForDestination(
  value: string,
  countryCode?: string,
): readonly SampleOrigin[] {
  const place = sampleDestination(value, countryCode);
  if (value.trim() && !place) return [];
  const hotels = previewHotels.filter(
    (hotel) =>
      !place ||
      hotel.destination === place.id ||
      hotel.location.toLowerCase().includes(place.name.toLowerCase()),
  );
  return [...new Set(hotels.flatMap((hotel) => destinations[hotel.destination]?.origins ?? []))];
}

export function matchingSampleOrigin(
  origins: readonly SampleOrigin[],
  choice: PreviewStay['departureAirport'],
) {
  if (choice === 'any') return origins[0];
  if (choice === 'london')
    return origins.find((code) => code === 'LHR' || code === 'SEN' || code === 'LGW');
  if (choice === 'midlands') return origins.find((code) => code === 'BHX');
  return origins.includes(choice) ? choice : undefined;
}

function resolveAirport(
  hotel: PreviewHotel,
  choice: PreviewStay['departureAirport'],
): Airport | undefined {
  const origin = matchingSampleOrigin(destinations[hotel.destination]?.origins ?? [], choice);
  if (!origin) return;
  const airport = previewAirports.find((item) => item.id === origin)!;
  return { ...airport, zone: 'Europe/London' };
}

function departureAirport(hotel: PreviewHotel, stay: PreviewStay) {
  for (const id of [stay.departureAirport, ...(stay.additionalAirports ?? [])]) {
    const airport = resolveAirport(hotel, id);
    if (airport) return airport;
  }
}

export function previewPackageAvailable(hotel: PreviewHotel, stay: PreviewStay) {
  return (
    stay.product === 'hotel' ||
    Boolean(
      departureAirport(hotel, stay) &&
      matchingPreviewFlights(stay).some((option) => option.id === stay.flightId),
    )
  );
}

const zoneClocks = new Map<string, Intl.DateTimeFormat>();
function offsetMinutes(timestamp: number, zone: string): number {
  let clock = zoneClocks.get(zone);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'longOffset' });
    zoneClocks.set(zone, clock);
  }
  const offset = clock.formatToParts(timestamp).find((part) => part.type === 'timeZoneName')!.value;
  if (offset === 'GMT') return 0;
  const match = /^GMT([+-])(\d{2}):(\d{2})$/.exec(offset);
  if (!match) throw new Error('Unsupported sample airport time zone offset.');
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

const dayMs = 86_400_000;
const datePlusNights = (date: string, nights: number) =>
  new Date(Date.parse(date) + nights * dayMs).toISOString().slice(0, 10);

function leg(
  from: Airport,
  to: Airport,
  date: string,
  time: string,
  minutes: number,
  number: string,
): PreviewFlightLeg {
  // Fixture departures are in daytime/evening, outside ambiguous DST switch hours.
  const wall = Date.parse(`${date}T${time}:00Z`);
  const estimate = wall - offsetMinutes(wall, from.zone) * 60_000;
  const departureUtc = wall - offsetMinutes(estimate, from.zone) * 60_000;
  const arrivalUtc = departureUtc + minutes * 60_000;
  const arrivalLocal = new Date(
    arrivalUtc + offsetMinutes(arrivalUtc, to.zone) * 60_000,
  ).toISOString();
  const arrivalDate = arrivalLocal.slice(0, 10);
  return {
    number,
    from: from.name,
    fromCode: from.code,
    to: to.name,
    toCode: to.code,
    departure: time,
    departureDate: date,
    arrival: arrivalLocal.slice(11, 16),
    arrivalDate,
    arrivalDayOffset: (Date.parse(arrivalDate) - Date.parse(date)) / dayMs,
    duration: `${Math.floor(minutes / 60)}h${minutes % 60 ? ' ' + (minutes % 60) + 'm' : ''}`,
  };
}

function flightChoice(stay: PreviewStay): FlightOption {
  return previewFlightOptions.find((option) => option.id === stay.flightId)!;
}

export function getPreviewFlight(
  hotel: PreviewHotel,
  stay: PreviewStay,
): PreviewFlight | undefined {
  if (stay.product !== 'hotel-flights' || !previewPackageAvailable(hotel, stay)) return;
  const departure = departureAirport(hotel, stay)!;
  const destination = destinations[hotel.destination]!;
  const choice = flightChoice(stay);
  const outbound = leg(
    departure,
    destination,
    stay.checkIn,
    choice.outbound,
    destination.minutes,
    'DEMO 5707',
  );
  const returnDate = datePlusNights(outbound.arrivalDate, stay.nights);
  return {
    airline: 'Example Air',
    outbound,
    inbound: leg(
      destination,
      departure,
      returnDate,
      choice.inbound,
      destination.minutes,
      'DEMO 5708',
    ),
  };
}

export function previewHotelDates(stay: PreviewStay, flight?: PreviewFlight) {
  const checkIn = flight?.outbound.arrivalDate ?? stay.checkIn;
  return { checkIn, checkOut: datePlusNights(checkIn, stay.nights) };
}

/** Illustrative GBP pricing, confined to the non-bookable sample journey. */
export function previewStayPrice(hotel: PreviewHotel, room: PreviewRoom, stay: PreviewStay) {
  const lodging = Math.round((room.weekPriceMinor * stay.nights * stay.rooms.length) / 7);
  let flights = 0;
  if (stay.product === 'hotel-flights') {
    const guests = stay.rooms.reduce(
      (count, room) => count + room.adults + room.childrenAges.length,
      0,
    );
    const weekday = new Date(`${stay.checkIn}T12:00:00Z`).getUTCDay();
    const supplement = [0, 1000, 2000, 2000, 1000, 4000, 5000][weekday]!;
    flights =
      (destinations[hotel.destination]!.returnFareMinor +
        flightChoice(stay).priceMinor +
        supplement) *
      guests;
  }
  return { lodging, flights, total: lodging + flights };
}
