import { enquiryPlacesResponseSchema } from '@hotel/contracts';
import { describe, expect, it } from 'vitest';

import { findEnquiryPlaces } from './enquiry-places.service';

describe('real city and enquiry property directory', () => {
  it('finds populated places across continents and ranks exact names ahead of prefixes', () => {
    for (const [name, country] of [
      ['Nairobi', 'KE'],
      ['Kyoto', 'JP'],
      ['Ushuaia', 'AR'],
      ['Wellington', 'NZ'],
    ]) {
      const result = enquiryPlacesResponseSchema.parse(findEnquiryPlaces(name!));
      expect(result.cities.some((city) => city.countryCode === country && city.name === name)).toBe(
        true,
      );
    }
    expect(findEnquiryPlaces('NYC').cities[0]?.id).toBe('5128581');
    expect(findEnquiryPlaces('nOt A pLaCe 549').cities).toEqual([]);
    expect(findEnquiryPlaces('London').cities.map((city) => city.countryCode)).toContain('CA');
  });

  it('has a bounded featured list and uses daily-average highs throughout the seasons', () => {
    const result = findEnquiryPlaces('');
    expect(result.cities.map((city) => city.name)).toContain('Makkah');
    expect(result.hotels).toHaveLength(3);
    const makkah = findEnquiryPlaces('Mecca').cities.find((city) => city.countryCode === 'SA');
    expect(makkah?.monthlyHighC).toEqual([28, 30, 33, 37, 41, 43, 42, 42, 42, 38, 33, 30]);
  });

  it('retains the city and country for property-name and city searches without introducing inventory', () => {
    const property = findEnquiryPlaces('Burj Al Arab').hotels[0];
    expect(property).toMatchObject({
      name: 'Jumeirah Burj Al Arab',
      city: 'Dubai',
      countryCode: 'AE',
      place: { countryCode: 'AE' },
    });
    expect(findEnquiryPlaces('Dubai').hotels).toContainEqual(property);
  });
});
