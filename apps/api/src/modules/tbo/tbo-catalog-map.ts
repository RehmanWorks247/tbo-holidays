import {
  type HotelCatalogMapQuery,
  type HotelMapCluster,
  type HotelMapResponse,
  hotelMapResponseSchema,
  hotelSuggestionImageSchema,
  hotelSummarySchema,
} from '@hotel/contracts';
import { Prisma } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import type { DatabaseService } from '../../database/database.service';
import { catalogSearchPattern } from './dto/tbo-catalog.schemas';

const markerLimit = 2_000;
const streetMarkerLimit = 10_000;
const broadAreaDegreesSquared = 1_500;
const latitude = Prisma.sql`(h.content->>'latitude')::double precision`;
const longitude = Prisma.sql`(h.content->>'longitude')::double precision`;
const starRating = Prisma.sql`(h.content->>'starRating')::double precision`;

// Match the catalogue's canonical city and active secondary memberships. Separate
// indexable branches keep a city lookup from scanning the worldwide hotel table.
function destinationFilter(scope: string, query: string, aliases?: string[]) {
  if (!query) return Prisma.empty;
  const numeric = /^\d{1,16}$/.test(query);
  const pattern = '%' + catalogSearchPattern(query) + '%';
  const city = numeric
    ? Prisma.sql`id = ${query}`
    : Prisma.sql`active AND (
    "searchText" LIKE ${pattern}
    ${aliases ? Prisma.sql`OR ("countryCode" = 'SA' AND "searchText" IN (${Prisma.join(aliases)}))` : Prisma.empty}
  )`;
  const property = numeric ? Prisma.sql`id = ${query}` : Prisma.sql`"searchText" LIKE ${pattern}`;
  return Prisma.sql`AND h.id IN (
    WITH cities AS (SELECT id FROM "TboDestination" WHERE scope = ${scope} AND ${city})
    SELECT id FROM "TboHotel" WHERE scope = ${scope} AND ${property}
    UNION ALL
    SELECT id FROM "TboHotel" WHERE scope = ${scope} AND "destinationId" IN (SELECT id FROM cities)
    UNION ALL
    SELECT "hotelId" FROM "TboHotelDestination"
    WHERE scope = ${scope} AND active AND "destinationId" IN (SELECT id FROM cities)
  )`;
}

type Cell = {
  id: string;
  count: number;
  ratings: number[];
  south: number | null;
  north: number | null;
  west: number | null;
  east: number | null;
};

