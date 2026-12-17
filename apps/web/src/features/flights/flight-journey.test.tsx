import { type FlightQuoteResponse, flightQuoteResponseSchema } from '@hotel/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { initialPlan } from '@/features/holidays/itinerary';

import {
  FlightServices,
  quotedSelections,
  requestsGroupBaggage,
  sameSelections,
  selectForPassengers,
} from './flight-services';
import { plannerFlightLinks } from './planner-flights';

describe('holiday planner to airline search', () => {
  it('uses outbound and homeward gateways and airline age groups for a two-city itinerary', () => {
    const plan = {
      ...initialPlan('2030-03-01'),
      airport: 'LHR' as const,
      rooms: [{ adults: 2, childrenAges: [1, 2, 12] }],
    };
    const [outbound, home] = plannerFlightLinks(plan).map(
      (link) => new URL(link.href, 'https://example.test').searchParams,
    );
    expect(Object.fromEntries(outbound!)).toMatchObject({
      origin: 'LHR',
      destination: 'JED',
      adults: '3',
      children: '1',
      infants: '1',
    });
    expect(Object.fromEntries(home!)).toMatchObject({
      origin: 'MED',
      destination: 'LHR',
      departureDate: '2030-05-07',
    });
    expect(outbound!.has('returnDate')).toBe(false);
  });
});

describe('optional airline services', () => {
  const services = [
    {
      id: 'a'.repeat(64),
      category: 'meal',
      description: 'Vegetarian meal',
      selectedPassengers: [1],
    },
    { category: 'seat', description: 'Call airline for seating' },
  ] satisfies FlightQuoteResponse['services'];
  it('preserves the passenger assignment on requote and ignores option display order', () => {
    const current = quotedSelections(services);
    expect(current).toEqual([{ optionId: services[0]!.id, passengerIndex: 1 }]);
    expect(sameSelections(current, [{ optionId: services[0]!.id!, passengerIndex: 0 }])).toBe(
      false,
    );
    const both = [...current, { optionId: services[0]!.id!, passengerIndex: 0 }];
    expect(sameSelections(both, [...both].reverse())).toBe(true);
  });
  const quote = flightQuoteResponseSchema.parse({
    quoteId: 'd0b9cbd8-876b-4736-8ed5-db5e71809c56',
    environment: 'staging',
    expiresAt: '2030-01-01T12:00:00Z',
    criteria: {
      origin: 'LHR',
      destination: 'JED',
      departureDate: '2030-03-01',
      adults: 1,
      children: 1,
      infants: 1,
      cabinClass: 'economy',
      currency: 'GBP',
    },
    segments: [
      [
        {
          origin: 'LHR',
          destination: 'JED',
          departure: '2030-03-01T09:00:00',
          arrival: '2030-03-01T17:00:00',
          airline: 'Example Air',
          flightNumber: 'EX10',
        },
      ],
    ],
    price: {
      currency: 'GBP',
      baseAmount: 100,
      taxAmount: 0,
      feeAmount: 0,
      markupAmount: 0,
      discountAmount: 0,
      totalAmount: 100,
    },
    isLcc: false,
    refundable: true,
    bookingAvailable: true,
    passportRequired: true,
    fareRules: [],
    services,
  });
  it('shows selectable unpriced meals for seated passengers and keeps other options informational', () => {
    const html = renderToStaticMarkup(
      <FlightServices
        quote={quote}
        locale="en-GB"
        selections={quotedSelections(services)}
        disabled={false}
        onChange={() => {}}
      />,
    );
    expect(html.match(/<select\b/g)).toHaveLength(2);
    expect(html).toContain('Call airline for seating');
    expect(html).not.toContain('Passenger 3');
  });

  it('enables group baggage only for an explicit holiday deal preference', () => {
    expect(requestsGroupBaggage('/holidays/123?dealDate=2030-03-01&dealBags=all')).toBe(true);
    for (const link of [
      '/flights?dealBags=all',
      '/holidays/123?dealBags=none',
      '/holidays/123?dealBags=all&dealBags=none',
      '/holidays/123?other=1#dealBags=all',
      '/holidays/review?dealBags=all',
      '//example.com/holidays/123?dealBags=all',
    ])
      expect(requestsGroupBaggage(link)).toBe(false);
  });

  const bags = [
    {
      id: 'b'.repeat(64),
      category: 'baggage',
      origin: 'LHR',
      destination: 'JED',
      description: '15 kg',
    },
    {
      id: 'c'.repeat(64),
      category: 'baggage',
      origin: 'LHR',
      destination: 'JED',
      description: '23 kg',
    },
  ] satisfies FlightQuoteResponse['services'];
  const inbound = { ...bags[0]!, id: 'd'.repeat(64), origin: 'JED', destination: 'LHR' };

  it('applies one allowance per seated passenger while preserving other services and individual overrides', () => {
    const original = [...quotedSelections(services), { passengerIndex: 0, optionId: inbound.id }];
    const applied = selectForPassengers(original, bags, [0, 1], bags[0]!.id);
    expect(applied).toEqual([
      ...original,
      { passengerIndex: 0, optionId: bags[0]!.id },
      { passengerIndex: 1, optionId: bags[0]!.id },
    ]);
    const mixed = selectForPassengers(applied, bags, [1], bags[1]!.id);
    expect(mixed).toEqual([
      ...original,
      { passengerIndex: 0, optionId: bags[0]!.id },
      { passengerIndex: 1, optionId: bags[1]!.id },
    ]);
    expect(selectForPassengers(mixed, bags, [0, 1], '')).toEqual(original);
    expect(selectForPassengers(mixed, bags, [0, 1], inbound.id)).toEqual(mixed);
  });

  it('offers the group shortcut per bag route only on request and never adds a service automatically', () => {
    const render = (groupBaggage: boolean, items: FlightQuoteResponse['services']) =>
      renderToStaticMarkup(
        <FlightServices
          quote={{ ...quote, services: items }}
          locale="en-GB"
          selections={quotedSelections(items)}
          disabled={false}
          groupBaggage={groupBaggage}
          onChange={() => {
            throw new Error('Choices require an explicit user action.');
          }}
        />,
      );
    const items = [...services, ...bags, inbound];
    expect(render(false, items).match(/<select\b/g)).toHaveLength(6);
    const html = render(true, items);
    expect(html.match(/<select\b/g)).toHaveLength(8);
    expect(html).toContain('LHR → JED for everyone');
    expect(html).toContain('JED → LHR for everyone');
    expect(html).not.toContain('Passenger 3');
    expect(html).not.toContain('selected="">15 kg');
    expect(render(true, [{ ...bags[0]!, selectedPassengers: [0] }])).toContain(
      'Varies by passenger',
    );
    expect(render(true, [{ category: 'baggage', description: 'Ask at check-in' }])).toContain(
      'no selectable checked bags',
    );
    expect(render(true, [])).toContain('no selectable checked bags');
  });
});
