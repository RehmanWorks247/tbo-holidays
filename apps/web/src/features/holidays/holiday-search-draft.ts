import {
  type FlightSegment,
  type HolidayPlan,
  holidayPlanSchema,
  type HotelRate,
} from '@hotel/contracts';
import { z } from 'zod';

import {
  canonicalSampleAirport,
  matchingSampleOrigin,
  previewPackageAvailable,
  sampleAirport,
  sampleDestination,
  sampleOriginsForDestination,
} from '@/features/hotel-search/data/preview-flights';
import {
  DEFAULT_PREVIEW_STAY,
  previewDestinations,
  previewHotels,
  type PreviewStay,
} from '@/features/hotel-search/data/preview-hotels';

import {
  holidayResultsHref,
  type HolidaySearchDraft,
  suggestedHolidayDeparture,
} from './holiday-results-query';
import { addNights, planHref } from './itinerary';

export {
  holidayResultsHref,
  type HolidaySearchDraft,
  type HolidaySort,
  initialHolidaySearchDraft,
  readHolidayResults,
} from './holiday-results-query';

function planFromDraft(draft: HolidaySearchDraft): HolidayPlan {
  const destination = draft.destination.trim();
  const city = (draft.destinationLabel || destination).trim();
  return {
    airport: draft.airport,
    ...(draft.additionalAirports?.length ? { additionalAirports: draft.additionalAirports } : {}),
    departure: draft.checkIn,
    flexibility: draft.flexibility,
    rooms: draft.rooms,
    stops: [
      {
        city,
        nights: draft.nights,
        ...(destination && destination !== city ? { destinationId: destination } : {}),
        ...(draft.destinationCountryCode ? { countryCode: draft.destinationCountryCode } : {}),
        ...(draft.destinationRegion ? { region: draft.destinationRegion } : {}),
        ...(draft.hotelId ? { hotelId: draft.hotelId } : {}),
        ...(draft.hotelName ? { hotelName: draft.hotelName } : {}),
      },
    ],
    board: 'Any board',
    direct: false,
    transfers: false,
  };
}

/** The planner accepts a partially completed search. Enquiry creation still requires a full valid plan. */
const stopSchema = holidayPlanSchema.shape.stops.element;
const openPlanSelection = holidayPlanSchema.safeExtend({
  departure: holidayPlanSchema.shape.departure.or(z.literal('')),
  stops: z
    .array(stopSchema.safeExtend({ city: stopSchema.shape.city.or(z.literal('')) }))
    .length(1),
});
// A search can resolve its selected hotel's display name from the catalogue after navigation.
// Enquiries retain the full property-name requirement in openPlanSelection.
const resultsSelection = openPlanSelection.safeExtend({
  stops: z.array(z.strictObject(openPlanSelection.shape.stops.element.shape)).length(1),
});

function validateOpenPlan(input: unknown): HolidayPlan | undefined {
  const result = openPlanSelection.safeParse(input);
  return result.success ? result.data : undefined;
}

export function parseOpenPlan(value?: string | string[]): HolidayPlan | null {
  if (typeof value !== 'string' || value.length > 3000) return null;
  try {
    return validateOpenPlan(JSON.parse(value) as unknown) ?? null;
  } catch {
    return null;
  }
}

function plannerTarget(plan: HolidayPlan) {
  return plan.departure && plan.stops[0]?.city
    ? planHref(plan)
    : '/holidays?' + new URLSearchParams({ search: JSON.stringify(plan) });
}

