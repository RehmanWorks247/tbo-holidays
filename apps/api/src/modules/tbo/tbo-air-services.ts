import {
  currencySchema,
  type FlightSearchRequest,
  type FlightSegment,
  type FlightServiceOption,
} from '@hotel/contracts';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import { assertMinorAmount, type CurrencyService } from '../pricing/currency.service';
import type { AirQuotedOffer, airServices, PrivateReference } from './dto/tbo-air.schemas';
import { airFingerprint, airInvalid } from './tbo-air.client';
import { plainText } from './tbo-text';

type Services = z.infer<typeof airServices>['Response'];
type Selection = NonNullable<PrivateReference['selections']>[number];
type Baggage = NonNullable<Services['Baggage']>[number][number];
type Meal = NonNullable<Services['MealDynamic']>[number][number];
type Preference = NonNullable<Services['Meal']>[number];

interface PassengerExtras {
  PaxBaggage: Baggage[];
  PaxMeal: Meal[];
  Meal?: Preference;
}

interface Candidate {
  option: FlightServiceOption;
  sectors: string[];
  baggage?: Baggage;
  meal?: Meal;
  preference?: Preference;
}

function optionId(scope: string, trace: string, identity: unknown[]) {
  return airFingerprint(JSON.stringify([scope, trace.toLowerCase(), ...identity]));
}

const observedService = z.object({
  Code: z.string(),
  Origin: z.string(),
  Destination: z.string(),
  FlightNumber: z.string(),
  AirlineCode: z.string().nullish(),
  WayType: z.number().int().nullish(),
  WayTypeField: z.number().int().nullish(),
});
const passengerServices = z.object({
  PaxBaggage: z.array(observedService).nullish(),
  PaxMeal: z.array(observedService).nullish(),
  Meal: z.object({ Code: z.string().nullish() }).nullish(),
});

/** Correlate the selections confirmed for this passenger on an independently identified booking. */
export function corroboratesServices(
  wire: unknown,
  segments: FlightSegment[][],
  ref: PrivateReference,
  passengerIndex: number,
) {
  const expected = ref.selections?.filter((s) => s.passengerIndex === passengerIndex) ?? [];
  if (!expected.length) return true;
  const parsed = passengerServices.safeParse(wire);
  if (!parsed.success) return false;
  const actual = new Set<string>();
  const { Meal, PaxBaggage, PaxMeal } = parsed.data;
  if (Meal?.Code) actual.add(optionId(ref.scope, ref.trace, ['preference', Meal.Code]));
  for (const [category, rows] of [
    ['baggage', PaxBaggage],
    ['meal', PaxMeal],
  ] as const) {
    for (const row of rows ?? []) {
      const way = row.WayTypeField ?? row.WayType;
      // Some supplier detail meal records omit the marketing carrier; require exactly one matching flight.
      const matches = segments
        .filter(
          (leg) =>
            way !== 2 ||
            (leg[0]?.origin === row.Origin && leg.at(-1)?.destination === row.Destination),
        )
        .flat()
        .filter(
          (s) =>
            s.flightNumber === row.FlightNumber &&
            (way === 2 || (s.origin === row.Origin && s.destination === row.Destination)),
        );
      const carrier = row.AirlineCode ?? (matches.length === 1 ? matches[0]?.airline : undefined);
      if (carrier)
        actual.add(
          optionId(ref.scope, ref.trace, [
            category,
            carrier,
            row.FlightNumber,
            way,
            row.Origin,
            row.Destination,
            row.Code,
          ]),
        );
    }
  }
  return expected.every((s) => actual.has(s.optionId));
}

