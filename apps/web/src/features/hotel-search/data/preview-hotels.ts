import { z } from 'zod';

/** Presentation fixtures only. These IDs and amounts never enter a booking API. */
export interface PreviewRoom {
  id: string;
  name: string;
  board: string;
  refundable: boolean;
  weekPriceMinor: number;
  image: string;
}

export interface PreviewHotel {
  id: string;
  name: string;
  destination: string;
  location: string;
  /** Illustrative positions for the sample map, never verified hotel addresses. */
  latitude: number;
  longitude: number;
  stars: number;
  image: string;
  images: string[];
  reviewScore: number;
  reviewCount: number;
  description: string;
  facilities: string[];
  rooms: PreviewRoom[];
}

const previewAirport = z.enum([
  'any',
  'london',
  'midlands',
  'SEN',
  'LGW',
  'LHR',
  'MAN',
  'BHX',
  'EDI',
]);
export const previewStaySchema = z.object({
  product: z.enum(['hotel', 'hotel-flights']).default('hotel'),
  departureAirport: previewAirport.default('any'),
  additionalAirports: z
    .array(previewAirport.exclude(['any']))
    .min(1)
    .max(8)
    .optional(),
  exampleDeparture: z.literal(true).optional(),
  flightId: z.enum(['standard', 'early', 'evening']).default('standard'),
  outboundTime: z.enum(['morning', 'afternoon', 'evening']).optional(),
  returnTime: z.enum(['morning', 'afternoon', 'evening']).optional(),
  flexibility: z.union([z.literal(3), z.literal(7)]).optional(),
  preferredDeparture: z.iso
    .date()
    .refine((day) => day >= '2000-01-01' && day <= '2099-12-31')
    .optional(),
  catalogueDestination: z.string().trim().min(1).max(100).optional(),
  destinationCountryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  destinationRegion: z.string().trim().min(1).max(100).optional(),
  destination: z.string().max(80).default(''),
  checkIn: z.iso
    .date()
    .refine((day) => day >= '2000-01-01' && day <= '2099-12-31')
    .default('2027-02-16'),
  nights: z.coerce.number().int().min(1).max(30).default(7),
  rooms: z
    .array(
      z.object({
        adults: z.number().int().min(1).max(4),
        childrenAges: z.array(z.number().int().min(0).max(17)).max(2),
      }),
    )
    .min(1)
    .max(4)
    .default([{ adults: 1, childrenAges: [] }]),
});

export type PreviewStay = z.infer<typeof previewStaySchema>;
export const DEFAULT_PREVIEW_STAY: PreviewStay = previewStaySchema.parse({});

export const previewDestinations = [
  {
    id: 'makkah',
    countryCode: 'SA',
    name: 'Makkah',
    subtitle: 'Saudi Arabia · flights via Jeddah',
    image: '/images/makkah.jpg',
  },
  {
    id: 'madinah',
    countryCode: 'SA',
    name: 'Madinah',
    subtitle: 'Saudi Arabia · flights to Madinah',
    image: '/images/madinah.jpg',
  },
  {
    id: 'saudi-arabia',
    countryCode: 'SA',
    name: 'Saudi Arabia',
    subtitle: 'Country',
    image: '/images/makkah-skyline.jpg',
  },
  {
    id: 'ireland',
    countryCode: 'IE',
    name: 'Republic of Ireland',
    subtitle: 'Country',
    image: '/images/destinations/dublin.jpg',
  },
  {
    id: 'dublin',
    countryCode: 'IE',
    name: 'Dublin',
    subtitle: 'Leinster, Republic of Ireland',
    image: '/images/destinations/dublin.jpg',
  },
  {
    id: 'leinster',
    countryCode: 'IE',
    name: 'Leinster',
    subtitle: 'Republic of Ireland',
    image: '/images/destinations/dublin.jpg',
  },
  {
    id: 'holland',
    countryCode: 'NL',
    name: 'Holland',
    subtitle: 'Country',
    image: '/images/destinations/amsterdam.jpg',
  },
  {
    id: 'amsterdam',
    countryCode: 'NL',
    name: 'Amsterdam',
    subtitle: 'Holland',
    image: '/images/destinations/amsterdam.jpg',
  },
  { id: 'spain', countryCode: 'ES', name: 'Spain', subtitle: 'Country', image: '/images/city.jpg' },
  {
    id: 'benidorm',
    countryCode: 'ES',
    name: 'Benidorm',
    subtitle: 'Costa Blanca, Spain',
    image: '/images/destinations/benidorm.jpg',
  },
  {
    id: 'dubai',
    countryCode: 'AE',
    name: 'Dubai',
    subtitle: 'United Arab Emirates',
    image: '/images/dubai.jpg',
  },
  {
    id: 'london',
    countryCode: 'GB',
    name: 'London',
    subtitle: 'England, United Kingdom',
    image: '/images/destinations/london.jpg',
  },
];

