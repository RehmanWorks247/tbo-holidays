import type { DatabaseService } from '../../database/database.service';

// Only signed-in fare/room reviews qualify. Never look at form fields or anonymous visits.
// One event per quote. The worker checks the latest state again after any delivery delay.
export async function enqueueIdleCheckouts(db: DatabaseService) {
  return db.$executeRaw`
 WITH recent AS (
   SELECT q.id,q."userId",q."createdAt",'HOTEL_CHECKOUT_EMAIL'::"OutboxKind" AS kind
   FROM "PriceQuote" q WHERE q."expiresAt" > CURRENT_TIMESTAMP - interval '24 hours'
   UNION ALL
   SELECT q.id,q."userId",q."createdAt",'FLIGHT_CHECKOUT_EMAIL'::"OutboxKind"
   FROM "FlightQuote" q WHERE q."expiresAt" > CURRENT_TIMESTAMP - interval '24 hours'
 ), latest AS (
   SELECT DISTINCT ON (r."userId") r.* FROM recent r
   JOIN "EmailPreferences" p ON p."userId" = r."userId" AND p."checkoutSince" <= r."createdAt"
   ORDER BY r."userId",r."createdAt" DESC,r.id DESC
 )
 INSERT INTO "OutboxEvent" ("id",kind,"aggregateId","dedupeKey")
 SELECT gen_random_uuid(),kind,id,'checkout:' || id::text FROM latest l
 WHERE l."createdAt" BETWEEN CURRENT_TIMESTAMP - interval '24 hours' AND CURRENT_TIMESTAMP - interval '1 hour'
 AND NOT EXISTS (SELECT 1 FROM "Booking" WHERE "userId"=l."userId" AND "updatedAt" > CURRENT_TIMESTAMP - interval '1 hour')
 AND NOT EXISTS (SELECT 1 FROM "FlightBooking" WHERE "userId"=l."userId" AND "updatedAt" > CURRENT_TIMESTAMP - interval '1 hour')
 AND NOT EXISTS (SELECT 1 FROM "OutboxEvent"  WHERE "dedupeKey"='checkout:' || l.id::text)
 ORDER BY l."createdAt" LIMIT 100
 ON CONFLICT ("dedupeKey") DO NOTHING`;
}

export async function idleCheckout(db: DatabaseService, id: string, hotel: boolean) {
  const select = { userId: true, createdAt: true, expiresAt: true };
  const quote = hotel
    ? await db.priceQuote.findUnique({
        where: { id },
        select: { ...select, checkIn: true, hotelId: true, supplierMetadata: true, supplier: true },
      })
    : await db.flightQuote.findUnique({
        where: { id },
        select: { ...select, bookingSupported: true, criteria: true, supplierEnvironment: true },
      });
  if (
    !quote ||
    quote.expiresAt > new Date() ||
    quote.createdAt.getTime() > Date.now() - 3600000 ||
    quote.createdAt.getTime() < Date.now() - 86400000
  )
    return;
  const { userId, createdAt } = quote;
  const newer = { OR: [{ createdAt: { gt: createdAt } }, { createdAt, id: { gt: id } }] };
  const active = {
    updatedAt: { gte: createdAt },
    OR: [
      { payments: { some: {} } },
      { paymentStatus: { not: 'PAYMENT_PENDING' as const } },
      { updatedAt: { gt: new Date(Date.now() - 3_600_000) } },
    ],
  };
  // Recheck all exclusions in one PostgreSQL snapshot, including a later attempt on another device.
  const eligible = await db.user.findFirst({
    where: {
      id: userId,
      emailPreferences: { checkoutSince: { lte: createdAt } },
      priceQuotes: { none: newer },
      flightQuotes: { none: newer },
      bookings: {
        none: { ...active, OR: [...active.OR, { bookingStatus: { not: 'BOOKING_PENDING' } }] },
      },
      flightBookings: {
        none: { ...active, OR: [...active.OR, { status: { not: 'AWAITING_PAYMENT' } }] },
      },
      holidayEnquiries: { none: { createdAt: { gte: createdAt } } },
      accountEmails: {
        none: {
          kind: 'checkout',
          dedupeKey: { not: 'checkout:' + id },
          createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) },
        },
      },
    },
    select: { id: true },
  });
  return eligible ? quote : undefined;
}