export function mapAirServices(
  wire: Services,
  quote: AirQuotedOffer,
  criteria: FlightSearchRequest,
  selections: Selection[],
  scope: string,
  money: CurrencyService,
) {
  const options: FlightServiceOption[] = [];
  const choices = new Map<string, Candidate>();
  const invalidSelection = () =>
    new DomainError(
      'FLIGHT_SERVICE_UNAVAILABLE',
      'A selected service is unavailable for that passenger or flight. Review the flight services again.',
      409,
    );
  const add = (choice: Candidate, identity: unknown[]) => {
    const id = optionId(scope, wire.TraceId, identity);
    if (choices.has(id)) throw airInvalid();
    choice.option.id = id;
    choices.set(id, choice);
    options.push(choice.option);
  };
  const segments = quote.Segments;
  const segmentIds = (item: Baggage | Meal) => {
    for (const [legIndex, leg] of segments.entries()) {
      if (
        item.WayType === 2 &&
        leg[0]?.Origin.Airport.AirportCode === item.Origin &&
        leg.at(-1)?.Destination.Airport.AirportCode === item.Destination &&
        leg.some(
          (s) =>
            s.Airline.AirlineCode === item.AirlineCode &&
            s.Airline.FlightNumber === item.FlightNumber,
        )
      )
        return leg.map((_, i) => legIndex + '/' + i);
      const index = leg.findIndex(
        (s) =>
          s.Origin.Airport.AirportCode === item.Origin &&
          s.Destination.Airport.AirportCode === item.Destination &&
          s.Airline.AirlineCode === item.AirlineCode &&
          s.Airline.FlightNumber === item.FlightNumber,
      );
      if (item.WayType === 1 && index >= 0) return [legIndex + '/' + index];
    }
    return [];
  };

  const priced = (
    category: FlightServiceOption['category'],
    description: string,
    item: { Currency: string; Price: number | string; Origin: string; Destination: string },
  ): FlightServiceOption => {
    const currency = currencySchema.safeParse(item.Currency);
    if (!currency.success) throw airInvalid();
    return {
      category,
      description,
      currency: currency.data,
      amount: money.toMinorUnits(item.Price, currency.data),
      origin: item.Origin,
      destination: item.Destination,
    };
  };

  for (const item of [...(wire.Baggage ?? []).flat(), ...(wire.MealDynamic ?? []).flat()]) {
    const isBaggage = 'Weight' in item;
    if (!isBaggage && (item.Code === 'NoMeal' || !item.Quantity)) continue;
    const category = isBaggage ? 'baggage' : 'meal';
    const description = isBaggage
      ? item.Weight > 0
        ? item.Weight + ' kg baggage'
        : 'No additional baggage'
      : plainText(item.AirlineDescription ?? '') || item.Code;
    const option = priced(category, description, item);
    const sectors = segmentIds(item);
    const selectable =
      quote.IsLCC &&
      [1, 2].includes(Number(item.Description)) &&
      sectors.length &&
      item.Currency === criteria.currency;
    if (!selectable) {
      options.push(option);
      continue;
    }
    add({ option, sectors, ...(isBaggage ? { baggage: item } : { meal: item }) }, [
      category,
      item.AirlineCode,
      item.FlightNumber,
      item.WayType,
      item.Origin,
      item.Destination,
      item.Code,
    ]);
  }
  for (const seat of (wire.SeatDynamic ?? []).flatMap((g) =>
    g.SegmentSeat.flatMap((s) => s.RowSeats.flatMap((r) => r.Seats)),
  ))
    if (seat.AvailablityType === 1 && seat.SeatNo)
      options.push(priced('seat', 'Seat ' + seat.RowNo + seat.SeatNo, seat));
  for (const meal of wire.Meal ?? []) {
    const option: FlightServiceOption = {
      category: 'meal',
      description: plainText(meal.Description) || meal.Code,
    };
    if (quote.IsLCC) options.push(option);
    else add({ option, sectors: ['itinerary'], preference: meal }, ['preference', meal.Code]);
  }
  for (const seat of wire.SeatPreference ?? [])
    options.push({ category: 'seat', description: plainText(seat.Description) || seat.Code });

  const passengerCount = criteria.adults + criteria.children + criteria.infants;
  const extras = Array.from({ length: passengerCount }, (): PassengerExtras => ({
    PaxBaggage: [],
    PaxMeal: [],
  }));
  const taken = new Set<string>();
  let charge = 0;
  for (const selection of selections) {
    const choice = choices.get(selection.optionId);
    const passenger = extras[selection.passengerIndex];
    if (!choice || !passenger || selection.passengerIndex >= criteria.adults + criteria.children)
      throw invalidSelection();
    for (const sector of choice.sectors) {
      const key = selection.passengerIndex + ':' + choice.option.category + ':' + sector;
      if (taken.has(key)) throw invalidSelection();
      taken.add(key);
    }
    if (choice.baggage) passenger.PaxBaggage.push(choice.baggage);
    if (choice.meal) passenger.PaxMeal.push(choice.meal);
    if (choice.preference) passenger.Meal = choice.preference;
    (choice.option.selectedPassengers ??= []).push(selection.passengerIndex);
    charge += choice.option.amount ?? 0;
    assertMinorAmount(charge);
  }
  // International LCC itineraries need an explicit baggage choice for each seated traveller on each leg.
  const countries = new Set(
    segments
      .flat()
      .flatMap((s) => [s.Origin.Airport.CountryCode, s.Destination.Airport.CountryCode]),
  );
  const baggageNeeded = quote.IsBaggageRequired || (quote.IsLCC && countries.size > 1);
  const missingRequired = extras
    .slice(0, criteria.adults + criteria.children)
    .some((_, p) =>
      segments.some((leg, l) =>
        leg.some(
          (_, s) =>
            (baggageNeeded && !taken.has(p + ':baggage:' + l + '/' + s)) ||
            (quote.IsMealRequired && !taken.has(p + ':meal:' + l + '/' + s)),
        ),
      ),
    );
  return { options, extras, charge, missingRequired };
}