const makeRooms = (weekPriceMinor: number): PreviewRoom[] => [
  {
    id: 'single-balcony',
    name: 'Classic Room with Balcony/Terrace',
    board: 'Breakfast included',
    refundable: false,
    weekPriceMinor,
    image: '/images/hotels/deluxe-room.jpg',
  },
  {
    id: 'double-balcony',
    name: 'Superior Room with Balcony/Terrace',
    board: 'Breakfast included',
    refundable: false,
    weekPriceMinor: weekPriceMinor + 5400,
    image: '/images/hotels/luxury-suite.jpg',
  },
  {
    id: 'flexible-balcony',
    name: 'Superior Room with Balcony/Terrace',
    board: 'Breakfast included',
    refundable: true,
    weekPriceMinor: weekPriceMinor + 5900,
    image: '/images/hotels/deluxe-room.jpg',
  },
];

export const previewHotels: PreviewHotel[] = [
  {
    id: 'makkah-courtyard-stay',
    name: 'Makkah Courtyard House',
    destination: 'makkah',
    location: 'Makkah, Saudi Arabia',
    latitude: 21.416,
    longitude: 39.821,
    stars: 4,
    image: '/images/hotels/boutique-courtyard.jpg',
    images: [
      '/images/hotels/boutique-courtyard.jpg',
      '/images/hotels/deluxe-room.jpg',
      '/images/makkah.jpg',
    ],
    reviewScore: 8.8,
    reviewCount: 86,
    description:
      'A fictional courtyard hotel in Makkah with breakfast and family room options. This sample itinerary flies into Jeddah. Ground transfers are optional.',
    facilities: ['Family rooms', 'Breakfast', 'Free Wi-Fi', 'Air conditioning'],
    rooms: makeRooms(56000),
  },
  {
    id: 'makkah-hillside-stay',
    name: 'Makkah Hillside Suites',
    destination: 'makkah',
    location: 'Makkah, Saudi Arabia',
    latitude: 21.429,
    longitude: 39.847,
    stars: 5,
    image: '/images/hotels/luxury-suite.jpg',
    images: [
      '/images/hotels/luxury-suite.jpg',
      '/images/hotels/hotel-lobby.jpg',
      '/images/makkah-skyline.jpg',
    ],
    reviewScore: 9.1,
    reviewCount: 114,
    description:
      'A fictional suite hotel in Makkah with an on-site restaurant. Sample return flights serve Jeddah, with an optional airport transfer to Makkah.',
    facilities: ['Restaurant', 'Family rooms', '24-hour reception', 'Free Wi-Fi'],
    rooms: makeRooms(73500),
  },
  {
    id: 'madinah-palm-stay',
    name: 'Madinah Palm Court',
    destination: 'madinah',
    location: 'Madinah, Saudi Arabia',
    latitude: 24.465,
    longitude: 39.605,
    stars: 4,
    image: '/images/hotels/hotel-lobby.jpg',
    images: [
      '/images/hotels/hotel-lobby.jpg',
      '/images/hotels/deluxe-room.jpg',
      '/images/madinah.jpg',
    ],
    reviewScore: 8.7,
    reviewCount: 92,
    description:
      'A fictional breakfast-inclusive hotel in Madinah with family rooms. Sample return flights use Madinah airport, with optional transfers.',
    facilities: ['Breakfast', 'Family rooms', 'Free Wi-Fi', 'Air conditioning'],
    rooms: makeRooms(49000),
  },
  {
    id: 'madinah-garden-stay',
    name: 'Madinah Garden Suites',
    destination: 'madinah',
    location: 'Madinah, Saudi Arabia',
    latitude: 24.474,
    longitude: 39.622,
    stars: 5,
    image: '/images/hotels/luxury-suite.jpg',
    images: [
      '/images/hotels/luxury-suite.jpg',
      '/images/hotels/boutique-courtyard.jpg',
      '/images/madinah.jpg',
    ],
    reviewScore: 9.2,
    reviewCount: 117,
    description:
      'A fictional suite hotel in Madinah with a courtyard and restaurant. The illustrative itinerary arrives at Madinah airport.',
    facilities: ['Restaurant', '24-hour reception', 'Free Wi-Fi'],
    rooms: makeRooms(66500),
  },
  {
    id: 'pueblo-benidorm',
    name: 'Servigroup Pueblo Benidorm',
    destination: 'benidorm',
    location: 'Benidorm, Costa Blanca, Spain',
    latitude: 38.542,
    longitude: -0.111,
    stars: 3,
    image: '/images/hotels/resort-pool.jpg',
    images: [
      '/images/hotels/resort-pool.jpg',
      '/images/hotels/deluxe-room.jpg',
      '/images/hotels/hotel-lobby.jpg',
      '/images/hotels/infinity-pool.jpg',
    ],
    reviewScore: 8.8,
    reviewCount: 3050,
    description:
      'Make yourself at home in sunny Benidorm. Spend slow mornings by the pool, enjoy breakfast on the terrace and stroll to the beach. This illustrative hotel brings a relaxed Mediterranean escape to life.',
    facilities: [
      'Outdoor pool',
      'Free Wi-Fi',
      'Restaurant',
      'Air conditioning',
      'Family rooms',
      '24-hour reception',
    ],
    rooms: makeRooms(45000),
  },
  {
    id: 'lancaster-amsterdam',
    name: 'Leonardo Boutique Hotel The Lancaster Amsterdam',
    destination: 'amsterdam',
    location: 'Amsterdam, Holland · 0.6 km from the city centre',
    latitude: 52.366,
    longitude: 4.91,
    stars: 4,
    image: '/images/hotels/boutique-courtyard.jpg',
    images: [
      '/images/hotels/boutique-courtyard.jpg',
      '/images/hotels/luxury-suite.jpg',
      '/images/hotels/hotel-lobby.jpg',
    ],
    reviewScore: 8.6,
    reviewCount: 2272,
    description:
      'A charming city escape with peaceful rooms and welcoming spaces. Discover canals, neighbourhood cafés and the best of the city from your doorstep.',
    facilities: [
      'Free Wi-Fi',
      'Breakfast',
      'Air conditioning',
      'Bicycle hire',
      '24-hour reception',
    ],
    rooms: makeRooms(23900),
  },
  {
    id: 'eden-amsterdam',
    name: 'Leonardo Eden Hotel Amsterdam City Center',
    destination: 'amsterdam',
    location: 'Amsterdam, Holland · 0.4 km from the city centre',
    latitude: 52.367,
    longitude: 4.898,
    stars: 4,
    image: '/images/hotels/city-hotel.jpg',
    images: [
      '/images/hotels/city-hotel.jpg',
      '/images/hotels/deluxe-room.jpg',
      '/images/hotels/hotel-lobby.jpg',
    ],
    reviewScore: 8.4,
    reviewCount: 1854,
    description:
      'A comfortable base for your next city break, with light-filled rooms, relaxed dining and local sights within easy reach.',
    facilities: ['Free Wi-Fi', 'Restaurant', 'Air conditioning', '24-hour reception'],
    rooms: makeRooms(26800),
  },
  {
    id: 'dublin-courtyard',
    name: 'The Dublin Courtyard Hotel',
    destination: 'dublin',
    location: 'Dublin, Leinster, Republic of Ireland',
    latitude: 53.342,
    longitude: -6.258,
    stars: 4,
    image: '/images/hotels/boutique-courtyard.jpg',
    images: ['/images/hotels/boutique-courtyard.jpg', '/images/hotels/deluxe-room.jpg'],
    reviewScore: 9.1,
    reviewCount: 982,
    description:
      'An inviting courtyard retreat with cosy rooms, a generous breakfast and a handy city location. A fictional hotel for exploring the booking experience.',
    facilities: ['Free Wi-Fi', 'Breakfast', 'Restaurant', 'Family rooms'],
    rooms: makeRooms(32900),
  },
  {
    id: 'dubai-palm',
    name: 'Palm Bay Resort Dubai',
    destination: 'dubai',
    location: 'Palm Jumeirah, Dubai, United Arab Emirates',
    latitude: 25.113,
    longitude: 55.138,
    stars: 5,
    image: '/images/hotels/palm-resort.jpg',
    images: [
      '/images/hotels/palm-resort.jpg',
      '/images/hotels/infinity-pool.jpg',
      '/images/hotels/luxury-suite.jpg',
    ],
    reviewScore: 9.4,
    reviewCount: 4120,
    description:
      'An illustrative beachfront resort with open sea views, spacious rooms and a pool made for lazy afternoons.',
    facilities: [
      'Private beach',
      'Outdoor pool',
      'Free Wi-Fi',
      'Spa',
      'Restaurant',
      'Air conditioning',
    ],
    rooms: makeRooms(74900),
  },
  {
    id: 'london-gardens',
    name: 'London Garden House',
    destination: 'london',
    location: 'Kensington, London, England, United Kingdom',
    latitude: 51.5,
    longitude: -0.191,
    stars: 4,
    image: '/images/hotels/city-hotel.jpg',
    images: ['/images/hotels/city-hotel.jpg', '/images/hotels/luxury-suite.jpg'],
    reviewScore: 8.9,
    reviewCount: 1250,
    description:
      'Discover a relaxed city stay near leafy gardens, museums and neighbourhood restaurants. Fictional rooms and prices for the UI preview.',
    facilities: ['Free Wi-Fi', 'Breakfast', 'Air conditioning', '24-hour reception'],
    rooms: makeRooms(38900),
  },
];

