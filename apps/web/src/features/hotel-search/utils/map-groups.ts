type Location = { latitude: number; longitude: number; count?: number };

/** Keep a remote catalogue outlier from turning a city search into a continent view.
 * This affects the initial camera only. Fit all always uses the complete set. */
export function destinationFocus<T extends Location>(places: T[]): T[] {
  let total = 0;
  let lat = 0;
  let lng = 0;
  for (const place of places) {
    const weight = place.count ?? 1;
    lat += weight * place.latitude;
    lng += weight * place.longitude;
    total += weight;
  }
  if (total < 100) return places;
  lat /= total;
  lng /= total;
  let outside = 0;
  let farthest = 0;
  const local = places.filter((place) => {
    const distance = Math.max(Math.abs(place.latitude - lat), Math.abs(place.longitude - lng));
    if (distance <= 1) return true;
    outside += place.count ?? 1;
    farthest = Math.max(farthest, distance);
    return false;
  });
  return outside <= total * 0.01 && farthest > 4 ? local : places;
}

type ScreenPoint = { x: number; y: number };
const maxPins = 25;

/** Spread the available pins across the map even when the cheapest hotels are all in one area. */
function limitPins<T extends ScreenPoint>(points: readonly T[], groups: T[][]) {
  const candidates = groups.map((group) => ({ group, distance: Infinity, region: 0 }));
  let next = candidates[0]!;
  // Start with the highest-priority point, then cover the farthest remaining area.
  // Only the collision-free anchors need to be checked, at most 25 times each.
  for (let region = 0; region < maxPins; region++) {
    const centre = next.group[0]!;
    let farthest = 0;
    for (const candidate of candidates) {
      const anchor = candidate.group[0]!;
      const distance = (anchor.x - centre.x) ** 2 + (anchor.y - centre.y) ** 2;
      if (distance < candidate.distance) {
        candidate.distance = distance;
        candidate.region = region;
      }
      if (candidate.distance > farthest) {
        farthest = candidate.distance;
        next = candidate;
      }
    }
  }

  // Keep each collision group together and restore priority order inside each area.
  const membership = new Map<T, number>();
  for (const { group, region } of candidates) {
    for (const point of group) membership.set(point, region);
  }
  const areas = new Map<number, T[]>();
  for (const point of points) {
    const region = membership.get(point)!;
    const area = areas.get(region);
    if (area) area.push(point);
    else areas.set(region, [point]);
  }
  return [...areas.values()];
}

/** The first point in each group anchors its marker. Pass the selected hotel first. */
export function groupMapPoints<T extends ScreenPoint>(
  points: readonly T[],
  width: number,
  height: number,
  view?: { zoom: number; x: number; y: number },
): T[][] {
  // At region scale, aim for five columns and four rows, fewer on small screens.
  // Ease back to the actual pill size at street scale or for sparse searches.
  if (view && view.zoom < 14 && points.length > 12) {
    const overview = Math.min(1, (14 - view.zoom) / 10);
    const density = Math.min(1, (points.length - 12) / 36);
    const spacing = overview ** 2 * density;
    width += (Math.max(width, 150, view.x / 5) - width) * spacing;
    height += (Math.max(height, 110, view.y / 4) - height) * spacing;
  }
  const groups: T[][] = [];
  // A marker-sized cell can hold only one anchor. Check at most nine anchors per point.
  const rows = new Map<number, Map<number, number>>();
  for (const point of points) {
    const column = Math.floor(point.x / width);
    const row = Math.floor(point.y / height);
    let nearest = -1;
    let distance = Infinity;
    for (let y = -1; y <= 1; y++) {
      const cells = rows.get(row + y);
      if (!cells) continue;
      for (let x = -1; x <= 1; x++) {
        const index = cells.get(column + x);
        if (index === undefined) continue;
        const anchor = groups[index]![0]!;
        const dx = point.x - anchor.x;
        const dy = point.y - anchor.y;
        if (Math.abs(dx) >= width || Math.abs(dy) >= height) continue;
        const squared = dx * dx + dy * dy;
        if (squared < distance || (squared === distance && index < nearest)) {
          distance = squared;
          nearest = index;
        }
      }
    }
    if (nearest >= 0) {
      groups[nearest]!.push(point);
    } else {
      const cells = rows.get(row) ?? new Map<number, number>();
      cells.set(column, groups.length);
      rows.set(row, cells);
      groups.push([point]);
    }
  }
  return view && groups.length > maxPins ? limitPins(points, groups) : groups;
}
