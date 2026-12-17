import {
  type HolidayPlan,
  holidayPlanSchema,
  maxDepartureAirports,
  type RoomOccupancy,
} from '@hotel/contracts';
import { z } from 'zod';

import { addNights } from './itinerary';

export type HolidaySearchDraft = {
  destination: string;
  destinationLabel?: string;
  destinationCountryCode?: string;
  destinationRegion?: string;
  hotelId?: string;
  hotelName?: string;
  checkIn: string;
  checkOut: string;
  departureMonth?: string;
  nights: number;
  rooms: RoomOccupancy[];
  airport: HolidayPlan['airport'];
  additionalAirports?: HolidayPlan['additionalAirports'];
  flexibility: HolidayPlan['flexibility'];
};

export function suggestedHolidayDeparture(draft: HolidaySearchDraft, today: string) {
  if (!draft.departureMonth) return addNights(today, 30);
  return draft.departureMonth === today.slice(0, 7) ? today : draft.departureMonth + '-01';
}

export function initialHolidaySearchDraft(): HolidaySearchDraft {
  return {
    destination: '',
    checkIn: '',
    checkOut: '',
    nights: 7,
    rooms: [{ adults: 2, childrenAges: [] }],
    airport: 'LON',
    flexibility: 0,
  };
}

const sorts = z.enum(['POPULAR', 'PRICE_ASC', 'PRICE_DESC', 'RATING']);
export type HolidaySort = z.infer<typeof sorts>;

type Query = URLSearchParams | Record<string, string | string[] | undefined>;
const planFields = holidayPlanSchema.shape;
const stopFields = planFields.stops.element.shape;
const airports = z
  .string()
  .max(200)
  .transform((value) => (value === '' ? ['ANY'] : value.split(/[,-]/)))
  .pipe(z.array(planFields.airport).min(1).max(maxDepartureAirports))
  .refine(
    (values) =>
      new Set(values).size === values.length && (!values.includes('ANY') || values.length === 1),
  );

const wholeNumber = z.string().regex(/^\d+$/).transform(Number);
const rooms = z
  .string()
  .max(128)
  .regex(/^\d+(?:-\d+)*(?:,\d+(?:-\d+)*)*$/)
  .transform((value) =>
    value.split(',').map((room) => {
      const [adults, ...childrenAges] = room.split('-').map(Number);
      return { adults, childrenAges };
    }),
  )
  .pipe(planFields.rooms);
const destinationFields = z
  .object({
    destination: z.string().trim().max(100).default(''),
    destinationLabel: stopFields.city.optional(),
    destinationCountryCode: stopFields.countryCode,
    destinationRegion: stopFields.region,
    hotelId: stopFields.hotelId,
    hotelName: stopFields.hotelName,
  })
  .refine((fields) => !(fields.hotelId || fields.hotelName) || Boolean(fields.destination));

function encodeAirports(draft: HolidaySearchDraft) {
  return [draft.airport, ...(draft.additionalAirports ?? [])].join(',');
}

function encodeRooms(party: RoomOccupancy[]) {
  return party.map((room) => [room.adults, ...room.childrenAges].join('-')).join(',');
}

export function holidayResultsHref(
  draft: HolidaySearchDraft,
  sort: HolidaySort = 'POPULAR',
  page = 1,
) {
  const params = new URLSearchParams({
    departureAirports: encodeAirports(draft),
    nights: String(draft.nights),
    rooms: encodeRooms(draft.rooms),
    flexibility: draft.departureMonth ? '-2' : String(draft.flexibility),
    sort,
  });
  const date = draft.departureMonth ? draft.departureMonth + '-01' : draft.checkIn;
  if (date) params.set('date', date);
  for (const field of Object.keys(
    destinationFields.shape,
  ) as (keyof typeof destinationFields.shape)[]) {
    const value = draft[field]?.trim();
    if (value) params.set(field, value);
  }
  if (page > 1) params.set('page', String(page));
  return '/holidays?' + params;
}

