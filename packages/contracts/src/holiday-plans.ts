import { z } from 'zod';

import { flightSegmentSchema, flightServiceOptionSchema } from './flights';
import { holidayFlightParty } from './holiday-airports';
import { dateOnlySchema, mockHotelSearchRequestSchema, roomOccupancySchema } from './hotels';

// UK passenger departure points from the DfT aviation model (2026, p. 34) plus City of Derry.
// https://assets.publishing.service.gov.uk/media/6a33111ce590e5e061c9a1ee/dft-aviation-modelling-suite-2026.pdf
// https://www.cityofderryairport.com/wp-content/uploads/2025/04/CoDA-Tariff-Terms-of-Use-2025-2026-v1.pdf
export const ukPassengerAirports = {
  ABZ: 'Aberdeen',
  BHD: 'Belfast City',
  BFS: 'Belfast International',
  BHX: 'Birmingham',
  BOH: 'Bournemouth',
  BRS: 'Bristol',
  CWL: 'Cardiff',
  LDY: 'City of Derry',
  EMA: 'East Midlands',
  EDI: 'Edinburgh',
  EXT: 'Exeter',
  GLA: 'Glasgow',
  PIK: 'Glasgow Prestwick',
  HUY: 'Humberside',
  INV: 'Inverness',
  LBA: 'Leeds Bradford',
  LPL: 'Liverpool John Lennon',
  LCY: 'London City',
  LGW: 'London Gatwick',
  LHR: 'London Heathrow',
  LTN: 'London Luton',
  SEN: 'London Southend',
  STN: 'London Stansted',
  MAN: 'Manchester',
  NCL: 'Newcastle',
  NQY: 'Newquay',
  NWI: 'Norwich',
  SOU: 'Southampton',
  MME: 'Teesside',
} as const;

