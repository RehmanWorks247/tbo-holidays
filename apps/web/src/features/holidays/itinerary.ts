import { type HolidayPlan, holidayPlanSchema } from '@hotel/contracts';

export function addNights(date: string, nights: number) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate() + nights);
  return value.toISOString().slice(0, 10);
}
export function initialPlan(today: string): HolidayPlan {
  return {
    airport: 'ANY',
    departure: addNights(today, 60),
    flexibility: 0,
    stops: [
      { city: 'Makkah', nights: 4 },
      { city: 'Madinah', nights: 3 },
    ],
    rooms: [{ adults: 2, childrenAges: [] }],
    board: 'Any board',
    direct: false,
    transfers: false,
  };
}
export function parsePlan(value?: string | string[]): HolidayPlan | null {
  if (typeof value !== 'string' || value.length > 8192) return null;
  try {
    const result = holidayPlanSchema.safeParse(JSON.parse(value));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
export function planHref(plan: HolidayPlan, path = '/holidays') {
  return path + '?' + new URLSearchParams({ plan: JSON.stringify(plan) });
}
export function shareablePlanHref(href: string) {
  return href.length <= 8000;
}

export function editedItinerary(previous: HolidayPlan | null, next: HolidayPlan): HolidayPlan {
  if (!previous?.requestedFlights && !previous?.stops.some((stop) => stop.requestedRoom))
    return next;
  const sameParty = JSON.stringify(previous.rooms) === JSON.stringify(next.rooms);
  const sameDate = previous.departure === next.departure;
  const route = (plan: HolidayPlan) =>
    plan.stops.map(({ city, countryCode, destinationId, nights }) => [
      city,
      countryCode,
      destinationId,
      nights,
    ]);
  const sameRoute = JSON.stringify(route(previous)) === JSON.stringify(route(next));
  const sameFlights =
    sameParty &&
    sameDate &&
    sameRoute &&
    previous.airport === next.airport &&
    JSON.stringify(previous.additionalAirports) === JSON.stringify(next.additionalAirports) &&
    previous.direct === next.direct &&
    previous.outboundTime === next.outboundTime &&
    previous.returnTime === next.returnTime;
  const plan = { ...next };
  if (!sameFlights) {
    delete plan.requestedFlights;
    delete plan.requestedFlightExtras;
    delete plan.firstCheckIn;
  }
  if (
    JSON.stringify(previous.requestedFlights) !== JSON.stringify(plan.requestedFlights) ||
    previous.checkedBags !== next.checkedBags
  )
    delete plan.requestedFlightExtras;
  const oldStays = stayDates(previous);
  plan.stops = stayDates(plan).map((stay, index) => {
    const stop = { ...next.stops[index]! };
    const old = oldStays[index];
    if (
      !sameParty ||
      previous.board !== next.board ||
      old?.hotelId !== stay.hotelId ||
      old?.checkIn !== stay.checkIn ||
      old?.checkOut !== stay.checkOut
    )
      delete stop.requestedRoom;
    return stop;
  });
  return plan;
}
export function stayDates(plan: HolidayPlan) {
  let date = plan.firstCheckIn ?? plan.departure;
  return plan.stops.map((stop) => {
    const checkIn = date;
    date = addNights(date, stop.nights);
    return { ...stop, checkIn, checkOut: date };
  });
}
export function travelDate(date: string) {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(date + 'T12:00:00Z'));
}