export function readHolidayResults(params: Query, today?: string) {
  let invalid = false;
  function valueOf(key: string) {
    const value = params instanceof URLSearchParams ? params.getAll(key) : params[key];
    if (!Array.isArray(value)) return value;
    if (value.length > 1) invalid = true;
    return value.length === 1 ? value[0] : undefined;
  }
  function read<T>(key: string, schema: z.ZodType<T>, fallback: T): T {
    const value = valueOf(key);
    if (value === undefined) return fallback;
    const parsed = schema.safeParse(value);
    if (parsed.success) return parsed.data;
    invalid = true;
    return fallback;
  }
  const defaults = initialHolidaySearchDraft();
  const selected = read('departureAirports', airports, [defaults.airport]);
  const [airport = defaults.airport, ...additionalAirports] = selected;
  const date = read('date', planFields.departure, '');
  const nights = read('nights', wholeNumber.pipe(stopFields.nights), defaults.nights);
  const party = read('rooms', rooms, defaults.rooms);
  const flexibility = read(
    'flexibility',
    z.union([
      z.literal('-2').transform(() => -2 as const),
      wholeNumber.pipe(planFields.flexibility),
    ]),
    defaults.flexibility,
  );
  const departureMonth = flexibility === -2 && date.endsWith('-01') ? date.slice(0, 7) : undefined;
  if (flexibility === -2 && !departureMonth) invalid = true;
  const departure = flexibility === -2 ? '' : date;
  if (
    today &&
    ((departure && departure < today) || (departureMonth && departureMonth < today.slice(0, 7)))
  )
    invalid = true;
  const sort = read('sort', sorts, 'POPULAR');
  const page = read('page', wholeNumber.pipe(z.number().int().min(1).max(1000000)), 1);
  const location = destinationFields.safeParse(
    Object.fromEntries(Object.keys(destinationFields.shape).map((key) => [key, valueOf(key)])),
  );
  const draft: HolidaySearchDraft = {
    ...defaults,
    ...(location.success ? location.data : {}),
    airport,
    ...(additionalAirports.length
      ? { additionalAirports: additionalAirports.filter((code) => code !== 'ANY') }
      : {}),
    checkIn: departure,
    checkOut: departure ? addNights(departure, nights) : '',
    ...(departureMonth ? { departureMonth } : {}),
    nights,
    rooms: party,
    flexibility: flexibility === -2 ? 0 : flexibility,
  };
  return { draft, sort, page, invalid: invalid || !location.success };
}

// The results link retains the original search while the deal can be customised in place.
export function holidayDealResultsParams(params: URLSearchParams) {
  const resultsQuery = new URLSearchParams(params);
  for (const key of [
    'dealDate',
    'dealNights',
    'dealAirports',
    'dealRooms',
    'dealOrigin',
    'dealArrival',
    'dealOffer',
    'dealRoom',
    'dealBags',
    'dealNationality',
    'nationality',
    'dealReturn',
    'dealBoard',
    'dealCurrency',
  ])
    resultsQuery.delete(key);
  const dealQuery = new URLSearchParams(resultsQuery);
  for (const [override, field] of [
    ['dealAirports', 'departureAirports'],
    ['dealRooms', 'rooms'],
  ] as const) {
    if (!params.has(override)) continue;
    dealQuery.delete(field);
    for (const value of params.getAll(override)) dealQuery.append(field, value);
  }
  return { resultsQuery, dealQuery };
}

export function linkedHolidayHref(supplied: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const key of ['date', 'departureAirports', 'rooms', 'nights', 'flexibility']) {
    const value = supplied[key];
    if (Array.isArray(value)) value.forEach((item) => query.append(key, item));
    else if (value !== undefined) query.set(key, value);
  }
  // Verified by hotel name and city in the two catalogues. The numeric namespaces differ.
  const hurghadaHotel =
    supplied.masterId === '449586'
      ? '1237162'
      : supplied.masterId === '13208375'
        ? '5021318'
        : undefined;
  if (hurghadaHotel) {
    if (!query.has('departureAirports')) query.set('departureAirports', 'ANY');
    query.set('destination', '121580');
    query.set('destinationLabel', 'Hurghada');
    query.set('destinationCountryCode', 'EG');
    return '/holidays/' + hurghadaHotel + '?' + query;
  }
  query.set('chooseHotel', '1');
  return '/holidays?' + query;
}

export function editedHolidayDealParams(current: URLSearchParams, draft: HolidaySearchDraft) {
  const next = new URLSearchParams(current);
  for (const key of [
    'dealRoom',
    'dealOffer',
    'dealOrigin',
    'dealArrival',
    'dealReturn',
    'nationality',
    'dealNationality',
  ])
    next.delete(key);
  next.set('dealDate', draft.checkIn);
  next.set('dealNights', String(draft.nights));
  next.set('dealAirports', encodeAirports(draft));
  next.set('dealRooms', encodeRooms(draft.rooms));
  return next;
}
