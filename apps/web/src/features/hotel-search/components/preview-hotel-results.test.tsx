import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MapArea, MapPlace } from '../utils/hotel-map';
import { PreviewHotelResults } from './preview-hotel-results';

type PreviewMap = {
  places: MapPlace[];
  renderAreaFilters: (area?: MapArea) => ReactNode;
};

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  map: null as PreviewMap | null,
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => state.params }));
vi.mock('./preview-search-form', () => ({ PreviewSearchForm: () => null }));
vi.mock('./hotel-results-map', () => ({
  HotelResultsMap: (props: PreviewMap) => {
    state.map = props;
    return null;
  },
}));

beforeEach(() => {
  state.map = null;
});

function renderResults(query = '') {
  state.params = new URLSearchParams(query);
  const list = renderToStaticMarkup(<PreviewHotelResults />);
  const map = state.map!;
  return {
    list,
    places: map.places,
    sidebar: (area?: MapArea) => renderToStaticMarkup(map.renderAreaFilters(area)),
  };
}

const amsterdam = { south: 52, north: 53, west: 4, east: 5 };
const dubai = { south: 25, north: 26, west: 55, east: 56 };

function labels(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
}

describe('sample map filters', () => {
  it('counts and prices the visible area without trimming the list or the map inventory', () => {
    const { list, places, sidebar } = renderResults();
    const europe = sidebar(amsterdam);
    expect(labels(europe)).toContain('Breakfast included 2');
    expect(labels(europe)).toContain('4-star hotel 2');
    expect(labels(europe)).toContain('Outdoor pool 0');
    expect(labels(europe)).toContain('9+ out of 10 0');
    expect(europe).toContain('max="35000"');
    const gulf = sidebar(dubai);
    expect(labels(gulf)).toContain('Breakfast included 1');
    expect(labels(gulf)).toContain('5-star hotel 1');
    expect(labels(gulf)).toContain('Outdoor pool 1');
    expect(labels(gulf)).toContain('9+ out of 10 1');
    expect(gulf).toContain('max="85000"');
    expect(list).toContain('max="250000"');
    expect(list.match(/<article/g)).toHaveLength(places.length);
    expect(places).toHaveLength(10);
  });

  it('counts before applying selected filters and keeps selections removable outside the area', () => {
    const { places, sidebar } = renderResults('stars=5&facilities=Outdoor+pool');
    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({ priceAmount: 74900, price: '£749' });
    expect(labels(sidebar(amsterdam))).toContain('4-star hotel 2');
    const empty = sidebar({ south: 0, north: 1, west: 0, east: 1 });
    expect(labels(empty)).toContain('Breakfast included 0');
    expect(empty).toContain('Reset filters');
    expect(empty).toContain('aria-pressed="true">5-star hotel');
    expect(empty).not.toContain('type="range"');
  });

  it('retains the group price for comparing pins when the display switches to per person', () => {
    const { places, sidebar } = renderResults(
      'destination=dubai&priceView=perPerson&rooms=' +
        encodeURIComponent(JSON.stringify([{ adults: 2, childrenAges: [] }])),
    );
    expect(places[0]).toMatchObject({ priceAmount: 74900, price: '£374.50 pp' });
    expect(sidebar(dubai)).toContain('max="45000"');
  });
});