/** Read normalized public content only. A viewport never triggers supplier traffic. */
export async function readCatalogMap(
  database: DatabaseService,
  scope: string,
  input: HotelCatalogMapQuery,
  country?: string,
  aliases?: string[],
): Promise<HotelMapResponse> {
  const { south = -90, north = 90, west = -180, east = 180 } = input;
  const width = east - west;
  const height = north - south;
  const box = Prisma.sql`box(point(${west}, ${south}), point(${east}, ${north}))`;
  // The composite foreign key guarantees a canonical destination. Check just
  // inactive cities for worldwide views, avoiding a large join for every hotel.
  const destination = country
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM "TboDestination" d WHERE d.scope = h.scope AND d.id = h."destinationId"
          AND d.active AND d."countryCode" = ${country}
      )`
    : Prisma.sql`AND NOT EXISTS (
        SELECT 1 FROM "TboDestination" d WHERE d.scope = h.scope AND d.id = h."destinationId"
          AND NOT d.active
      ) ${destinationFilter(scope, input.query, aliases)}`;
  const criteria = Prisma.sql`
    WHERE h.scope = ${scope} AND h.active
    ${destination}
    ${input.hotelId ? Prisma.sql`AND h.id = ${input.hotelId}` : Prisma.empty}
    ${input.name ? Prisma.sql`AND h."searchText" LIKE ${'%' + catalogSearchPattern(input.name) + '%'}` : Prisma.empty}
    ${input.stars ? Prisma.sql`AND ${starRating} IN (${Prisma.join(input.stars.split(',').map(Number))})` : Prisma.empty}
  `;
  const matches = Prisma.sql`
    FROM "TboHotel" h ${criteria}
    ${input.south === undefined ? Prisma.empty : Prisma.sql`AND point(${longitude}, ${latitude}) <@ ${box}`}
  `;

  // Allow more coincident markers at street level, while keeping the subsequent
  // detail lookup safely under PostgreSQL's bind limit on pathological datasets.
  const limit = width <= 0.01 && height <= 0.01 ? streetMarkerLimit : markerLimit;
  const probe = await database.$queryRaw<{ id: string }[]>`
    SELECT h.id ${matches} LIMIT ${limit + 1}
  `;
  const clusters: HotelMapCluster[] = [];
  const starCounts: Record<string, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let ids: string[];
  let total: number;
  let grouped = 0;
  if (probe.length <= limit) {
    ids = probe.map(({ id }) => id);
    total = ids.length;
  } else {
    // PostgreSQL estimates the same tiny fraction for a continent as for a
    // street. After the indexed probe, let broad queries project the three
    // JSON fields once per row and aggregate in parallel. Keep the point
    // index for closer views and the normal indexes for targeted searches.
    const broad =
      !input.query && !input.name && !input.hotelId && width * height >= broadAreaDegreesSquared;
    const points = broad
      ? Prisma.sql`
          SELECT h.id, p.latitude AS lat, p.longitude AS lng, p."starRating" AS stars
          FROM "TboHotel" h
          CROSS JOIN LATERAL jsonb_to_record(h.content) AS p(latitude float8, longitude float8, "starRating" float8)
          ${criteria}
          ${input.south === undefined ? Prisma.empty : Prisma.sql`AND point(p.longitude, p.latitude) <@ ${box}`}`
      : Prisma.sql`
          SELECT h.id, ${latitude} AS lat, ${longitude} AS lng, ${starRating} AS stars
          ${matches} OFFSET 0`;
    // A city may occupy a single world cell. Size the initial grid to its actual
    // spread, and skip the window pass for global searches and subsequent pans.
    const grid =
      input.south === undefined && (input.query || input.name)
        ? Prisma.sql`
            SELECT *, min(lat) OVER () AS y0, max(lat) OVER () AS y1,
              min(lng) OVER () AS x0, max(lng) OVER () AS x1
            FROM (${points}) coordinates`
        : Prisma.sql`
            SELECT *, ${south}::float8 AS y0, ${north}::float8 AS y1,
              ${west}::float8 AS x0, ${east}::float8 AS x1
            FROM (${points}) coordinates`;
    const cells = await database.$queryRaw<Cell[]>`
      SELECT min(id) AS id, count(*)::int AS count,
        ARRAY[
          count(*) FILTER (WHERE stars = 1), count(*) FILTER (WHERE stars = 2),
          count(*) FILTER (WHERE stars = 3), count(*) FILTER (WHERE stars = 4),
          count(*) FILTER (WHERE stars = 5)
        ]::int[] AS ratings,
        min(lat) AS south, max(lat) AS north, min(lng) AS west, max(lng) AS east
      FROM (${grid}) cells
      GROUP BY floor((lat - y0) * 18 / greatest(y1 - y0, 1e-8)),
               floor((lng - x0) * 32 / greatest(x1 - x0, 1e-8))
    `;
    ids = [];
    total = 0;
    for (const { id, count, ratings, south, north, west, east } of cells) {
      total += count;
      if (south === null || north === null || west === null || east === null) continue;
      if (count === 1) ids.push(id);
      else {
        grouped += count;
        for (const [index, value] of ratings.entries())
          starCounts[index + 1] = starCounts[index + 1]! + value;
        clusters.push({
          representativeId: id,
          count,
          south,
          north,
          west,
          east,
          latitude: (south + north) / 2,
          longitude: (west + east) / 2,
        });
      }
    }
  }

  const rows = ids.length
    ? await database.tboHotel.findMany({
        where: { scope, id: { in: ids }, active: true, destination: { active: true } },
        select: { content: true },
        orderBy: { id: 'asc' },
      })
    : [];
  const hotels = rows.flatMap(({ content }) => {
    const parsed = hotelSummarySchema.safeParse(content);
    if (!parsed.success)
      throw new DomainError(
        'INVALID_SUPPLIER_RESPONSE',
        'The supplier returned invalid hotel data.',
        502,
      );
    const hotel = parsed.data;
    if (hotel.latitude === undefined || hotel.longitude === undefined) return [];
    if (hotel.starRating && Number.isInteger(hotel.starRating))
      starCounts[hotel.starRating] = starCounts[hotel.starRating]! + 1;
    const image = hotel.images.find((value) => hotelSuggestionImageSchema.safeParse(value).success);
    return [{ ...hotel, image }];
  });
  return hotelMapResponseSchema.parse({
    source: 'live',
    total,
    located: grouped + hotels.length,
    starCounts,
    hotels,
    clusters,
  });
}