const money = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  trailingZeroDisplay: 'stripIfInteger',
});
export function previewMoney(amount: number): string {
  return money.format(amount / 100);
}

/** A bounded URL model keeps shareable demo selections separate from guest information. */
export function readPreviewStay(params: { get(name: string): string | null }): PreviewStay {
  const encodedRooms = params.get('rooms');
  let rooms: unknown;
  if (encodedRooms && encodedRooms.length <= 1024) {
    try {
      rooms = JSON.parse(encodedRooms) as unknown;
    } catch {
      return { ...DEFAULT_PREVIEW_STAY };
    }
  }
  const parsed = previewStaySchema.safeParse({
    product: params.get('product') ?? undefined,
    departureAirport: params.get('departureAirport') ?? undefined,
    ...(params.get('additionalAirports')
      ? { additionalAirports: params.get('additionalAirports')!.split(',') }
      : {}),
    ...(params.get('exampleDeparture') === 'true' ? { exampleDeparture: true } : {}),
    flightId: params.get('flightId') ?? undefined,
    ...(params.get('outboundTime') ? { outboundTime: params.get('outboundTime') } : {}),
    ...(params.get('returnTime') ? { returnTime: params.get('returnTime') } : {}),
    ...(params.get('flexibility') ? { flexibility: Number(params.get('flexibility')) } : {}),
    ...(params.get('preferredDeparture')
      ? { preferredDeparture: params.get('preferredDeparture') }
      : {}),
    ...(params.get('destinationCountryCode')
      ? { destinationCountryCode: params.get('destinationCountryCode') }
      : {}),
    ...(params.get('destinationRegion')
      ? { destinationRegion: params.get('destinationRegion') }
      : {}),
    ...(params.get('catalogueDestination')
      ? { catalogueDestination: params.get('catalogueDestination') }
      : {}),
    destination: params.get('destination') ?? undefined,
    checkIn: params.get('checkIn') ?? undefined,
    nights: params.get('nights') ?? undefined,
    rooms,
  });
  return parsed.success ? parsed.data : { ...DEFAULT_PREVIEW_STAY };
}

