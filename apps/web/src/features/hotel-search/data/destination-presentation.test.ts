import { describe, expect, it, vi } from 'vitest';

import { destinationPresentation } from './destination-presentation';
import { previewDestinations } from './preview-hotels';

describe('destination photography and climate', () => {
  it('chooses the departure month and a named representative place', () => {
    expect(
      destinationPresentation({ name: 'Makkah', countryCode: 'sa', departureDate: '2027-01-01' })
        .climate,
    ).toEqual({ month: 'January', celsius: 28, location: 'Makkah' });
    expect(
      destinationPresentation({ name: 'Saudi Arabia', departureDate: '2027-07-31' }).climate,
    ).toEqual({ month: 'July', celsius: 42, location: 'Makkah' });
    expect(
      destinationPresentation({ name: 'Bali', departureDate: '2028-02-29' }).climate?.location,
    ).toBe('Denpasar');
  });
  it('uses geographic aliases and preserves the identity of similarly named cities', () => {
    expect(destinationPresentation({ name: 'Türkiye' }).image).toBe(
      destinationPresentation({ name: 'Turkey' }).image,
    );
    expect(destinationPresentation({ name: 'Paris', countryCode: 'US' })).toEqual({});
    expect(destinationPresentation({ name: 'Unknown city', countryCode: 'SA' })).toEqual({});
    expect(destinationPresentation({ name: 'London', departureDate: '2027-02-29' })).toEqual({
      image: '/images/destinations/london.jpg',
    });
  });
  it('resolves world city photographs by verified GeoNames ID or a country-specific alias', () => {
    for (const [name, countryCode, geonameId] of [
      ['Tokyo', 'JP', '1850147'],
      ['Singapore', 'SG', '1880252'],
      ['New York', 'US', '5128581'],
      ['Kuala Lumpur', 'MY', '1735161'],
    ] as const) {
      const image = '/images/destinations/world/' + geonameId + '.jpg';
      expect(destinationPresentation({ name, countryCode, geonameId }).image).toBe(image);
      expect(destinationPresentation({ name, countryCode }).image).toBe(image);
      expect(destinationPresentation({ name, countryCode: 'GB', geonameId }).image).toBeUndefined();
    }
    expect(destinationPresentation({ name: 'Paris', countryCode: 'FR', geonameId: 1 })).toEqual({});
  });
  it('accepts a regional directory series without assigning unrelated photos', () => {
    const highs = [2, 3, 5, 7, 9, 11, 12, 11, 9, 7, 5, 3];
    expect(
      destinationPresentation({
        name: 'London',
        countryCode: 'GB',
        region: 'Elsewhere',
        monthlyHighC: highs,
        departureDate: '2027-06-07',
      }),
    ).toEqual({ climate: { celsius: 11, month: 'June', location: 'London' } });
    expect(destinationPresentation({ name: 'New place', monthlyHighC: [2] })).toEqual({});
    expect(
      destinationPresentation({ name: 'New place', monthlyHighC: highs.map(() => -999) }),
    ).toEqual({});
  });
  it('uses the current UTC month for open departures', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2028-12-31T23:00:00Z'));
      expect(destinationPresentation({ name: 'London' }).climate?.month).toBe('December');
    } finally {
      vi.useRealTimers();
    }
  });
  it('covers each selectable sample destination with matching local photography', () => {
    for (const place of previewDestinations) {
      expect(destinationPresentation({ name: place.name }).image).toMatch(/^\/images\//);
      expect(destinationPresentation({ name: place.name }).climate).toBeDefined();
    }
  });
});
