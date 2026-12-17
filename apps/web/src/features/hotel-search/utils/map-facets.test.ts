import { describe, expect, it } from 'vitest';

import type { MapPlace } from './hotel-map';
import { mapFacetCounts } from './map-facets';

const hotel: MapPlace = {
  id: '1',
  name: 'Harbour Hotel',
  href: '/hotels/1',
  latitude: 25.18,
  longitude: 55.26,
  stars: 4,
  reviewScore: 8.9,
  neighbourhood: 'Harbour',
  mealTypes: ['Breakfast', 'Breakfast', 'Room_Only'],
};

describe('hotel filters in the current map area', () => {
  it('counts each visible hotel once per matching board, rating and neighbourhood', () => {
    const counts = mapFacetCounts({
      hotels: [
        hotel,
        { ...hotel, id: '2', stars: 5, reviewScore: 9, mealTypes: ['Breakfast'] },
        { ...hotel, id: '3', reviewScore: undefined, neighbourhood: undefined, mealTypes: [] },
      ],
      count: 3,
      clustered: false,
    });
    expect(counts.starRatings).toEqual({ 4: 2, 5: 1 });
    expect(counts.reviewScores).toEqual({ 6: 2, 7: 2, 8: 2, 9: 1 });
    expect(counts.neighbourhoods?.get('Harbour')).toBe(2);
    expect(counts.mealTypes?.get('Breakfast')).toBe(2);
    expect(counts.mealTypes?.get('Room_Only')).toBe(1);
  });

  it('omits board counts if one hotel only provides the lowest offer', () => {
    const counts = mapFacetCounts({
      hotels: [hotel, { ...hotel, id: '2', board: 'Breakfast', mealTypes: undefined }],
      count: 2,
      clustered: false,
    });
    expect(counts.mealTypes).toBeUndefined();
    expect(counts.starRatings).toEqual({ 4: 2 });
  });

  it('uses only supplied area aggregates for clusters, even when there are visible pins', () => {
    const area = { hotels: [hotel], count: 1700, clustered: true };
    expect(mapFacetCounts(area).starRatings).toBeUndefined();
    expect(mapFacetCounts({ ...area, starCounts: { 4: 600, 5: 900 } })).toEqual({
      starRatings: { 4: 600, 5: 900 },
    });
  });
});
