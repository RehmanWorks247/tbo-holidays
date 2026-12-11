import { createHash } from 'node:crypto';

import {
  type BookingRequestInput,
  type BookingRequestProduct,
  bookingRequestSchema,
  enquiryPageSize,
} from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import type { BookingRequest, Prisma } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import { DatabaseService } from '../../database/database.service';

function present(row: BookingRequest) {
  return bookingRequestSchema.parse({
    id: row.id,
    bookingId: row.bookingId ?? row.flightBookingId ?? row.packageOfferId,
    product: row.packageOfferId ? 'package' : row.bookingId ? 'hotel' : 'flight',
    category: row.category,
    message: row.message,
    reply: row.reply,
    createdAt: row.createdAt.toISOString(),
    answeredAt: row.answeredAt?.toISOString() ?? null,
  });
}

@Injectable()
export class BookingRequestsService {
  constructor(private readonly db: DatabaseService) {}

  private async ownedBooking(userId: string, product: BookingRequestProduct, bookingId: string) {
    if (product === 'package') {
      const offer = await this.db.tboPackageOffer.findFirst({
        where: { id: bookingId, enquiry: { userId }, status: 'confirmed' },
        select: { id: true },
      });
      if (!offer) throw new DomainError('BOOKING_NOT_FOUND', 'Booking not found.', 404);
      return { packageOfferId: bookingId };
    }
    const where = { id: bookingId, userId };
    const record =
      product === 'hotel'
        ? await this.db.booking.findFirst({ where, select: { id: true } })
        : await this.db.flightBooking.findFirst({ where, select: { id: true } });
    if (!record) throw new DomainError('BOOKING_NOT_FOUND', 'Booking not found.', 404);
    return product === 'hotel' ? { bookingId } : { flightBookingId: bookingId };
  }

  async submit(
    userId: string,
    product: BookingRequestProduct,
    bookingId: string,
    input: BookingRequestInput,
  ) {
    const owner = await this.ownedBooking(userId, product, bookingId);
    const requestKey = createHash('sha256')
      .update(JSON.stringify([product, bookingId, input.category, input.message]))
      .digest('hex');
    // ON CONFLICT DO NOTHING also handles overlapping submissions of the same message.
    await this.db.bookingRequest.createMany({
      data: [{ ...owner, ...input, requestKey }],
      skipDuplicates: true,
    });
    return present(await this.db.bookingRequest.findUniqueOrThrow({ where: { requestKey } }));
  }

  async forCustomer(
    userId: string,
    product: BookingRequestProduct,
    bookingId: string,
    page: number,
  ) {
    return this.list(await this.ownedBooking(userId, product, bookingId), page, 'desc');
  }
  queue(page: number) {
    return this.list({ answeredAt: null }, page, 'asc');
  }
  private async list(
    where: Prisma.BookingRequestWhereInput,
    page: number,
    direction: Prisma.SortOrder,
  ) {
    const [rows, total] = await this.db.$transaction([
      this.db.bookingRequest.findMany({
        where,
        orderBy: [{ createdAt: direction }, { id: 'asc' }],
        skip: (page - 1) * enquiryPageSize,
        take: enquiryPageSize,
      }),
      this.db.bookingRequest.count({ where }),
    ]);
    return { items: rows.map(present), page, total };
  }
  async answer(actorId: string, id: string, reply: string) {
    return this.db.$transaction(async (tx) => {
      const changed = await tx.bookingRequest.updateMany({
        where: { id, answeredAt: null },
        data: { answeredAt: new Date(), reply },
      });
      const row = await tx.bookingRequest.findUnique({ where: { id } });
      if (!row)
        throw new DomainError('BOOKING_REQUEST_NOT_FOUND', 'Booking request not found.', 404);
      if (row.reply !== reply)
        throw new DomainError(
          'BOOKING_REQUEST_ANSWERED',
          'A reply has already been sent. Refresh the queue.',
          409,
        );
      if (changed.count) {
        await tx.auditLog.create({
          data: {
            userId: actorId,
            action: 'BOOKING_REQUEST_ANSWERED',
            metadata: { requestId: id },
          },
        });
        await tx.outboxEvent.create({
          data: {
            kind: 'BOOKING_REQUEST_REPLY_EMAIL',
            aggregateId: id,
            dedupeKey: 'booking-request-reply:' + id,
          },
        });
      }
      return present(row);
    });
  }
}
