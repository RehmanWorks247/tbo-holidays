import type { FlightSegment } from '@hotel/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { FlightItinerary } from './flight-itinerary';

const outbound: FlightSegment = {
  origin: 'LHR',
  destination: 'DXB',
  departure: '2030-02-03T21:45:00+00:00',
  arrival: '2030-02-04T08:30:00+04:00',
  airline: 'EK',
  flightNumber: '4',
};

describe('holiday flight itinerary', () => {
  it.each(['holiday', 'holiday-summary'] as const)(
    'names the arrival airport on both legs in the %s layout',
    (layout) => {
      const airportNames = new Map([
        ['KUU', 'Kullu Manali Airport'],
        ['LHR', 'Heathrow Airport'],
      ]);
      const legs = [
        [{ ...outbound, destination: 'KUU' }],
        [{ ...outbound, origin: 'KUU', destination: 'LHR' }],
      ];
      const html = renderToStaticMarkup(
        <FlightItinerary legs={legs} locale="en-GB" layout={layout} airportNames={airportNames} />,
      );
      expect(html.match(/Kullu Manali Airport \(KUU\)/g)).toHaveLength(2);
      expect(html.match(/London Heathrow \(LHR\)/g)).toHaveLength(2);
    },
  );

  it('uses the actual elapsed time across offsets and displays the local arrival date', () => {
    const html = renderToStaticMarkup(
      <FlightItinerary legs={[[outbound]]} locale="en-GB" layout="holiday-summary" />,
    );
    expect(html).toContain('6h 45m');
    expect(html).toContain('4 Feb 2030');
    expect(html).toContain('London Heathrow (LHR)');
    expect(html).toContain('08:30');
  });

  it('shows a direct flight on its local weekday with the day change and fare details', () => {
    const flight = { ...outbound, checkedBaggage: '23 kg', cabinClass: 'economy' as const };
    const html = renderToStaticMarkup(
      <FlightItinerary legs={[[flight]]} locale="en-GB" layout="holiday" />,
    );
    expect(html).toMatch(/Sun,? 3 Feb 2030/);
    expect(html).toContain('Outbound');
    expect(html).toContain('EK4');
    expect(html).toContain('Direct');
    expect(html).toContain('6h 45m');
    expect(html).toContain('+1</sup>');
    expect(html).toContain('Checked baggage · 23 kg');
    expect(html).toContain('Economy');
  });

  it('keeps each connection and omits elapsed times for local-only schedules', () => {
    const first = {
      ...outbound,
      departure: '2030-02-03T21:45:00',
      arrival: '2030-02-04T08:30:00',
    };
    const second = {
      ...first,
      origin: 'DXB',
      destination: 'MED',
      departure: '2030-02-04T10:00:00',
      arrival: '2030-02-04T12:15:00',
      flightNumber: '12',
      cabinBaggage: '7 KG',
    };
    const html = renderToStaticMarkup(
      <FlightItinerary legs={[[first, second]]} locale="en-GB" layout="holiday" />,
    );
    expect(html).toContain('1 connection');
    expect(html).toContain('Flight 2 of 2');
    expect(html).toContain('Cabin baggage · 7 KG');
    expect(html).not.toMatch(/\d+h \d+m/);
  });
});
