import { type HolidayPlan, holidayPlanSchema } from '@hotel/contracts';
import { describe, expect, it } from 'vitest';

import { editedItinerary, initialPlan, parsePlan, planHref, stayDates } from './itinerary';

describe('holiday itineraries', () => {
  it('restores the exact shared itinerary and rolls the stays over a leap day', () => {
    const plan = { ...initialPlan('2028-01-01'), departure: '2028-02-28' };
    const url = new URL(planHref(plan), 'https://travel.example');
    expect(parsePlan(url.searchParams.get('plan')!)).toEqual(plan);
    expect(stayDates(plan).map((s) => [s.checkIn, s.checkOut])).toEqual([
      ['2028-02-28', '2028-03-03'],
      ['2028-03-03', '2028-03-06'],
    ]);
  });
  it('recognises missing or malformed plans before rendering them', () => {
    for (const value of [undefined, 'broken', 'null', '{}', ['one', 'two']])
      expect(parsePlan(value)).toBe(null);
  });
  it('retains preferences for unrelated edits and clears choices that conflict with new travel plans', () => {
    const plan: HolidayPlan = {
      ...initialPlan('2028-01-01'),
      airport: 'MAN',
      requestedFlightExtras: [
        {
          category: 'baggage',
          description: '5 kg baggage',
          passengers: [1],
          origin: 'MAN',
          destination: 'DXB',
        },
      ],
      stops: [
        {
          city: 'Dubai',
          nights: 7,
          hotelId: '123',
          hotelName: 'Marina',
          requestedRoom: { names: ['Balcony room'], board: 'Half board' },
        },
      ],
      requestedFlights: [
        {
          origin: 'MAN',
          destination: 'DXB',
          departure: '2028-03-01T07:00:00',
          arrival: '2028-03-01T18:00:00',
          services: ['Example Air EX14'],
        },
        {
          origin: 'DXB',
          destination: 'MAN',
          departure: '2028-03-08T08:00:00',
          arrival: '2028-03-08T16:00:00',
          services: ['Example Air EX15'],
        },
      ],
    };
    expect(editedItinerary(plan, { ...plan, transfers: true })).toEqual({
      ...plan,
      transfers: true,
    });
    const overnight: HolidayPlan = {
      ...plan,
      departure: '2028-02-29',
      firstCheckIn: plan.departure,
      requestedFlights: [
        { ...plan.requestedFlights![0], departure: '2028-02-29T23:00:00' },
        plan.requestedFlights![1],
      ],
    };
    expect(stayDates(overnight)[0]?.checkIn).toBe('2028-03-01');
    expect(
      editedItinerary(overnight, { ...overnight, departure: '2028-03-02' }).firstCheckIn,
    ).toBeUndefined();
    const airport = editedItinerary(plan, { ...plan, airport: 'LGW' });
    expect(airport.requestedFlights).toBeUndefined();
    expect(airport.requestedFlightExtras).toBeUndefined();
    expect(
      editedItinerary(plan, { ...plan, rooms: [{ adults: 1, childrenAges: [] }] })
        .requestedFlightExtras,
    ).toBeUndefined();
    expect(
      editedItinerary(plan, { ...plan, checkedBags: 2 }).requestedFlightExtras,
    ).toBeUndefined();
    expect(
      holidayPlanSchema.safeParse({
        ...plan,
        requestedFlightExtras: [
          { ...plan.requestedFlightExtras![0], optionId: 'private', price: 750 },
        ],
      }).success,
    ).toBe(false);
    expect(airport.stops[0]?.requestedRoom).toEqual(plan.stops[0]?.requestedRoom);
    const date = editedItinerary(plan, { ...plan, departure: '2028-03-02' });
    expect(date.requestedFlights).toBeUndefined();
    expect(date.stops[0]?.requestedRoom).toBeUndefined();
  });
});