export function changePreviewDestination(stay: PreviewStay, destination: string): PreviewStay {
  if (stay.destination === destination) return stay;
  return {
    ...stay,
    destination,
    catalogueDestination: undefined,
    destinationCountryCode: undefined,
    destinationRegion: undefined,
  };
}

export function previewHref(
  path: string,
  stay: PreviewStay,
  extra: Record<string, string> = {},
): string {
  const params = new URLSearchParams({
    product: stay.product,
    departureAirport: stay.departureAirport,
    ...(stay.additionalAirports?.length
      ? { additionalAirports: stay.additionalAirports.join(',') }
      : {}),
    ...(stay.exampleDeparture ? { exampleDeparture: 'true' } : {}),
    flightId: stay.flightId,
    ...(stay.outboundTime ? { outboundTime: stay.outboundTime } : {}),
    ...(stay.returnTime ? { returnTime: stay.returnTime } : {}),
    ...(stay.flexibility ? { flexibility: String(stay.flexibility) } : {}),
    ...(stay.preferredDeparture ? { preferredDeparture: stay.preferredDeparture } : {}),
    ...(stay.destinationCountryCode ? { destinationCountryCode: stay.destinationCountryCode } : {}),
    ...(stay.destinationRegion ? { destinationRegion: stay.destinationRegion } : {}),
    ...(stay.catalogueDestination ? { catalogueDestination: stay.catalogueDestination } : {}),
    destination: stay.destination,
    checkIn: stay.checkIn,
    nights: String(stay.nights),
    rooms: JSON.stringify(stay.rooms),
    ...extra,
  });
  return `${path}?${params.toString()}`;
}

export function previewComparisonAirports(value: string | undefined | null) {
  const airports = previewAirport.array().min(1).max(9).safeParse(value?.split(','));
  return airports.success ? airports.data : undefined;
}

/** Carry only the public browsing choices needed to return from sample checkout. */
export function previewDealContext(params: { get(name: string): string | null }) {
  const context: Record<string, string> = {};
  const returnSearch = params.get('returnSearch');
  if (returnSearch !== null && returnSearch.length <= 4096) context.returnSearch = returnSearch;
  const priceView = params.get('priceView');
  if (priceView === 'total' || priceView === 'perPerson') context.priceView = priceView;
  const board = params.get('dealBoard');
  if (board && board.length <= 100) context.dealBoard = board;
  const airports = previewComparisonAirports(params.get('searchAirports'));
  if (airports) context.searchAirports = airports.join(',');
  return context;
}

export function previewResultsHref(stay: PreviewStay, returnSearch?: string) {
  // Only the query varies. The return destination stays on the holiday results page.
  return returnSearch !== undefined
    ? '/holidays' + (returnSearch ? '?' + new URLSearchParams(returnSearch).toString() : '')
    : previewHref('/preview/hotels', stay);
}
