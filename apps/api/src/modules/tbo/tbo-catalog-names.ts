import { type Hotel, hotelSchema } from '@hotel/contracts';
import { Prisma } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import { tboDetailsResponseSchema, tboUnnamedDetailsResponseSchema } from './dto/tbo.schemas';
import { mapHotelDetails } from './mappers/tbo-hotel.mapper';
import { saveCityHotels } from './tbo-city-hotels';

type Transaction = Prisma.TransactionClient;
type Destination = { id: string; name: string; countryCode: string };
type NameResult = { cityId?: string; countryCode?: string; hotel?: Hotel };

function invalidResponse(): DomainError {
  return new DomainError(
    'INVALID_SUPPLIER_RESPONSE',
    'The supplier returned inconsistent hotel content.',
    502,
  );
}

export function readMissingHotelName(hotelId: string, payload: unknown): NameResult {
  const empty = tboUnnamedDetailsResponseSchema.safeParse(payload);
  if (empty.success) {
    const [row] = empty.data.HotelDetails;
    if (row.HotelCode !== hotelId) throw invalidResponse();
    return { cityId: row.CityId, countryCode: row.CountryCode };
  }
  const details = tboDetailsResponseSchema.safeParse(payload);
  if (!details.success || details.data.HotelDetails.length !== 1) throw invalidResponse();
  const row = details.data.HotelDetails[0];
  if (!row || row.HotelCode !== hotelId) throw invalidResponse();
  const hotel = mapHotelDetails(row);
  if (hotel.name.length > 500) throw invalidResponse();
  return { cityId: row.CityId, countryCode: row.CountryCode, hotel };
}

export async function queueHotelContentChecks(
  tx: Transaction,
  scope: string,
  runId: string,
  destination: Destination,
  hotelIds: string[],
  kind: 'NAME' | 'LOCATION',
) {
  const ids = [...hotelIds].sort();
  for (let i = 0; i < ids.length; i += 200) {
    const batch = ids.slice(i, i + 200);
    const changed = await tx.$queryRaw<{ targetId: string }[]>`
      INSERT INTO "TboCatalogSyncTask" ("id", "runId", kind, "targetId", "sourceCityIds", "updatedAt")
      SELECT gen_random_uuid(), ${runId}::uuid, ${kind}, h.id, ARRAY[${destination.id}]::varchar(16)[], NOW()
      FROM unnest(ARRAY[${Prisma.join(batch)}]::text[]) AS h(id) ORDER BY h.id
      ON CONFLICT ("runId", kind, "targetId") DO UPDATE SET
        status = CASE WHEN ${kind} = 'LOCATION' AND NOT ${destination.id} = ANY("TboCatalogSyncTask"."sourceCityIds")
          AND "TboCatalogSyncTask".status IN ('SUCCEEDED', 'NO_NAME', 'UNVERIFIED_CITY') THEN 'PENDING' ELSE "TboCatalogSyncTask".status END,
        "sourceCityIds" = CASE WHEN ${destination.id} = ANY("TboCatalogSyncTask"."sourceCityIds")
          THEN "TboCatalogSyncTask"."sourceCityIds"
          ELSE array_append("TboCatalogSyncTask"."sourceCityIds", ${destination.id}::varchar(16)) END
      WHERE ${kind} = 'LOCATION' OR ("TboCatalogSyncTask".status <> 'LOCATION_REVIEW' AND EXISTS (SELECT 1 FROM "TboDestination" d WHERE d.scope = ${scope}
        AND d.id = ("TboCatalogSyncTask"."sourceCityIds")[1] AND d."countryCode" = ${destination.countryCode}))
      RETURNING "targetId"
    `;
    if (changed.length !== batch.length) {
      if (kind !== 'NAME') throw invalidResponse();
      const queued = new Set(changed.map((row) => row.targetId));
      // A nameless ID was already reported in a different country. Require
      // authenticated property details before linking the second source.
      await queueHotelContentChecks(
        tx,
        scope,
        runId,
        destination,
        batch.filter((id) => !queued.has(id)),
        'LOCATION',
      );
    }
  }
}

