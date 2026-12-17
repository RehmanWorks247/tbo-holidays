import type { Prisma } from '@prisma/client';

export async function scheduleReminder(
  tx: Prisma.TransactionClient,
  kind:
    | 'HOTEL_REMINDER_EMAIL'
    | 'FLIGHT_REMINDER_EMAIL'
    | 'PACKAGE_REMINDER_EMAIL'
    | 'PACKAGE_EXPIRY_EMAIL',
  aggregateId: string,
  date: Date,
) {
  const lead = kind === 'PACKAGE_EXPIRY_EMAIL' ? 6 : 48;
  const availableAt = new Date(date.getTime() - lead * 3600000);
  // Avoid a second message right after confirmation or an offer issued at short notice.
  if (availableAt.getTime() < Date.now() + 3600000) return;
  await tx.outboxEvent.create({
    data: { kind, aggregateId, availableAt, dedupeKey: kind.toLowerCase() + ':' + aggregateId },
  });
}
