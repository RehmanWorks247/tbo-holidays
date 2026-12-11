import { describe, expect, it } from 'vitest';

import {
  getPreviewFlight,
  matchingPreviewFlights,
  previewHotelDates,
  previewPackageAvailable,
  previewStayPrice,
} from './preview-flights';
import {
  DEFAULT_PREVIEW_STAY,
  previewHotels,
  previewHref,
  type PreviewStay,
  readPreviewStay,
} from './preview-hotels';

const dubai = previewHotels.find((hotel) => hotel.destination === 'dubai')!;
const room = dubai.rooms[0]!;
const stay: PreviewStay = {
  ...DEFAULT_PREVIEW_STAY,
  product: 'hotel-flights',
  destination: 'dubai',
  departureAirport: 'MAN',
  checkIn: '2027-02-16',
  nights: 3,
  rooms: [
    { adults: 2, childrenAges: [] },
    { adults: 1, childrenAges: [6] },
  ],
};

describe('non-bookable package fixtures', () => {
  it('applies the selected room rate to every room and night, and the return fare to every passenger', () => {
    expect(previewStayPrice(dubai, room, { ...stay, flightId: 'evening' })).toEqual({
      lodging: 64200,
      flights: 160000,
      total: 224200,
    });
    expect(previewStayPrice(dubai, room, { ...stay, product: 'hotel' })).toEqual({
      lodging: 64200,
      flights: 0,
      total: 64200,
    });
    expect(previewStayPrice(dubai, dubai.rooms[2]!, { ...stay, flightId: 'early' })).toEqual({
      lodging: 69257,
      flights: 156000,
      total: 225257,
    });
    expect(
      previewStayPrice(dubai, room, {
        ...stay,
        rooms: [{ adults: 1, childrenAges: [] }],
        nights: 7,
      }),
    ).toEqual({ lodging: 74900, flights: 37000, total: 111900 });
  });

  it.each([
    ['2027-02-16', '2027-02-17', '06:35', '2027-02-20', '17:50'],
    ['2027-07-16', '2027-07-17', '05:35', '2027-07-20', '18:50'],
    ['2027-03-26', '2027-03-27', '06:35', '2027-03-30', '18:50'],
  ])(
    'uses each airport’s local time on the date of travel for %s',
    (date, checkIn, arrival, checkOut, returnArrival) => {
      const itinerary = { ...stay, checkIn: date };
      const flight = getPreviewFlight(dubai, itinerary)!;
      expect(flight.outbound).toMatchObject({
        fromCode: 'MAN',
        toCode: 'DXB',
        departure: '19:35',
        arrival,
        arrivalDayOffset: 1,
        arrivalDate: checkIn,
        duration: '7h',
      });
      expect(flight.inbound).toMatchObject({
        departure: '14:50',
        departureDate: checkOut,
        arrival: returnArrival,
        arrivalDayOffset: 0,
      });
      expect(previewHotelDates(itinerary, flight)).toEqual({ checkIn, checkOut });
    },
  );

  it('applies both local departure windows to the same flight and preserves filters in shared links', () => {
    const chosen = {
      ...stay,
      flightId: 'evening',
      outboundTime: 'afternoon',
      returnTime: 'evening',
    } as const;
    expect(matchingPreviewFlights(chosen).map((option) => option.id)).toEqual(['evening']);
    const params = new URL(
      previewHref('/preview/checkout', chosen, { hotel: dubai.id, room: room.id }),
      'https://example.invalid',
    ).searchParams;
    expect(readPreviewStay(params)).toEqual(chosen);
    expect(getPreviewFlight(dubai, chosen)?.inbound).toMatchObject({
      departure: '20:50',
      arrival: '23:50',
    });
    expect(matchingPreviewFlights({ ...chosen, outboundTime: 'morning' })).toHaveLength(0);
    expect(getPreviewFlight(dubai, { ...chosen, outboundTime: 'morning' })).toBeUndefined();
    expect(previewPackageAvailable(dubai, { ...chosen, flightId: 'standard' })).toBe(false);
  });

  it('keeps explicit origins and excludes same-city flights, while hotel-only stays use their chosen check-in date', () => {
    const london = previewHotels.find((hotel) => hotel.destination === 'london')!;
    expect(getPreviewFlight(london, { ...stay, departureAirport: 'LGW' })).toBeUndefined();
    expect(getPreviewFlight(london, { ...stay, departureAirport: 'any' })?.outbound.fromCode).toBe(
      'MAN',
    );
    expect(
      getPreviewFlight(dubai, { ...stay, departureAirport: 'midlands' })?.outbound.fromCode,
    ).toBe('BHX');
    const hotelOnly = { ...stay, product: 'hotel' } as const;
    expect(getPreviewFlight(dubai, hotelOnly)).toBeUndefined();
    expect(previewHotelDates(hotelOnly)).toEqual({ checkIn: '2027-02-16', checkOut: '2027-02-19' });
  });
});

describe('Saudi sample routes', () => {
  it.each([
    ['makkah', 'JED', '04:50', '18:05', 24000, 72000],
    ['madinah', 'MED', '04:35', '17:50', 21000, 76000],
  ] as const)(
    'pairs the actual gateway with local hotel nights in %s',
    (city, airport, arrival, returnArrival, lodging, flights) => {
      const hotel = previewHotels.find((entry) => entry.destination === city)!;
      const choice: PreviewStay = {
        ...DEFAULT_PREVIEW_STAY,
        product: 'hotel-flights',
        destination: city,
        checkIn: '2030-01-08',
        nights: 3,
        rooms: [{ adults: 2, childrenAges: [] }],
      };
      const itinerary = getPreviewFlight(hotel, choice)!;
      expect(itinerary.outbound).toMatchObject({
        fromCode: 'LHR',
        toCode: airport,
        departureDate: '2030-01-08',
        arrivalDate: '2030-01-09',
        arrival,
        arrivalDayOffset: 1,
      });
      expect(itinerary.inbound).toMatchObject({
        fromCode: airport,
        toCode: 'LHR',
        departureDate: '2030-01-12',
        arrival: returnArrival,
      });
      expect(previewStayPrice(hotel, hotel.rooms[0]!, choice)).toEqual({
        lodging,
        flights,
        total: lodging + flights,
      });
    },
  );
});
