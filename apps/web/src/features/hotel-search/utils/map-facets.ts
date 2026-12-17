import type { MapAreaResults } from './hotel-map';

type MapFacetCounts = {
  starRatings?: Record<string, number>;
  reviewScores?: Record<number, number>;
  neighbourhoods?: Map<string, number>;
  mealTypes?: Map<string, number>;
};

/** An area with server clusters may include only a few representative hotels. */
export function mapFacetCounts({
  hotels,
  count,
  clustered,
  starCounts,
}: MapAreaResults): MapFacetCounts {
  if (clustered || hotels.length !== count) return { starRatings: starCounts };

  const starRatings: Record<string, number> = {};
  const reviewScores: Record<number, number> = { 6: 0, 7: 0, 8: 0, 9: 0 };
  const neighbourhoods = new Map<string, number>();
  // The cheapest offer's board alone cannot tell us which other boards are available.
  const mealTypes = hotels.every((hotel) => hotel.mealTypes !== undefined)
    ? new Map<string, number>()
    : undefined;
  for (const hotel of hotels) {
    const { stars, reviewScore, neighbourhood } = hotel;
    if (stars !== undefined) starRatings[stars] = (starRatings[stars] ?? 0) + 1;
    if (reviewScore !== undefined) {
      for (let score = 6; score <= 9 && score <= reviewScore; score++) {
        reviewScores[score] = reviewScores[score]! + 1;
      }
    }
    if (neighbourhood)
      neighbourhoods.set(neighbourhood, (neighbourhoods.get(neighbourhood) ?? 0) + 1);
    if (mealTypes) {
      for (const board of new Set(hotel.mealTypes)) {
        mealTypes.set(board, (mealTypes.get(board) ?? 0) + 1);
      }
    }
  }
  return { starRatings, reviewScores, neighbourhoods, mealTypes };
}
