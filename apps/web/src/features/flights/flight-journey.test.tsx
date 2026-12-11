import { type FlightQuoteResponse, flightQuoteResponseSchema } from '@hotel/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { initialPlan } from '@/features/holidays/itinerary';

import { FlightServices, quotedSelections, sameSelections } from './flight-services';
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
  it('shows selectable unpriced meals for seated passengers and keeps other options informational', () => {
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
});
