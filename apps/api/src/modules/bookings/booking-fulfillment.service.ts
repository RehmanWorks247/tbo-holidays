import { isDeepStrictEqual } from 'node:util';

import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import type { HotelSupplier, SupplierBookingResult, SupplierRate } from '../hotels/hotel-supplier';
import { HOTEL_SUPPLIER, supplierPolicySnapshot } from '../hotels/hotel-supplier';
import { scheduleReminder } from '../notifications/email-schedule';
import { assertMinorAmount } from '../pricing/currency.service';
import {
  acceptedRoomSnapshotSchema,
  assertBookingSupplierEnvironment,
  customerSnapshotSchema,
  occupancySnapshotSchema,
  supplierMetadataSchema,
} from './booking-snapshots';
import { canFulfillBooking } from './booking-state';

// A cancelled supplier reservation can still incur a penalty. Only the
// cancellation workflow with a verified penalty may decide the refund.
const outsideCancellationReview: Prisma.BookingWhereInput = {
  OR: [{ failureCode: null }, { failureCode: { not: 'SUPPLIER_CANCELLATION_REVIEW' } }],
};

@Injectable()
export class BookingFulfillmentService {
  constructor(
    private readonly database: DatabaseService,
    @Inject(HOTEL_SUPPLIER) private readonly supplier: HotelSupplier,
    private readonly config?: ConfigService<Environment, true>,
  ) {}

