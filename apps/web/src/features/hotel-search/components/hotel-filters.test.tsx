import type { HotelResultsFilters, HotelSearchMetadata } from '@hotel/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { SitePreferencesProvider } from '@/providers/site-preferences-provider';

import { HotelFilters } from './hotel-filters';

const facets: HotelSearchMetadata['facets'] = {
  minPrice: 10000,
  maxPrice: 50000,
  starRatings: [{ value: 4, count: 3 }],
  reviewScores: [
    { value: 7, count: 0 },
    { value: 8, count: 0 },
    { value: 9, count: 0 },
  ],
  facilities: [{ value: 'Private beach area', count: 2 }],
  mealTypes: [{ value: 'All_Inclusive_All_Meal', count: 1 }],
  propertyTypes: [],
  neighbourhoods: [],
  refundableCount: 2,
};

function render(
  value: HotelResultsFilters = {},
  source: 'live' | 'mock' = 'live',
  availableFacets = facets,
  variant: 'list' | 'map' | 'catalog-map' = 'list',
) {
  return renderToStaticMarkup(
    <SitePreferencesProvider initialLocale="en-GB">
      <HotelFilters
        value={value}
        onChange={vi.fn()}
        facets={availableFacets}
        source={source}
        variant={variant}
      />
    </SitePreferencesProvider>,
  );
}

describe('filters for supplier inventory', () => {
  it('limits catalogue maps to star and name filters without inventing counts or prices', () => {
    const html = render(
      { name: 'Palm', starRatings: [5], priceBasis: 'per-traveller', refundable: true },
      'live',
      facets,
      'catalog-map',
    );
    expect(html).toContain('aria-pressed="true">5-star hotel');
    expect(html).toContain('aria-pressed="false">4-star hotel');
    expect(html.match(/type="checkbox"/g)).toHaveLength(5);
    expect(html).toContain('value="Palm"');
    expect(html).toContain('Reset all');
    expect(html).not.toMatch(/<span[^>]*>\d+<\/span>/);
    expect(html).not.toContain('Counts show');
    expect(html).not.toContain('Cancellation options');
    expect(html).not.toContain('Board basis');
    expect(html).not.toContain('Price per person');
    expect(html).not.toContain('Your budget');
  });

  it.each(['live', 'mock'] as const)(
    'uses %s backend facets for the map price switch and offers',
    (source) => {
      const priced = { ...facets, maxAveragePerTraveller: 25000, specialOfferCount: 1 };
      const html = render(
        { priceBasis: 'per-traveller', mealTypes: ['All_Inclusive_All_Meal'] },
        source,
        priced,
        'map',
      );
      expect(html).toContain('role="switch"');
      expect(html).toContain('aria-checked="false"');
      expect(html).toContain('Price per person');
      expect(html).toContain('Total price');
      expect(html).toContain('aria-pressed="true">All Inclusive All Meal');
      expect(html).toContain('Special offers');
      expect(html.indexOf('Special offers')).toBeLessThan(html.indexOf('Board basis'));
      expect(html.indexOf('Board basis')).toBeLessThan(html.indexOf('Star rating'));
      expect(html).toContain('Average stay price');
      expect(render({}, source, priced, 'map')).toContain('aria-checked="true"');
      expect(render({}, source, facets, 'map')).not.toContain('role="switch"');
    },
  );

  it('shows the supplier board wording with readable spaces in popular shortcuts', () => {
    const html = render();
    expect(html).toContain('All Inclusive All Meal');
    expect(html).not.toContain('All_Inclusive_All_Meal');
    expect(html).toContain('Private beach area');
    expect(html).toContain('4-star hotel');
    expect(html).not.toContain('5-star hotel');
    expect(html).not.toContain('>All inclusive<');
    expect(html).not.toContain('>Beach<');
    expect(html).not.toContain('8+ guest rating');
  });

  it('omits unavailable review, property, neighbourhood and distance filters', () => {
    const html = render();
    expect(html).not.toContain('Guest rating');
    expect(html).not.toContain('Property type');
    expect(html).not.toContain('Neighbourhood');
    expect(html).not.toContain('Distance to the beach');
    expect(html).toContain('Cancellation options');
    expect(html).toContain('Board basis');
  });

  it('keeps selected absent facets visible so a saved URL can be cleared', () => {
    const html = render({
      propertyTypes: ['Villa'],
      neighbourhoods: ['Old Town'],
      minReviewScore: 8,
      maxBeachDistance: 500,
    });
    expect(html).toContain('Villa');
    expect(html).toContain('Old Town');
    expect(html).toContain('Any guest rating');
    expect(html).toContain('Any distance');
    expect(html).toContain('Beach distance is not supplied');
    expect(html).not.toContain('Within 500 m');
  });

  it('preserves mock beach distance choices and verified review facets', () => {
    const html = render({}, 'mock', {
      ...facets,
      reviewScores: [{ value: 8, count: 3 }],
      propertyTypes: [{ value: 'Resort', count: 2 }],
      neighbourhoods: [{ value: 'Marina', count: 1 }],
    });
    expect(html).toContain('Within 500 m');
    expect(html).toContain('8+ guest rating');
    expect(html).toContain('Excellent');
    expect(html).toContain('Resort');
    expect(html).toContain('Marina');
    expect(html).not.toContain('Exceptional');
  });

  it('offers room-level attributes only when selected or supplied by the backend', () => {
    expect(render()).not.toContain('Rate extras');
    const rich = render({}, 'live', {
      ...facets,
      roomAmenities: [{ value: 'Balcony', count: 2 }],
      specialOfferCount: 1,
      transfersCount: 2,
      beachDistances: [{ value: 100, count: 1 }],
    });
    for (const label of [
      'Transfers included',
      'Special offers',
      'Room amenities',
      'Balcony',
      'Distance to the beach',
    ])
      expect(rich).toContain(label);
    expect(
      render({ transfersIncluded: true, specialOffers: true, roomAmenities: ['Kitchenette'] }),
    ).toContain('Kitchenette');
  });

  it('does not show empty meal and facility sections', () => {
    const html = render({}, 'live', { ...facets, mealTypes: [], facilities: [] });
    expect(html).not.toContain('Board basis');
    expect(html).not.toContain('Hotel facilities');
  });
});