export function sampleStayForDraft(
  draft: HolidaySearchDraft,
  today: string,
): PreviewStay | undefined {
  if (draft.hotelId) return;
  const plan = validateOpenPlan(planFromDraft(draft));
  if (!plan) return;
  const stop = plan.stops[0]!;
  const airport = sampleAirport(plan.airport);
  const alternatives = (plan.additionalAirports ?? []).map(sampleAirport);
  if (
    stop.hotelName ||
    !airport ||
    alternatives.some((code) => !code || code === 'any') ||
    plan.departure > '2099-12-31'
  )
    return;
  const destination = sampleDestination(stop.city, stop.countryCode);
  if (stop.city && !destination) return;
  const served = sampleOriginsForDestination(stop.city, stop.countryCode);
  if (![airport, ...alternatives].every((code) => code && matchingSampleOrigin(served, code)))
    return;
  if (draft.departureMonth && !validDepartureMonth(draft.departureMonth, today)) return;
  const checkIn = plan.departure || suggestedHolidayDeparture(draft, today);
  if (checkIn < today || checkIn > '2099-12-31') return;
  const stay: PreviewStay = {
    ...DEFAULT_PREVIEW_STAY,
    product: 'hotel-flights',
    departureAirport: airport,
    destination: destination?.id ?? '',
    ...(alternatives.length
      ? {
          additionalAirports: alternatives.filter(
            (code): code is Exclude<PreviewStay['departureAirport'], 'any'> =>
              Boolean(code && code !== 'any'),
          ),
        }
      : {}),
    checkIn,
    rooms: plan.rooms,
    nights: stop.nights,
    ...(!plan.departure ? { exampleDeparture: true as const } : {}),
    ...(plan.flexibility ? { flexibility: plan.flexibility, preferredDeparture: checkIn } : {}),
    ...(stop.countryCode ? { destinationCountryCode: stop.countryCode } : {}),
    ...(stop.region ? { destinationRegion: stop.region } : {}),
    ...(stop.destinationId ? { catalogueDestination: stop.destinationId } : {}),
  };
  const hasInventory = previewHotels.some(
    (hotel) =>
      (!destination ||
        hotel.destination === destination.id ||
        hotel.location.toLowerCase().includes(destination.name.toLowerCase())) &&
      previewPackageAvailable(hotel, stay),
  );
  return hasInventory ? stay : undefined;
}

function validDepartureMonth(month: string, today: string) {
  return (
    holidayPlanSchema.shape.departure.safeParse(month + '-01').success && month >= today.slice(0, 7)
  );
}

function draftError(draft: HolidaySearchDraft, today: string, purpose: 'search' | 'enquiry') {
  if (draft.rooms.some((room) => room.childrenAges.some((age) => !Number.isFinite(age))))
    return { error: 'Choose each child’s age on the departure date.', field: 'rooms' } as const;
  if (
    draft.departureMonth &&
    (draft.checkIn || draft.flexibility || !validDepartureMonth(draft.departureMonth, today))
  )
    return { error: 'Choose a departure month from this month onwards.', field: 'date' } as const;
  if (draft.checkIn && !holidayPlanSchema.shape.departure.safeParse(draft.checkIn).success)
    return { error: 'Choose a valid departure date.', field: 'date' } as const;
  if (draft.checkIn && draft.checkIn < today)
    return { error: 'Choose a departure date from today onwards.', field: 'date' } as const;
  const plan = planFromDraft(draft);
  if (purpose === 'search' && draft.hotelId && !draft.destinationLabel)
    plan.stops[0] = { ...plan.stops[0]!, city: '', destinationId: draft.destination };
  const schema = purpose === 'search' ? resultsSelection : openPlanSelection;
  if (
    !schema.safeParse(plan).success ||
    ((draft.hotelId || draft.hotelName) && !draft.destination.trim())
  )
    return {
      error:
        'Choose a listed destination or enter a city or country name, and check the rooms and dates.',
      field: 'destination',
    } as const;
}

export function holidayEnquiryHref(draft: HolidaySearchDraft) {
  return plannerTarget(planFromDraft(draft));
}

type SearchTarget =
  | { href: string; error?: undefined; field?: undefined }
  | { href?: undefined; error: string; field: 'date' | 'destination' | 'rooms' };