/** A disputed list location needs independent property-level city AND country evidence. */
export async function publishReviewedHotelLocation(
  tx: Transaction,
  scope: string,
  runId: string,
  taskId: string,
  hotelId: string,
  result: NameResult | undefined,
) {
  const task = await tx.tboCatalogSyncTask.findUniqueOrThrow({
    where: { id: taskId },
    select: { sourceCityIds: true },
  });
  const city =
    result?.cityId && result.countryCode
      ? await tx.tboDestination.findUnique({
          where: { scope_id: { scope, id: result.cityId } },
          select: { id: true, name: true, countryCode: true, active: true },
        })
      : null;
  const existing = await tx.tboHotel.findUnique({
    where: { scope_id: { scope, id: hotelId } },
    select: { content: true, destination: { select: { countryCode: true } } },
  });
  let confirmedCity: string | undefined;
  if (
    city?.active &&
    city.countryCode === result?.countryCode &&
    (!existing || existing.destination.countryCode === city.countryCode)
  ) {
    const hotel = result?.hotel ?? (existing ? hotelSchema.parse(existing.content) : undefined);
    if (hotel) {
      const content = hotelSchema.parse({
        ...hotel,
        city: city.name,
        countryCode: city.countryCode,
        source: 'live',
      });
      const conflicting = await saveCityHotels(
        tx,
        scope,
        city,
        [content],
        [],
        new Date(),
        runId,
        true,
      );
      if (!conflicting.length) confirmedCity = city.id;
    }
  }
  const unresolvedCityIds = task.sourceCityIds.filter((id) => id !== confirmedCity);
  await tx.tboCatalogSyncTask.update({
    where: { id: taskId },
    data: {
      status: unresolvedCityIds.length ? 'UNVERIFIED_CITY' : 'SUCCEEDED',
      unresolvedCityIds,
    },
  });
}

async function deferNameLocation(
  tx: Transaction,
  scope: string,
  runId: string,
  taskId: string,
  hotelId: string,
  cities: Destination[],
) {
  for (const city of cities)
    await queueHotelContentChecks(tx, scope, runId, city, [hotelId], 'LOCATION');
  await tx.tboCatalogSyncTask.update({
    where: { id: taskId },
    data: { status: 'LOCATION_REVIEW' },
  });
}

export async function publishRecoveredHotelName(
  tx: Transaction,
  scope: string,
  runId: string,
  taskId: string,
  hotelId: string,
  result: NameResult | undefined,
) {
  // The worker has fenced the task row. Include any source cities committed
  // while HotelDetails was in flight.
  const task = await tx.tboCatalogSyncTask.findUniqueOrThrow({ where: { id: taskId } });
  const cities = await tx.tboDestination.findMany({
    where: { scope, id: { in: task.sourceCityIds } },
    orderBy: { id: 'asc' },
    select: { id: true, countryCode: true, name: true },
  });
  const first = cities[0];
  if (
    !first ||
    cities.length !== task.sourceCityIds.length ||
    cities.some((city) => city.countryCode !== first.countryCode)
  )
    throw invalidResponse();
  const review = () => deferNameLocation(tx, scope, runId, taskId, hotelId, cities);
  if (result?.countryCode && result.countryCode !== first.countryCode) return review();
  let source = cities.find((city) => city.id === result?.cityId) ?? first;
  // A city's listings can include nearby properties. A detail's alternate city
  // must itself be in the supplier's directory for the same country.
  if (result?.cityId && !cities.some((city) => city.id === result.cityId)) {
    const actual = await tx.tboDestination.findUnique({
      where: { scope_id: { scope, id: result.cityId } },
      select: { id: true, name: true, countryCode: true, active: true },
    });
    if (!actual?.active || actual.countryCode !== first.countryCode) return review();
    source = actual;
  }
  const existing = await tx.tboHotel.findUnique({
    where: { scope_id: { scope, id: hotelId } },
    select: { content: true, destination: { select: { countryCode: true } } },
  });
  if (existing && existing.destination.countryCode !== first.countryCode) return review();
  const hotel = existing ? hotelSchema.parse(existing.content) : result?.hotel;
  if (!hotel) {
    await tx.tboCatalogSyncTask.update({ where: { id: taskId }, data: { status: 'NO_NAME' } });
    return;
  }
  const now = new Date();
  const content = hotelSchema.parse({
    ...hotel,
    city: source.name,
    countryCode: source.countryCode,
    source: 'live',
  });
  const conflicting = await saveCityHotels(tx, scope, source, [content], [], now, runId, true);
  if (conflicting.length) return review();
  if (!existing)
    await tx.tboHotel.update({
      where: { scope_id: { scope, id: hotelId } },
      data: { detailsRefreshedAt: now },
    });
  for (const city of cities) {
    if (city.id !== source.id) await saveCityHotels(tx, scope, city, [], [hotelId], now, runId);
  }
}