  async fulfill(bookingId: string): Promise<void> {
    const booking = await this.database.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        quote: true,
        guests: {
          orderBy: [{ roomIndex: 'asc' }, { leadGuest: 'desc' }, { type: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!canFulfillBooking(booking.bookingStatus, booking.paymentStatus)) return;
    if (booking.supplier !== this.supplier.name)
      throw new DomainError('SUPPLIER_MISMATCH', 'The booking supplier is not configured.', 503);
    assertBookingSupplierEnvironment(
      booking,
      this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
      { cacheScope: this.supplier.cacheScope },
    );
    const occupancy = occupancySnapshotSchema.parse(booking.occupancySnapshot);
    const contact = customerSnapshotSchema.parse(booking.customerSnapshot);

    const claimed = await this.database.$transaction(async (tx) => {
      const result = await tx.booking.updateMany({
        where: {
          id: bookingId,
          version: booking.version,
          bookingStatus: 'BOOKING_PENDING',
          paymentStatus: 'PAYMENT_SUCCEEDED',
        },
        data: { bookingStatus: 'BOOKING_PROCESSING', version: { increment: 1 } },
      });
      if (result.count !== 1) return false;
      await tx.outboxEvent.create({
        data: {
          kind: 'BOOKING_STATUS_CHECK',
          aggregateId: bookingId,
          dedupeKey: `booking-status:${bookingId}`,
          availableAt: new Date(Date.now() + 15 * 60_000),
        },
      });
      return true;
    });
    if (!claimed) return;

    if (
      booking.createdAt.getTime() +
        (this.config?.get('MAX_PAYMENT_FULFILLMENT_SECONDS', { infer: true }) ?? 3600) * 1000 <=
      Date.now()
    ) {
      await this.failAndRequestRefund(bookingId, 'QUOTE_EXPIRED_BEFORE_FULFILLMENT');
      return;
    }
    const { funding } = supplierMetadataSchema.parse(booking.quote.supplierMetadata);
    let rechecked: SupplierRate;
    try {
      rechecked = await this.supplier.recheckPrice(booking.quote.supplierRateId);
      if (rechecked.price.minimumSellingAmount !== undefined) {
        assertMinorAmount(rechecked.price.minimumSellingAmount);
      }
      if (
        rechecked.supplierRateId !== booking.quote.supplierRateId ||
        (funding
          ? !isDeepStrictEqual(funding, rechecked.funding)
          : rechecked.funding && rechecked.funding.method !== 'credit') ||
        rechecked.hotelId !== booking.hotelCode ||
        rechecked.roomName !== booking.quote.roomName ||
        rechecked.price.currency !== booking.currency ||
        rechecked.price.baseAmount !== booking.baseAmount ||
        rechecked.price.taxAmount !== booking.taxAmount ||
        rechecked.price.feeAmount !== booking.feeAmount ||
        (rechecked.price.minimumSellingAmount ?? 0) > booking.totalAmount ||
        !isDeepStrictEqual(booking.policySnapshot, supplierPolicySnapshot(rechecked))
      ) {
        await this.failAndRequestRefund(bookingId, 'HOTEL_RATE_CHANGED');
        return;
      }
    } catch {
      // No supplier mutation has been sent, so this outcome is known and can
      // safely enter the refund path rather than charge a changed/unavailable rate.
      await this.failAndRequestRefund(bookingId, 'SUPPLIER_RECHECK_UNAVAILABLE');
      return;
    }
    if (
      booking.createdAt.getTime() +
        (this.config?.get('MAX_PAYMENT_FULFILLMENT_SECONDS', { infer: true }) ?? 3600) * 1000 <=
      Date.now()
    ) {
      await this.failAndRequestRefund(bookingId, 'QUOTE_EXPIRED_BEFORE_FULFILLMENT');
      return;
    }
    // Persist the dispatch boundary before the mutation. The initial status
    // check waits long enough for the bounded recheck; this shorter grace starts
    // only once dispatch begins and exceeds the client's maximum mutation timeout.
    const dispatchAllowed = await this.database.$transaction(async (tx) => {
      const stamped = await tx.booking.updateMany({
        where: {
          id: bookingId,
          bookingStatus: 'BOOKING_PROCESSING',
          paymentStatus: 'PAYMENT_SUCCEEDED',
          supplierAttemptedAt: null,
          createdAt: {
            gt: new Date(
              Date.now() -
                (this.config?.get('MAX_PAYMENT_FULFILLMENT_SECONDS', { infer: true }) ?? 3600) *
                  1000,
            ),
          },
        },
        data: {
          supplierAttemptedAt: new Date(),
          supplierReferenceId: booking.supplierReferenceId ?? booking.id,
          version: { increment: 1 },
        },
      });
      if (stamped.count !== 1) return false;
      await tx.outboxEvent.update({
        where: { dedupeKey: `booking-status:${bookingId}` },
        data: { availableAt: new Date(Date.now() + 5 * 60_000) },
      });
      return true;
    });
    if (!dispatchAllowed) return;
    let result: SupplierBookingResult;
    try {
      // This is the only mutation attempt. A crash, timeout, or pending outcome
      // is resolved through getBooking(clientReference), never another create.
      result = await this.supplier.createBooking({
        clientReference: booking.id,
        bookingReference: booking.supplierReferenceId ?? booking.id,
        supplierRateId: rechecked.supplierRateId,
        hotelId: booking.hotelCode,
        checkIn: booking.checkIn.toISOString().slice(0, 10),
        checkOut: booking.checkOut.toISOString().slice(0, 10),
        nationality: occupancy.nationality,
        rooms: occupancy.rooms,
        contact: { email: contact.email, phone: contact.phone },
        ...(contact.specialRequest ? { specialRequest: contact.specialRequest } : {}),
        ...(funding ? { funding } : {}),
        guests: booking.guests.map((guest) => ({
          title: guest.title,
          firstName: guest.firstName,
          lastName: guest.lastName,
          type: guest.type,
          roomIndex: guest.roomIndex,
          ...(guest.age === null ? {} : { age: guest.age }),
        })),
        expectedPrice: {
          currency: booking.currency,
          baseAmount: booking.baseAmount,
          taxAmount: booking.taxAmount,
          feeAmount: booking.feeAmount,
        },
      });
    } catch (error) {
      if (
        error instanceof DomainError &&
        ['SUPPLIER_INTEGRATION_REQUIRED', 'SUPPLIER_FUNDING_UNAVAILABLE'].includes(error.code)
      ) {
        await this.failAndRequestRefund(bookingId, error.code);
        return;
      }
      await this.database.booking.updateMany({
        where: { id: bookingId, bookingStatus: 'BOOKING_PROCESSING', confirmedAt: null },
        data: {
          bookingStatus: 'RECONCILIATION_REQUIRED',
          failureCode: 'SUPPLIER_OUTCOME_UNKNOWN',
          version: { increment: 1 },
        },
      });
      return;
    }
    if (result.requiresVerification) {
      // A receipt from Book identifies the reservation. Persist it before the
      // independent detail read so a failed verification can only trigger lookup.
      await this.applySupplierResult(bookingId, {
        status: 'pending',
        supplierBookingId: result.supplierBookingId,
      });
      if (result.supplierBookingId) await this.reconcile(bookingId);
      return;
    }
    await this.applySupplierResult(bookingId, result);
  }

  async reconcile(bookingId: string): Promise<void> {
    const booking = await this.database.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        quote: { select: { supplierMetadata: true } },
        rooms: { orderBy: { roomIndex: 'asc' }, select: { roomName: true } },
      },
    });
    if (!['BOOKING_PROCESSING', 'RECONCILIATION_REQUIRED'].includes(booking.bookingStatus)) return;
    if (booking.confirmedAt && booking.failureCode === 'SUPPLIER_SETTLEMENT_REVIEW') return;
    if (booking.failureCode === 'SUPPLIER_CANCELLATION_REVIEW') return;
    if (booking.supplier !== this.supplier.name)
      throw new DomainError('SUPPLIER_MISMATCH', 'The booking supplier is not configured.', 503);
    assertBookingSupplierEnvironment(
      booking,
      this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
      { cacheScope: this.supplier.cacheScope },
    );
    if (!booking.supplierAttemptedAt) {
      if (booking.updatedAt.getTime() + 15 * 60_000 > Date.now()) {
        throw new DomainError(
          'SUPPLIER_RECHECK_PENDING',
          'Supplier rate validation is still in progress.',
          503,
        );
      }
      await this.failAndRequestRefund(bookingId, 'SUPPLIER_DISPATCH_NOT_STARTED', true);
      return;
    }
    if (
      !booking.supplierBookingId &&
      booking.supplierAttemptedAt.getTime() + 5 * 60_000 > Date.now()
    ) {
      throw new DomainError(
        'SUPPLIER_BOOKING_PENDING',
        'Supplier booking is still in progress.',
        503,
      );
    }
    const netAmount = booking.baseAmount + booking.taxAmount + booking.feeAmount;
    assertMinorAmount(netAmount);
    const roomNames =
      acceptedRoomSnapshotSchema.parse(booking.policySnapshot).terms?.roomNames ??
      booking.rooms.map((room) => room.roomName);
    if (roomNames.length !== booking.rooms.length)
      throw new DomainError(
        'INVALID_ROOM_SNAPSHOT',
        'The accepted room selection requires review.',
        409,
      );
    const result = await this.supplier.getBooking({
      fundingMethod: supplierMetadataSchema.parse(booking.quote.supplierMetadata).funding?.method,
      clientReference: booking.id,
      bookingReference: booking.supplierReferenceId ?? booking.id,
      ...(booking.supplierBookingId ? { supplierBookingId: booking.supplierBookingId } : {}),
      verification: {
        bookedOn: booking.supplierAttemptedAt.toISOString().slice(0, 10),
        hotelId: booking.hotelCode,
        checkIn: booking.checkIn.toISOString().slice(0, 10),
        checkOut: booking.checkOut.toISOString().slice(0, 10),
        roomNames,
        currency: booking.currency,
        netAmount,
      },
    });
    await this.applySupplierResult(bookingId, result);
    if (result.status === 'pending')
      throw new DomainError(
        'SUPPLIER_BOOKING_PENDING',
        'Supplier confirmation is still pending.',
        503,
      );
  }

  private async applySupplierResult(
    bookingId: string,
    result: SupplierBookingResult,
  ): Promise<void> {
    if (result.status === 'cancelled') {
      await this.database.$transaction(async (tx) => {
        const held = await tx.booking.updateMany({
          where: {
            id: bookingId,
            bookingStatus: { in: ['BOOKING_PROCESSING', 'RECONCILIATION_REQUIRED'] },
            paymentStatus: 'PAYMENT_SUCCEEDED',
            confirmedAt: null,
            ...outsideCancellationReview,
          },
          data: {
            bookingStatus: 'RECONCILIATION_REQUIRED',
            failureCode: 'SUPPLIER_CANCELLATION_REVIEW',
            ...(result.supplierBookingId ? { supplierBookingId: result.supplierBookingId } : {}),
            version: { increment: 1 },
          },
        });
        if (held.count)
          await tx.auditLog.create({
            data: { bookingId, action: 'booking.supplier.cancellation_review' },
          });
      });
      return;
    }
    if (result.status === 'failed') {
      await this.failAndRequestRefund(bookingId, 'SUPPLIER_BOOKING_REJECTED');
      return;
    }
    if (result.status === 'pending' || !result.supplierBookingId) {
      await this.database.booking.updateMany({
        where: {
          id: bookingId,
          bookingStatus: { in: ['BOOKING_PROCESSING', 'RECONCILIATION_REQUIRED'] },
          confirmedAt: null,
          ...outsideCancellationReview,
        },
        data: {
          bookingStatus: 'RECONCILIATION_REQUIRED',
          ...(result.supplierBookingId ? { supplierBookingId: result.supplierBookingId } : {}),
          version: { increment: 1 },
        },
      });
      if (result.status === 'confirmed')
        throw new DomainError(
          'INVALID_SUPPLIER_CONFIRMATION',
          'Supplier returned no booking reference.',
          503,
        );
      return;
    }
    const review = result.settlementReview;
    if (review) assertMinorAmount(review.amount);
    await this.database.$transaction(async (tx) => {
      const applied = await tx.booking.updateMany({
        where: {
          id: bookingId,
          bookingStatus: { in: ['BOOKING_PROCESSING', 'RECONCILIATION_REQUIRED'] },
          paymentStatus: 'PAYMENT_SUCCEEDED',
          confirmedAt: null,
          ...outsideCancellationReview,
        },
        data: {
          bookingStatus: review ? 'RECONCILIATION_REQUIRED' : 'BOOKING_CONFIRMED',
          supplierBookingId: result.supplierBookingId,
          confirmationNumber: result.confirmationNumber ?? null,
          hotelConfirmationNumber: result.hotelConfirmationNumber ?? null,
          confirmedAt: new Date(),
          failureCode: review ? 'SUPPLIER_SETTLEMENT_REVIEW' : null,
          version: { increment: 1 },
        },
      });
      if (applied.count === 0) return;
      if (review) {
        await tx.auditLog.create({
          data: {
            bookingId,
            action: 'booking.supplier.settlement_review',
            metadata: { reportedCurrency: review.currency, reportedAmount: review.amount },
          },
        });
        return;
      }
      await tx.outboxEvent.create({
        data: {
          kind: 'BOOKING_CONFIRMATION_EMAIL',
          aggregateId: bookingId,
          dedupeKey: `booking-confirmation:${bookingId}`,
        },
      });
      const { checkIn } = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        select: { checkIn: true },
      });
      await scheduleReminder(tx, 'HOTEL_REMINDER_EMAIL', bookingId, checkIn);
      await tx.auditLog.create({ data: { bookingId, action: 'booking.confirmed' } });
    });
  }

  private async failAndRequestRefund(
    bookingId: string,
    failureCode: string,
    onlyIfUndispatched = false,
  ): Promise<void> {
    await this.database.$transaction(async (tx) => {
      const applied = await tx.booking.updateMany({
        where: {
          id: bookingId,
          bookingStatus: { in: ['BOOKING_PROCESSING', 'RECONCILIATION_REQUIRED'] },
          paymentStatus: 'PAYMENT_SUCCEEDED',
          confirmedAt: null,
          ...outsideCancellationReview,
          ...(onlyIfUndispatched ? { supplierAttemptedAt: null } : {}),
        },
        data: {
          bookingStatus: 'BOOKING_FAILED',
          paymentStatus: 'REFUND_PENDING',
          failureCode,
          version: { increment: 1 },
        },
      });
      if (applied.count === 0) return;
      const payment = await tx.payment.findUniqueOrThrow({ where: { bookingId } });
      const refund = await tx.refund.create({
        data: {
          bookingId,
          paymentId: payment.id,
          idempotencyKey: `booking-failed:${bookingId}`,
          amount: payment.amount,
          currency: payment.currency,
          reason: failureCode,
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
      await tx.auditLog.create({
        data: {
          bookingId,
          action: 'booking.failed.refund.requested',
          metadata: { failureCode } as Prisma.InputJsonValue,
        },
      });
    });
  }
}
