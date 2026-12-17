import type { CancellationRequest } from '@hotel/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { HOTEL_SUPPLIER, type HotelSupplier } from '../hotels/hotel-supplier';
import { assertBookingSupplierEnvironment, supplierMetadataSchema } from './booking-snapshots';

@Injectable()
export class BookingCancellationService {
  constructor(
    private readonly database: DatabaseService,
    @Inject(HOTEL_SUPPLIER) private readonly supplier: HotelSupplier,
    private readonly config?: ConfigService<Environment, true>,
  ) {}

  async request(userId: string, bookingId: string, input: CancellationRequest) {
    await this.database.$transaction(async (tx) => {
      // One lock serializes acceptance with operations' penalty updates.
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id=${bookingId}::uuid AND "userId"=${userId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findFirst({
        where: { id: bookingId, userId },
        include: { cancellation: true, quote: { select: { supplierMetadata: true } } },
      });
      if (!booking) throw new DomainError('BOOKING_NOT_FOUND', 'Booking not found.', 404);
      assertBookingSupplierEnvironment(
        booking,
        this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
        { cacheScope: this.supplier.cacheScope },
      );
      if (
        booking.cancellation?.status === 'processing' ||
        booking.cancellation?.status === 'cancelled'
      )
        return;
      if (booking.bookingStatus !== 'BOOKING_CONFIRMED')
        throw new DomainError(
          'BOOKING_NOT_CANCELLABLE',
          'Only confirmed bookings can request cancellation.',
          409,
        );
      if (input.acceptedPenaltyAmount === undefined) {
        await tx.bookingCancellation.upsert({
          where: { bookingId },
          create: { bookingId },
          update: {},
        });
        await tx.auditLog.create({
          data: { bookingId, userId, action: 'booking.cancellation.requested' },
        });
        return;
      }
      const quote = booking.cancellation;
      if (
        !quote ||
        quote.status !== 'review' ||
        quote.penaltyAmount !== input.acceptedPenaltyAmount ||
        !quote.penaltyExpiresAt ||
        quote.penaltyExpiresAt <= new Date()
      )
        throw new DomainError(
          'CANCELLATION_QUOTE_EXPIRED',
          'Request an up-to-date cancellation charge before accepting.',
          409,
        );
      await tx.bookingCancellation.update({
        where: { bookingId },
        data: { status: 'processing', acceptedPenaltyAmount: input.acceptedPenaltyAmount },
      });
      await tx.outboxEvent.upsert({
        where: { dedupeKey: `cancel:${bookingId}` },
        create: {
          kind: 'BOOKING_CANCELLATION',
          aggregateId: bookingId,
          dedupeKey: `cancel:${bookingId}`,
        },
        update: { attempts: 0, availableAt: new Date(), completedAt: null, lastError: null },
      });
      await tx.auditLog.create({
        data: {
          bookingId,
          userId,
          action: 'booking.cancellation.accepted',
          metadata: { penaltyAmount: input.acceptedPenaltyAmount },
        },
      });
    });
  }

  /** Operations must obtain current account-specific charges from TBO; the PDF has no penalty-quote endpoint. */
  async quote(
    adminId: string,
    bookingId: string,
    input: {
      penaltyAmount: number;
      currency: string;
      expiresAt: string;
      supplierReference: string;
    },
  ) {
    await this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id=${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        include: { cancellation: true, quote: { select: { supplierMetadata: true } } },
      });
      if (
        !booking ||
        booking.bookingStatus !== 'BOOKING_CONFIRMED' ||
        !booking.cancellation ||
        !['requested', 'review'].includes(booking.cancellation.status)
      )
        throw new DomainError(
          'CANCELLATION_NOT_REQUESTED',
          'A customer cancellation request is required.',
          409,
        );
      assertBookingSupplierEnvironment(
        booking,
        this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
        { cacheScope: this.supplier.cacheScope },
      );
      if (
        input.currency !== booking.currency ||
        input.penaltyAmount > booking.totalAmount ||
        Date.parse(input.expiresAt) <= Date.now() ||
        Date.parse(input.expiresAt) > Date.now() + 15 * 60_000
      )
        throw new DomainError(
          'INVALID_CANCELLATION_QUOTE',
          'Use the booking currency and a verified charge valid for at most 15 minutes.',
          400,
        );
      await tx.bookingCancellation.update({
        where: { bookingId },
        data: {
          status: 'review',
          penaltyAmount: input.penaltyAmount,
          refundAmount: booking.totalAmount - input.penaltyAmount,
          penaltyExpiresAt: new Date(input.expiresAt),
        },
      });
      const dedupeKey = 'hotel-cancellation-quote:' + bookingId + ':' + Date.parse(input.expiresAt);
      await tx.outboxEvent.upsert({
        where: { dedupeKey },
        update: {},
        create: { kind: 'HOTEL_CANCELLATION_QUOTE_EMAIL', aggregateId: bookingId, dedupeKey },
      });
      await tx.auditLog.create({
        data: {
          userId: adminId,
          bookingId,
          action: 'booking.cancellation.quoted',
          metadata: {
            penaltyAmount: input.penaltyAmount,
            currency: input.currency,
            supplierReference: input.supplierReference,
          },
        },
      });
    });
    return { quoted: true };
  }

  async process(bookingId: string) {
    const booking = await this.database.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        cancellation: true,
        payments: true,
        quote: { select: { supplierMetadata: true } },
      },
    });
    const cancellation = booking.cancellation;
    if (!cancellation || cancellation.status === 'cancelled') return;
    if (
      cancellation.status !== 'processing' ||
      !booking.supplierBookingId ||
      booking.supplier !== this.supplier.name
    )
      throw new DomainError(
        'CANCELLATION_REVIEW_REQUIRED',
        'Cancellation requires operator review.',
        503,
      );
    assertBookingSupplierEnvironment(
      booking,
      this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
      { cacheScope: this.supplier.cacheScope },
    );
    let cancelled = false;
    if (!cancellation.attemptedAt) {
      if (!cancellation.penaltyExpiresAt || cancellation.penaltyExpiresAt <= new Date()) {
        await this.database.bookingCancellation.updateMany({
          where: {
            bookingId,
            status: 'processing',
            attemptedAt: null,
            OR: [{ penaltyExpiresAt: null }, { penaltyExpiresAt: { lte: new Date() } }],
          },
          data: {
            status: 'requested',
            acceptedPenaltyAmount: null,
            lastError: 'PENALTY_QUOTE_EXPIRED',
          },
        });
        throw new DomainError(
          'CANCELLATION_QUOTE_EXPIRED',
          'The cancellation charge must be reverified.',
          409,
        );
      }
      this.supplier.assertCancellationAvailable?.();
      const claim = await this.database.bookingCancellation.updateMany({
        where: {
          bookingId,
          status: 'processing',
          attemptedAt: null,
          penaltyExpiresAt: { gt: new Date() },
        },
        data: { attemptedAt: new Date() },
      });
      if (claim.count !== 1)
        throw new DomainError('CANCELLATION_PENDING', 'Cancellation is being checked.', 503);
      const result = await this.supplier.cancelBooking({
        clientReference: booking.id,
        supplierBookingId: booking.supplierBookingId,
      });
      cancelled = result.status === 'cancelled';
    } else {
      if (cancellation.attemptedAt.getTime() + 120000 > Date.now())
        throw new DomainError('CANCELLATION_PENDING', 'Cancellation is being checked.', 503);
      const result = await this.supplier.getBooking({
        fundingMethod: supplierMetadataSchema.parse(booking.quote.supplierMetadata).funding?.method,
        clientReference: booking.id,
        bookingReference: booking.supplierReferenceId ?? booking.id,
        supplierBookingId: booking.supplierBookingId,
      });
      cancelled = result.status === 'cancelled';
    }
    if (!cancelled)
      throw new DomainError(
        'CANCELLATION_PENDING',
        'Supplier cancellation is not yet confirmed.',
        503,
      );
    await this.database.$transaction(async (tx) => {
      const applied = await tx.bookingCancellation.updateMany({
        where: { bookingId, status: 'processing' },
        data: { status: 'cancelled', completedAt: new Date(), lastError: null },
      });
      if (!applied.count) return;
      const amount = cancellation.refundAmount;
      if (amount === null)
        throw new DomainError(
          'CANCELLATION_REVIEW_REQUIRED',
          'The accepted refund amount is missing.',
          503,
        );
      await tx.booking.update({
        where: { id: bookingId },
        data: {
          bookingStatus: 'BOOKING_CANCELLED',
          ...(amount > 0 ? { paymentStatus: 'REFUND_PENDING' } : {}),
          version: { increment: 1 },
        },
      });
      if (amount > 0) {
        const payment = booking.payments.find((p) => p.status === 'PAYMENT_SUCCEEDED');
        if (!payment)
          throw new DomainError('PAYMENT_REVIEW_REQUIRED', 'Payment requires reconciliation.', 503);
        const refund = await tx.refund.create({
          data: {
            bookingId,
            paymentId: payment.id,
            idempotencyKey: `cancelled:${bookingId}`,
            amount,
            currency: booking.currency,
            reason: 'CUSTOMER_CANCELLATION',
          },
        });
        await tx.payment.update({ where: { id: payment.id }, data: { status: 'REFUND_PENDING' } });
        await tx.outboxEvent.create({
          data: {
            kind: 'REFUND_PROCESSING',
            aggregateId: refund.id,
            dedupeKey: `refund:${refund.id}`,
          },
        });
      }
      await tx.outboxEvent.create({
        data: {
          kind: 'BOOKING_CANCELLATION_EMAIL',
          aggregateId: bookingId,
          dedupeKey: `cancelled-email:${bookingId}`,
        },
      });
      await tx.auditLog.create({ data: { bookingId, action: 'booking.cancelled' } });
    });
  }
}