// A later city can supply a name after a detail returned empty, or in a
// transaction concurrent with the name read. Join every observed membership
// before this run's optional removal of unseen listings.
export async function linkNamesPublishedLater(tx: Transaction, scope: string, runId: string) {
  const conflicts = await tx.$queryRaw<
    { taskId: string; hotelId: string; id: string; name: string; countryCode: string }[]
  >`
    SELECT t.id AS "taskId", t."targetId" AS "hotelId", d.id, d.name, d."countryCode"
    FROM "TboCatalogSyncTask" t JOIN "TboHotel" h ON h.scope = ${scope} AND h.id = t."targetId"
    JOIN "TboDestination" canonical ON (canonical.scope, canonical.id) = (h.scope, h."destinationId")
    JOIN "TboDestination" d ON d.scope = h.scope AND d.id = ANY(t."sourceCityIds")
    WHERE t."runId" = ${runId}::uuid AND t.kind = 'NAME' AND t.status <> 'LOCATION_REVIEW'
      AND d."countryCode" <> canonical."countryCode"
  `;
  if (conflicts.length) {
    for (const row of conflicts)
      await deferNameLocation(tx, scope, runId, row.taskId, row.hotelId, [row]);
    return false;
  }
  await tx.$executeRaw`
    INSERT INTO "TboHotelDestination" (scope, "hotelId", "destinationId", active, "lastSeenSyncRunId")
    SELECT h.scope, h.id, d.id, true, ${runId}::uuid FROM "TboCatalogSyncTask" t
    JOIN "TboHotel" h ON h.scope = ${scope} AND h.id = t."targetId" AND h.active
    JOIN "TboDestination" canonical ON (canonical.scope, canonical.id) = (h.scope, h."destinationId")
    CROSS JOIN LATERAL unnest(t."sourceCityIds") AS seen(id)
    JOIN "TboDestination" d ON d.scope = ${scope} AND d.id = seen.id
    WHERE t."runId" = ${runId}::uuid AND t.kind = 'NAME' AND t.status <> 'LOCATION_REVIEW' AND canonical."countryCode" = d."countryCode"
    ON CONFLICT (scope, "hotelId", "destinationId") DO UPDATE SET active = true,
      "lastSeenSyncRunId" = EXCLUDED."lastSeenSyncRunId"
  `;
  await tx.$executeRaw`
    UPDATE "TboCatalogSyncTask" t SET status = 'SUCCEEDED', "updatedAt" = NOW()
    FROM "TboHotel" h WHERE t."runId" = ${runId}::uuid AND t.kind = 'NAME'
      AND t.status = 'NO_NAME' AND h.scope = ${scope} AND h.id = t."targetId" AND h.active
  `;
  return true;
}
