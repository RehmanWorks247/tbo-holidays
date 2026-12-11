import type { Hotel } from '@hotel/contracts';
import { Prisma } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import { catalogSearchText } from './dto/tbo-catalog.schemas';

const batchSize = 200;
const sameCity = Prisma.sql`"TboHotel"."destinationId" = EXCLUDED."destinationId"`;
const mergedContent = Prisma.sql`
  "TboHotel"."content" || EXCLUDED."content"
  || CASE WHEN jsonb_array_length(EXCLUDED."content"->'images') = 0 THEN jsonb_build_object('images', "TboHotel"."content"->'images') ELSE '{}'::jsonb END
  || CASE WHEN jsonb_array_length(EXCLUDED."content"->'facilities') = 0 THEN jsonb_build_object('facilities', "TboHotel"."content"->'facilities') ELSE '{}'::jsonb END
`;

function wrongCountry(): DomainError {
  return new DomainError(
    'INVALID_SUPPLIER_RESPONSE',
    'The supplier returned inconsistent hotel locations.',
    502,
  );
}

// A supplier hotel can belong to several search destinations within a country.
// Keep its single identity and canonical content while updating each membership.
export async function saveCityHotels(
  tx: Prisma.TransactionClient,
  scope: string,
  destination: { id: string; countryCode: string },
  hotels: Hotel[],
  unnamedHotelIds: string[],
  syncedAt: Date,
  runId: string | null,
  deferLocationChecks = false,
): Promise<string[]> {
  const disputed = new Set<string>();
  const byId = new Map(hotels.map((hotel) => [hotel.id, hotel]));
  const ids = [...byId.keys(), ...unnamedHotelIds].sort();
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const batch = ids.slice(offset, offset + batchSize);
    const rows = batch.flatMap((id) => {
      const hotel = byId.get(id);
      return hotel
        ? [{ id, name: hotel.name, searchText: catalogSearchText(hotel.name), content: hotel }]
        : [];
    });
    if (rows.length) {
      const written = await tx.$executeRaw`
        INSERT INTO "TboHotel" ("scope", "id", "destinationId", "name", "searchText", "content", "active", "refreshedAt", "lastSeenSyncRunId", "updatedAt")
        SELECT ${scope}, h.id, ${destination.id}, h.name, h."searchText", h.content, true, ${syncedAt}, ${runId}::uuid, ${syncedAt}
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS h(id text, name text, "searchText" text, content jsonb)
        ORDER BY h.id
        ON CONFLICT ("scope", "id") DO UPDATE SET
          "name" = CASE WHEN ${sameCity} THEN EXCLUDED."name" ELSE "TboHotel"."name" END,
          "searchText" = CASE WHEN ${sameCity} THEN EXCLUDED."searchText" ELSE "TboHotel"."searchText" END,
          "content" = CASE WHEN ${sameCity} THEN ${mergedContent} ELSE "TboHotel"."content" END,
          "active" = true, "refreshedAt" = EXCLUDED."refreshedAt", "updatedAt" = EXCLUDED."updatedAt",
          "lastSeenSyncRunId" = COALESCE(EXCLUDED."lastSeenSyncRunId", "TboHotel"."lastSeenSyncRunId"),
          "detailsRefreshedAt" = CASE WHEN ${sameCity} AND EXCLUDED."lastSeenSyncRunId" IS NULL THEN NULL ELSE "TboHotel"."detailsRefreshedAt" END
        WHERE ${sameCity} OR EXISTS (
          SELECT 1 FROM "TboDestination" d WHERE d."scope" = "TboHotel"."scope"
            AND d.id = "TboHotel"."destinationId" AND d."countryCode" = ${destination.countryCode}
        )
      `;
      if (written !== rows.length) {
        if (!deferLocationChecks) throw wrongCountry();
        const conflicting = await tx.tboHotel.findMany({
          where: {
            scope,
            id: { in: rows.map((hotel) => hotel.id) },
            destination: { countryCode: { not: destination.countryCode } },
          },
          select: { id: true },
        });
        if (conflicting.length !== rows.length - written) throw wrongCountry();
        for (const hotel of conflicting) disputed.add(hotel.id);
      }
    }
    if (rows.length !== batch.length) {
      const unnamed = batch.filter((id) => !byId.has(id));
      const elsewhere = await tx.tboHotel.findMany({
        where: {
          scope,
          id: { in: unnamed },
          destination: { countryCode: { not: destination.countryCode } },
        },
        select: { id: true },
      });
      if (elsewhere.length && !deferLocationChecks) throw wrongCountry();
      for (const hotel of elsewhere) disputed.add(hotel.id);
      if (runId)
        await tx.tboHotel.updateMany({
          where: { scope, id: { in: unnamed.filter((id) => !disputed.has(id)) } },
          data: { lastSeenSyncRunId: runId },
        });
    }
    const allowed = batch.filter((id) => !disputed.has(id));
    if (!allowed.length) continue;
    // A previously unseen unnamed ID cannot be published until TBO supplies a name.
    await tx.$executeRaw`
      INSERT INTO "TboHotelDestination" ("scope", "hotelId", "destinationId", "active", "lastSeenSyncRunId")
      SELECT h.scope, h.id, ${destination.id}, true, ${runId}::uuid FROM "TboHotel" h
      WHERE h.scope = ${scope} AND h.id IN (${Prisma.join(allowed)})
      ORDER BY h.id
      ON CONFLICT ("scope", "hotelId", "destinationId") DO UPDATE SET
        "active" = true, "lastSeenSyncRunId" = COALESCE(EXCLUDED."lastSeenSyncRunId", "TboHotelDestination"."lastSeenSyncRunId")
    `;
  }
  return [...disputed];
}

export function hotelInCity(destinationId: string): Prisma.TboHotelWhereInput {
  return { OR: [{ destinationId }, { memberships: { some: { destinationId, active: true } } }] };
}