export function packageEnquiryTarget(
  draft: HolidaySearchDraft,
  today: string,
  preferences?: Pick<
    HolidayPlan,
    'outboundTime' | 'returnTime' | 'requestedFlights' | 'firstCheckIn'
  >,
  room?: Pick<HotelRate, 'roomName' | 'mealType'> & {
    terms?: Pick<NonNullable<HotelRate['terms']>, 'roomNames'>;
  },
): SearchTarget {
  const error = draftError(draft, today, 'enquiry');
  if (error) return error;
  const plan = { ...planFromDraft(draft), ...preferences };
  if (room) {
    plan.stops[0]!.requestedRoom = {
      names: room.terms?.roomNames ?? [room.roomName],
      ...(room.mealType ? { board: room.mealType } : {}),
    };
  }
  const href = plannerTarget(plan);
  if (
    !openPlanSelection.safeParse(plan).success ||
    href.length + '/account/enquiries'.length > 8192
  )
    return {
      field: 'rooms',
      error: 'These preferences are too long to share. Choose another room or start a new enquiry.',
    };
  return { href };
}

export function requestedReturnFlights(legs: FlightSegment[][]): HolidayPlan['requestedFlights'] {
  function direction(segments?: FlightSegment[]) {
    const first = segments?.[0];
    const last = segments?.at(-1);
    if (!segments || !first || !last) return;
    return {
      origin: first.origin,
      destination: last.destination,
      departure: first.departure,
      arrival: last.arrival,
      services: segments.map((segment) => segment.airline + ' ' + segment.flightNumber),
    };
  }
  const outbound = direction(legs[0]);
  const inbound = direction(legs[1]);
  return outbound && inbound ? [outbound, inbound] : undefined;
}

export function packageSearchTarget(draft: HolidaySearchDraft, today: string): SearchTarget {
  return draftError(draft, today, 'search') ?? { href: holidayResultsHref(draft) };
}

export function previewEnquiryHref(
  stay: PreviewStay,
  preferences?: { airportTransfer: boolean; board: HolidayPlan['board'] },
) {
  const place = previewDestinations.find((option) => option.id === stay.destination);
  const option = (value: NonNullable<PreviewStay['outboundTime']>) =>
    (({ morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' }) as const)[value];
  const alternatives = (stay.additionalAirports ?? []).map((code) => canonicalSampleAirport[code]);
  return plannerTarget({
    airport: canonicalSampleAirport[stay.departureAirport],
    ...(alternatives.length ? { additionalAirports: alternatives } : {}),
    departure: stay.exampleDeparture ? '' : stay.checkIn,
    flexibility: stay.flexibility ?? 0,
    rooms: stay.rooms,
    stops: [
      {
        city: place?.name ?? '',
        nights: stay.nights,
        ...(stay.destinationCountryCode ? { countryCode: stay.destinationCountryCode } : {}),
        ...(stay.destinationRegion ? { region: stay.destinationRegion } : {}),
        ...(stay.catalogueDestination ? { destinationId: stay.catalogueDestination } : {}),
      },
    ],
    board: preferences?.board ?? 'Any board',
    direct: false,
    transfers: preferences?.airportTransfer ?? false,
    ...(stay.outboundTime ? { outboundTime: option(stay.outboundTime) } : {}),
    ...(stay.returnTime ? { returnTime: option(stay.returnTime) } : {}),
  });
}

export function changeDeparture(draft: HolidaySearchDraft, departure: string, duration?: number) {
  const nights = duration ?? draft.nights;
  return {
    ...draft,
    departureMonth: duration !== undefined && !departure ? draft.departureMonth : undefined,
    nights,
    checkIn: departure,
    checkOut: holidayPlanSchema.shape.departure.safeParse(departure).success
      ? addNights(departure, nights)
      : '',
  };
}

export function changeDepartureMonth(draft: HolidaySearchDraft, month: string): HolidaySearchDraft {
  return {
    ...draft,
    departureMonth: month || undefined,
    checkIn: '',
    checkOut: '',
    flexibility: 0,
  };
}
