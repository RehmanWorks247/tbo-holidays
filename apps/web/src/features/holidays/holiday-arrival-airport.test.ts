import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { parseFlightAirports } from '@/features/flights/flight-airports';

import { resolveHolidayArrival } from './holiday-arrival-airport';

const airports = parseFlightAirports(
  readFileSync(new URL('../../../../../packages/contracts/data/flight-airports.tsv', import.meta.url), 'utf8'),
);

describe('hotel arrival airport', () => {
  it('uses Kullu Manali for the Kullu hotel even though the airport municipality is Bhuntar', () => {
    expect(
      resolveHolidayArrival(
        {
          city: 'Kullu,   HIMACHAL PRADESH',
          countryCode: 'IN',
          latitude: 32.244407,
          longitude: 77.176633,
        },
        airports,
      ),
    ).toBe('KUU');
  });

  it('uses curated destinations in their own country before coordinate fallback', () => {
    expect(resolveHolidayArrival({ city: 'Makkah, Makkah Province', countryCode: 'SA' }, [])).toBe(
      'JED',
    );
    expect(resolveHolidayArrival({ city: 'Makkah', countryCode: 'US' }, [])).toBeUndefined();
  });

  it('matches unambiguous municipal names without coordinates and requires a country', () => {
    expect(
      resolveHolidayArrival({ city: 'Bhuntár, Himachal Pradesh', countryCode: 'IN' }, airports),
    ).toBe('KUU');
    expect(resolveHolidayArrival({ city: 'Bhuntar' }, airports)).toBeUndefined();
  });

  it('resolves multiple city matches by distance when coordinates are available', () => {
    const local = parseFlightAirports(
      'AAA\tTwin City\tEast Airport\tGB\t51.1\t0.02\t1\nBBB\tTwin City\tWest Airport\tGB\t51.1\t-0.5\t1',
    );
    expect(resolveHolidayArrival({ city: 'Twin City', countryCode: 'GB' }, local)).toBeUndefined();
    expect(
      resolveHolidayArrival(
        { city: 'Twin City', countryCode: 'GB', latitude: 51.12, longitude: -0.54 },
        local,
      ),
    ).toBe('BBB');
  });

  it('excludes distant, cross-border and ineligible airports', () => {
    const local = parseFlightAirports(
      'AAA\tTown\tBase\tGB\t51\t0\t0\nBBB\tBorder town\tAirport\tFR\t51\t0\t1\nCCC\tTown\tDistant Airport\tGB\t54\t0\t1',
    );
    expect(
      resolveHolidayArrival({ city: 'Town', countryCode: 'GB', latitude: 51, longitude: 0 }, local),
    ).toBeUndefined();
  });
});