// ANY, LON and MID are established share-link values. The booking application
// receives other regional selections as the traveller's individual airport codes.
export const departureAirports = {
  ANY: 'Any UK airport',
  LON: 'Any London airport',
  MID: 'Any Midlands airport',
  ...ukPassengerAirports,
} as const;
export const maxDepartureAirports = Object.keys(ukPassengerAirports).length;
export const holidayBoards = [
  'Any board',
  'Room only',
  'Breakfast',
  'Half board',
  'Full board',
  'All inclusive',
] as const;
export const flightTimes = ['Morning', 'Afternoon', 'Evening', 'Overnight'] as const;
const requestedFlight = z.strictObject({
  origin: flightSegmentSchema.shape.origin,
  destination: flightSegmentSchema.shape.destination,
  departure: flightSegmentSchema.shape.departure,
  arrival: flightSegmentSchema.shape.arrival,
  services: z.array(z.string().trim().min(1).max(125)).min(1).max(12),
});
const stopSchema = z
  .object({
    city: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^(?=.*\p{L})[\p{L}\p{M}\p{N} .’'(),&/-]+$/u),
    nights: z.number().int().min(1).max(30),
    destinationId: z.string().trim().min(1).max(100).optional(),
    countryCode: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    region: z.string().trim().min(1).max(100).optional(),
    hotelId: mockHotelSearchRequestSchema.shape.hotelId,
    hotelName: z.string().trim().min(1).max(250).optional(),
    requestedRoom: z
      .strictObject({
        names: z.array(z.string().trim().min(1).max(500)).min(1).max(4),
        board: z.string().trim().min(1).max(250).optional(),
      })
      .optional(),
  })
  .strict()
  .refine((stop) => !stop.hotelId || Boolean(stop.hotelName), {
    path: ['hotelName'],
    message: 'A catalogue hotel selection needs its name.',
  })
  .refine((stop) => !stop.requestedRoom || Boolean(stop.hotelId), {
    path: ['requestedRoom'],
    message: 'Choose a hotel for this room preference.',
  });
const airportCode = z.enum(
  Object.keys(departureAirports) as [
    keyof typeof departureAirports,
    ...(keyof typeof departureAirports)[],
  ],
);

export const holidayPlanSchema = z
  .object({
    airport: airportCode,
    additionalAirports: z
      .array(airportCode.exclude(['ANY']))
      .min(1)
      .max(maxDepartureAirports - 1)
      .optional(),
    departure: dateOnlySchema.refine((value) => value < '9999-01-01'),
    firstCheckIn: dateOnlySchema.optional(),
    flexibility: z.union([z.literal(0), z.literal(3), z.literal(7)]),
    stops: z.array(stopSchema).min(1).max(2),
    rooms: z.array(roomOccupancySchema).min(1).max(4),
    board: z.enum(holidayBoards),
    direct: z.boolean(),
    transfers: z.boolean(),
    outboundTime: z.enum(flightTimes).optional(),
    returnTime: z.enum(flightTimes).optional(),
    requestedFlights: z.tuple([requestedFlight, requestedFlight]).optional(),
    requestedFlightExtras: z
      .array(
        z.strictObject({
          category: flightServiceOptionSchema.shape.category,
          description: flightServiceOptionSchema.shape.description,
          origin: flightServiceOptionSchema.shape.origin,
          destination: flightServiceOptionSchema.shape.destination,
          passengers: z
            .array(z.number().int().min(1).max(9))
            .min(1)
            .max(9)
            .refine((items) => new Set(items).size === items.length),
        }),
      )
      .min(1)
      .max(9 * 24 * 3)
      .optional(),
    checkedBags: z.number().int().min(0).max(24).optional(),
  })
  .strict()
  .refine(
    (p) => {
      if (!p.requestedFlightExtras) return true;
      const party = holidayFlightParty(p.rooms);
      const seated = party.adults + party.children;
      return Boolean(
        p.requestedFlights &&
        p.requestedFlightExtras.every((extra) => extra.passengers.every((n) => n <= seated)),
      );
    },
    {
      path: ['requestedFlightExtras'],
      message: 'Flight extras must match the selected itinerary and seated travellers.',
    },
  )
  .refine(
    (p) =>
      !p.additionalAirports ||
      (p.airport !== 'ANY' &&
        new Set([p.airport, ...p.additionalAirports]).size === p.additionalAirports.length + 1),
    {
      message: 'Choose distinct airports or any UK airport.',
      path: ['additionalAirports'],
    },
  )
  .refine(
    (p) =>
      !p.firstCheckIn ||
      (p.requestedFlights?.[0].arrival.slice(0, 10) === p.firstCheckIn &&
        p.requestedFlights[0].departure.slice(0, 10) === p.departure),
    {
      path: ['firstCheckIn'],
      message: 'The hotel arrival date must match the selected outbound flight.',
    },
  )
  .refine((p) => new Set(p.stops.map((s) => s.city.toLowerCase())).size === p.stops.length, {
    message: 'Choose a different city for your second stay.',
    path: ['stops'],
  });
export type HolidayPlan = z.infer<typeof holidayPlanSchema>;
export const enquirySchema = z.object({
  id: z.uuid(),
  plan: holidayPlanSchema,
  createdAt: z.iso.datetime(),
  reply: z.string().nullable(),
  answeredAt: z.iso.datetime().nullable(),
});
export type HolidayEnquiry = z.infer<typeof enquirySchema>;
export const savedHolidaySchema = enquirySchema.pick({ id: true, plan: true, createdAt: true });
export type SavedHoliday = z.infer<typeof savedHolidaySchema>;
export const savedHolidayListSchema = z.object({
  items: z.array(savedHolidaySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export const enquiryListSchema = z.object({
  items: z.array(enquirySchema),
  page: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});
export const enquiryPageSchema = z
  .object({ page: z.coerce.number().int().min(1).max(100000).default(1) })
  .strict();
export const enquiryReplySchema = z.object({ reply: z.string().trim().min(5).max(2000) }).strict();
export const enquiryPageSize = 12;
