import { describe, expect, it } from 'vitest';

import { destinationFocus, groupMapPoints } from './map-groups';

describe('initial destination view', () => {
  const city = [
    { latitude: 25.1, longitude: 55.2, count: 2900 },
    { latitude: 25.2, longitude: 55.4, count: 2200 },
  ];
  const remote = { latitude: 21.4, longitude: 39.9 };
  it('focuses on the city when a single isolated pin would dominate the view', () => {
    const all = [...city, remote];
    expect(destinationFocus(all)).toEqual(city);
    expect(all).toHaveLength(3);
  });
  it('preserves small and multi-destination views', () => {
    const cities = [...city, { ...remote, count: 100 }];
    const pair = [remote, { latitude: 25.2, longitude: 55.4 }];
    expect(destinationFocus(cities)).toBe(cities);
    expect(destinationFocus(pair)).toBe(pair);
  });
});

describe('hotel map marker groups', () => {
  it('shows fewer prices at low zoom and caps dense views at 25 across the map', () => {
    const points = Array.from({ length: 75 * 70 }, (_, i) => ({
      priority: i,
      x: (i % 75) * 20,
      y: Math.floor(i / 75) * 15,
    }));
    const groups = (zoom: number) => groupMapPoints(points, 90, 36, { x: 1500, y: 1050, zoom });
    const overview = groups(4);
    expect(overview.length).toBeGreaterThanOrEqual(10);
    expect(overview.length).toBeLessThanOrEqual(20);
    expect(overview[0]![0]).toBe(points[0]);
    const detail = groups(14);
    expect(detail).toHaveLength(25);
    expect(detail[0]![0]).toBe(points[0]);
    expect(detail.some(([anchor]) => anchor!.x > 1200 && anchor!.y > 800)).toBe(true);
    expect(groups(8).length).toBeLessThanOrEqual(25);
    expect(groups(19)).toEqual(detail);
    const grouped = detail.flat();
    const members = new Set(grouped);
    expect(grouped).toHaveLength(points.length);
    expect(points.every((point) => members.has(point))).toBe(true);
    for (const group of detail) {
      expect(group.every((point, i) => i === 0 || point.priority > group[i - 1]!.priority)).toBe(
        true,
      );
    }
  });

  it('gradually separates hotels down to pill spacing when fewer than 25 pins fit', () => {
    const points = Array.from({ length: 48 }, (_, i) => ({ x: i * 25, y: 0 }));
    const groups = (zoom: number) => groupMapPoints(points, 90, 36, { x: 1500, y: 1050, zoom });
    expect(groups(4).length).toBeLessThan(groups(8).length);
    expect(groups(8).length).toBeLessThan(groups(11).length);
    expect(groups(11).length).toBeLessThan(groups(14).length);
    expect(groups(14)).toEqual(groupMapPoints(points, 90, 36));
  });

  it('fits the overview to the phone and keeps sparse searches at normal marker spacing', () => {
    const phone = { x: 390, y: 760, zoom: 4 };
    const points = Array.from({ length: 60 }, (_, i) => ({
      x: (i % 3) * 160,
      y: Math.floor(i / 3) * 38,
    }));
    const overview = groupMapPoints(points, 90, 36, phone);
    expect(overview.length).toBeLessThanOrEqual(12);
    expect(overview.slice(0, 3).map(([anchor]) => anchor)).toEqual(points.slice(0, 3));
    expect(groupMapPoints(points.slice(0, 9), 90, 36, phone)).toHaveLength(9);
    expect(groupMapPoints(points, 190, 36, phone)[0]).toContain(points[1]);
  });

  it('combines overlapping markers across cell boundaries but allows touching edges', () => {
    const anchor = { x: -1, y: -1 };
    const diagonal = { x: 2, y: 2 };
    const right = { x: 79, y: -1 };
    const below = { x: -1, y: 35 };
    expect(groupMapPoints([anchor, diagonal, right, below], 80, 36)).toEqual([
      [anchor, diagonal],
      [right],
      [below],
    ]);
  });

  it('keeps the selected hotel first and resolves equal distances in priority order', () => {
    const selected = { x: 120, y: 0 };
    const other = { x: 0, y: 0 };
    const nearer = { x: 50, y: 0 };
    const tied = { x: 60, y: 0 };
    expect(groupMapPoints([selected, other, nearer, tied], 80, 36)).toEqual([
      [selected, tied],
      [other, nearer],
    ]);
  });

  it('preserves every hotel exactly once even when thousands share coordinates', () => {
    const points = Array.from({ length: 10_000 }, (_, id) => ({ id, x: 23, y: 45 }));
    const groups = groupMapPoints(points, 80, 36);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.map(({ id }) => id)).toEqual(points.map(({ id }) => id));
    expect(groupMapPoints([], 80, 36)).toEqual([]);
  });
});
