import { randomUUID } from 'node:crypto';

import {
  amountSchema,
  type ConfirmFlightCancellation,
  type FlightCancellationQuoteRequest,
  type FlightCancellationRequest,
  flightSupplierRefundReceiptSchema,
} from '@hotel/contracts';
import { Inject, Injectable } from '@nestjs/common';
import type { FlightBooking, FlightCancellation, Prisma } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import { DatabaseService } from '../../database/database.service';
import { canRequestFlightCancellation, flightLookupInput } from './flight-lookup';
import { FLIGHT_SUPPLIER, type FlightSupplier } from './flight-supplier';

function conflict() {
  return new DomainError(
    'FLIGHT_CANCELLATION_CONFLICT',
    'This cancellation has changed. Review the current supplier case and agreed penalty.',
    409,
  );
}

@Injectable()
export class FlightCancellationsService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(FLIGHT_SUPPLIER) private readonly supplier: FlightSupplier,
  ) {}

  private async locked(tx: Prisma.TransactionClient, id: string, userId?: string) {
    if (userId)
      await tx.$queryRaw`SELECT id FROM "FlightBooking" WHERE id=${id}::uuid AND "userId"=${userId}::uuid FOR UPDATE`;
    else await tx.$queryRaw`SELECT id FROM "FlightBooking" WHERE id=${id}::uuid FOR UPDATE`;
    const booking = await tx.flightBooking.findFirst({
      where: { id, ...(userId ? { userId } : {}) },
      include: { quote: true, cancellation: true },
    });
    if (!booking)
      throw new DomainError('FLIGHT_BOOKING_NOT_FOUND', 'Flight booking not found.', 404);
    if (booking.quote.supplierScope !== this.supplier.cacheScope)
      throw new DomainError(
        'FLIGHT_SUPPLIER_MISMATCH',
        'The original flight supplier account is required.',
        503,
      );
    return booking;
  }

  async request(userId: string, id: string, request: FlightCancellationRequest) {
    await this.db.$transaction(async (tx) => {
      const booking = await this.locked(tx, id, userId);
      const c = booking.cancellation;
      if (c?.status === 'cancelled') return;
      if (!canRequestFlightCancellation(booking)) throw conflict();
      if (!('quoteId' in request)) {
        if (c) return;
        await tx.flightBooking.update({ where: { id }, data: { version: { increment: 1 } } });
        await tx.flightCancellation.create({ data: { bookingId: id } });
        await this.audit(tx, id, userId, 'requested');
        return;
      }
      if (!c || request.quoteId !== c.quoteId || request.acceptedPenaltyAmount !== c.penaltyAmount)
        throw conflict();
      if (c.status === 'accepted' || c.status === 'processing') return;
      if (c.status !== 'quoted' || !c.expiresAt || c.expiresAt <= new Date()) throw conflict();
      const held = booking.status !== 'TICKETED';
      if (held) this.assertReleaseEnabled();
      if (c.automatedRefund) this.assertRefundEnabled();
      await tx.flightCancellation.update({
        where: { bookingId: id },
        data: { status: 'accepted', acceptedAt: new Date() },
      });
      if (held)
        await tx.outboxEvent.create({
          data: {
            kind: 'FLIGHT_RELEASE',
            aggregateId: id,
            dedupeKey: 'flight-release:' + c.quoteId,
          },
        });
      if (c.automatedRefund)
        await tx.outboxEvent.create({
          data: {
            kind: 'FLIGHT_TICKET_REFUND',
            aggregateId: id,
            dedupeKey: 'flight-supplier-refund:' + c.quoteId,
          },
        });
      await this.audit(tx, id, userId, 'accepted');
    });
  }

  async withdraw(userId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      const booking = await this.locked(tx, id, userId);
      if (!booking.cancellation) return;
      if (!['requested', 'quoted'].includes(booking.cancellation.status)) throw conflict();
      await tx.flightCancellation.delete({ where: { bookingId: id } });
      const resumed = await tx.flightBooking.update({
        where: { id },
        data: { version: { increment: 1 } },
      });
      if (booking.status === 'HELD')
        await tx.outboxEvent.create({
          data: {
            kind: 'FLIGHT_FULFILLMENT',
            aggregateId: id,
            dedupeKey: 'flight-resume:' + id + ':' + resumed.version,
          },
        });
      await this.audit(tx, id, userId, 'withdrawn');
    });
  }

  async quote(operatorId: string, id: string, input: FlightCancellationQuoteRequest) {
    await this.db.$transaction(async (tx) => {
      const booking = await this.locked(tx, id);
      const c = booking.cancellation;
      if (
        !c ||
        !canRequestFlightCancellation(booking) ||
        c.attemptedAt ||
        (!['requested', 'quoted'].includes(c.status) &&
          !(c.status === 'accepted' && c.expiresAt && c.expiresAt <= new Date())) ||
        input.currency !== booking.currency ||
        input.penaltyAmount > booking.totalAmount ||
        new Date(input.expiresAt) <= new Date()
      )
        throw conflict();
      const automatic = Boolean(input.supplierRefundQuoteId);
      if (
        automatic &&
        (booking.status !== 'TICKETED' ||
          input.supplierRefundQuoteId !== c.refundQuoteId ||
          c.refundCredit === null ||
          !c.refundQuoteRef)
      )
        throw conflict();
      if (automatic) this.assertRefundEnabled();
      if (
        c.automatedRefund === automatic &&
        c.status === 'quoted' &&
        c.penaltyAmount === input.penaltyAmount &&
        c.quoteReference === input.supplierReference &&
        c.expiresAt?.toISOString() === input.expiresAt
      )
        return;
      const quoted = await tx.flightCancellation.update({
        where: { bookingId: id },
        data: {
          automatedRefund: automatic,
          status: 'quoted',
          quoteId: randomUUID(),
          penaltyAmount: input.penaltyAmount,
          quoteReference: input.supplierReference,
          expiresAt: new Date(input.expiresAt),
          acceptedAt: null,
        },
      });
      await tx.outboxEvent.create({
        data: {
          kind: 'FLIGHT_CANCELLATION_QUOTE_EMAIL',
          aggregateId: id,
          dedupeKey: 'flight-cancellation-quote:' + quoted.quoteId,
        },
      });
      await this.audit(tx, id, operatorId, 'quoted');
    });
    return { quoted: true };
  }

  async claim(operatorId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      const booking = await this.locked(tx, id);
      const c = booking.cancellation;
      if (!c || !canRequestFlightCancellation(booking)) throw conflict();
      if (c.status === 'processing' && c.operatorId === operatorId) return;
      const ticketed =
        booking.status === 'TICKETED' &&
        !c.automatedRefund &&
        c.status === 'accepted' &&
        c.expiresAt &&
        c.expiresAt > new Date();
      const released =
        booking.status !== 'TICKETED' &&
        c.status === 'processing' &&
        Boolean(c.finalReference) &&
        !c.operatorId;
      // A submitted/ambiguous supplier refund may only be investigated by the operator.
      const verifying =
        c.automatedRefund &&
        c.status === 'processing' &&
        !c.operatorId &&
        c.attemptedAt &&
        (c.refundReceipt || c.attemptedAt.getTime() + 6 * 60_000 < Date.now());
      if (!ticketed && !released && !verifying) throw conflict();
      await tx.flightCancellation.update({
        where: { bookingId: id },
        data: { status: 'processing', operatorId, attemptedAt: c.attemptedAt ?? new Date() },
      });
      await this.audit(tx, id, operatorId, 'operator_claimed');
    });
    return { claimed: true };
  }

  async confirm(operatorId: string, id: string, input: ConfirmFlightCancellation) {
    await this.db.$transaction(async (tx) => {
      const booking = await this.locked(tx, id);
      const c = booking.cancellation;
      if (
        !c ||
        c.operatorId !== operatorId ||
        input.quoteId !== c.quoteId ||
        input.currency !== booking.currency ||
        input.pnr !== booking.pnr ||
        input.penaltyAmount !== c.penaltyAmount ||
        (c.automatedRefund &&
          (c.refundCredit === null || input.supplierCreditAmount !== c.refundCredit)) ||
        !c.acceptedAt ||
        !c.attemptedAt
      )
        throw conflict();
      const receipt = c.refundReceipt
        ? flightSupplierRefundReceiptSchema.parse(c.refundReceipt)
        : null;
      if (
        receipt?.status === 'mismatch' ||
        (receipt?.creditAmount !== undefined &&
          receipt.creditAmount !== input.supplierCreditAmount) ||
        (receipt?.currency !== undefined && receipt.currency !== input.currency)
      )
        throw conflict();
      if (c.status === 'cancelled' && c.finalReference === input.supplierReference) return;
      if (
        c.status !== 'processing' ||
        !canRequestFlightCancellation(booking) ||
        (booking.status !== 'TICKETED' && !c.finalReference)
      )
        throw conflict();
      await this.finish(tx, booking, c, input.supplierReference);
      await this.audit(tx, id, operatorId, 'settlement_verified');
    });
    return { confirmed: true };
  }

  private async finish(
    tx: Prisma.TransactionClient,
    booking: FlightBooking,
    c: FlightCancellation,
    finalReference: string,
  ) {
    const payment = await tx.payment.findUniqueOrThrow({
      where: { flightBookingId: booking.id },
      include: { refunds: true },
    });
    if (
      payment.status !== 'PAYMENT_SUCCEEDED' ||
      payment.currency !== booking.currency ||
      payment.amount !== booking.totalAmount ||
      payment.refunds.length ||
      c.penaltyAmount === null
    )
      throw conflict();
    const refundAmount = payment.amount - c.penaltyAmount;
    if (refundAmount < 0) throw conflict();
    await tx.flightCancellation.update({
      where: { bookingId: booking.id },
      data: { status: 'cancelled', confirmedAt: new Date(), refundAmount, finalReference },
    });
    await tx.flightBooking.update({
      where: { id: booking.id },
      data: {
        status: 'CANCELLED',
        ...(refundAmount ? { paymentStatus: 'REFUND_PENDING' } : {}),
        version: { increment: 1 },
      },
    });
    await tx.outboxEvent.create({
      data: {
        kind: 'FLIGHT_CANCELLATION_EMAIL',
        aggregateId: booking.id,
        dedupeKey: 'flight-cancel-email:' + booking.id,
      },
    });
    if (refundAmount) {
      const refund = await tx.refund.create({
        data: {
          flightBookingId: booking.id,
          paymentId: payment.id,
          amount: refundAmount,
          currency: payment.currency,
          reason: 'FLIGHT_CANCELLATION',
          idempotencyKey: 'flight-cancel-refund:' + booking.id,
        },
      });
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'REFUND_PENDING' } });
      await tx.outboxEvent.create({
        data: {
          kind: 'REFUND_PROCESSING',
          aggregateId: refund.id,
          dedupeKey: 'refund:' + refund.id,
        },
      });
    }
  }

  private assertRefundEnabled() {
    if (
      !this.supplier.quoteTicketRefund ||
      !this.supplier.submitTicketRefund ||
      !this.supplier.assertRefundAvailable
    )
      throw new DomainError(
        'FLIGHT_REFUND_UNAVAILABLE',
        'Supplier ticket refund processing is unavailable.',
        503,
      );
    this.supplier.assertRefundAvailable();
  }

  async supplierRefundQuote(operatorId: string, id: string) {
    this.assertRefundEnabled();
    const order = await this.db.flightBooking.findUniqueOrThrow({
      where: { id },
      include: { quote: true, cancellation: true },
    });
    const c = order.cancellation;
    if (
      !c ||
      order.status !== 'TICKETED' ||
      !order.pnr ||
      !order.supplierBookingId ||
      c.attemptedAt ||
      order.quote.supplierScope !== this.supplier.cacheScope ||
      !['quoted', 'requested'].includes(c.status)
    )
      throw conflict();
    const quote = await this.supplier.quoteTicketRefund!({
      ...flightLookupInput(order),
      pnr: order.pnr,
      bookingId: order.supplierBookingId,
    });
    if (
      !quote.reference ||
      quote.currency !== order.currency ||
      !amountSchema.safeParse(quote.creditAmount).success
    )
      throw conflict();
    return this.db.$transaction(async (tx) => {
      const fresh = await this.locked(tx, id);
      const current = fresh.cancellation;
      if (
        !current ||
        fresh.status !== 'TICKETED' ||
        current.attemptedAt ||
        !['requested', 'quoted'].includes(current.status) ||
        current.quoteId !== c.quoteId
      )
        throw conflict();
      if (
        current.refundQuoteId &&
        current.refundQuoteRef === quote.reference &&
        current.refundCredit === quote.creditAmount
      )
        return {
          id: current.refundQuoteId,
          creditAmount: quote.creditAmount,
          currency: quote.currency,
        };
      const refundQuoteId = randomUUID();
      await tx.flightCancellation.update({
        where: { bookingId: id },
        data: {
          refundQuoteId,
          refundQuoteRef: quote.reference,
          refundCredit: quote.creditAmount,
          ...(current.automatedRefund
            ? {
                status: 'requested',
                automatedRefund: false,
                quoteId: null,
                penaltyAmount: null,
                expiresAt: null,
                quoteReference: null,
              }
            : {}),
        },
      });
      await this.audit(tx, id, operatorId, 'supplier_refund_quoted');
      return { id: refundQuoteId, creditAmount: quote.creditAmount, currency: quote.currency };
    });
  }

  async submitRefund(id: string) {
    const order = await this.db.flightBooking.findUniqueOrThrow({
      where: { id },
      include: { quote: true, cancellation: true },
    });
    const c = order.cancellation;
    if (!c || !c.automatedRefund || c.status !== 'accepted' || c.operatorId || c.attemptedAt)
      return;
    if (
      order.status !== 'TICKETED' ||
      !order.pnr ||
      !order.supplierBookingId ||
      c.refundCredit === null ||
      !c.refundQuoteRef ||
      !canRequestFlightCancellation(order) ||
      order.quote.supplierScope !== this.supplier.cacheScope
    )
      throw conflict();
    this.assertRefundEnabled();
    const input = {
      ...flightLookupInput(order),
      pnr: order.pnr,
      bookingId: order.supplierBookingId,
    };
    const verified = await this.supplier.quoteTicketRefund!(input);
    const expired = !c.expiresAt || c.expiresAt <= new Date();
    const changed =
      verified.reference !== c.refundQuoteRef ||
      verified.currency !== order.currency ||
      verified.creditAmount !== c.refundCredit;
    if (changed || expired) {
      await this.db.flightCancellation.updateMany({
        where: { bookingId: id, status: 'accepted', quoteId: c.quoteId, attemptedAt: null },
        data: {
          status: 'requested',
          automatedRefund: false,
          quoteId: null,
          quoteReference: null,
          expiresAt: null,
          acceptedAt: null,
          penaltyAmount: null,
          refundQuoteId: null,
          refundQuoteRef: null,
          refundCredit: null,
        },
      });
      return;
    }
    // Claim and preserve consent before the single Task 2 refund. Process death or a lost response requires investigation of this attempt.
    const claim = await this.db.flightCancellation.updateMany({
      where: {
        bookingId: id,
        status: 'accepted',
        quoteId: c.quoteId,
        automatedRefund: true,
        operatorId: null,
        attemptedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { status: 'processing', attemptedAt: new Date() },
    });
    if (!claim.count) return;
    const receipt = await this.supplier.submitTicketRefund!(input, verified);
    await this.db.flightCancellation.updateMany({
      where: { bookingId: id, status: 'processing', quoteId: c.quoteId },
      data: {
        refundReceipt: {
          status: receipt.status,
          ...(receipt.creditNote ? { creditNote: receipt.creditNote } : {}),
          ...(receipt.currency ? { currency: receipt.currency } : {}),
          ...(receipt.creditAmount === undefined ? {} : { creditAmount: receipt.creditAmount }),
        },
      },
    });
  }

  private assertReleaseEnabled() {
    if (!this.supplier.releaseHold || !this.supplier.assertReleaseAvailable)
      throw new DomainError(
        'FLIGHT_RELEASE_UNAVAILABLE',
        'The supplier hold release operation is unavailable.',
        503,
      );
    this.supplier.assertReleaseAvailable();
  }

  async release(id: string) {
    const order = await this.db.flightBooking.findUniqueOrThrow({
      where: { id },
      include: { quote: true, cancellation: true },
    });
    const c = order.cancellation;
    if (!c || c.status !== 'accepted' || c.attemptedAt) return;
    if (
      order.status === 'TICKETED' ||
      order.quote.supplierScope !== this.supplier.cacheScope ||
      !canRequestFlightCancellation(order) ||
      !order.pnr ||
      !order.supplierBookingId
    )
      throw conflict();
    this.assertReleaseEnabled();
    const input = {
      ...flightLookupInput(order),
      pnr: order.pnr,
      bookingId: order.supplierBookingId,
    };
    const current = await this.supplier.getBooking(input);
    if (
      current.status !== 'held' ||
      current.pnr !== input.pnr ||
      current.bookingId !== input.bookingId
    )
      throw conflict();
    const claimed = await this.db.$transaction(async (tx) => {
      const locked = await this.locked(tx, id);
      if (
        !canRequestFlightCancellation(locked) ||
        locked.ticketAttemptedAt ||
        locked.status === 'TICKETED'
      )
        throw conflict();
      const changed = await tx.flightCancellation.updateMany({
        where: {
          bookingId: id,
          status: 'accepted',
          quoteId: c.quoteId,
          attemptedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { status: 'processing', attemptedAt: new Date() },
      });
      if (!changed.count) return false;
      await tx.outboxEvent.create({
        data: {
          kind: 'FLIGHT_RELEASE_CHECK',
          aggregateId: id,
          dedupeKey: 'flight-release-check:' + c.quoteId,
          availableAt: new Date(Date.now() + 6 * 60_000),
        },
      });
      return true;
    });
    if (!claimed) return;
    // Network failure leaves the sole mutation dispatch fenced; a different worker can only read.
    await this.supplier.releaseHold!(input);
    await this.reconcileRelease(id);
  }

  async reconcileRelease(id: string) {
    const order = await this.db.flightBooking.findUniqueOrThrow({
      where: { id },
      include: { quote: true, cancellation: true },
    });
    const c = order.cancellation;
    if (!c || c.status !== 'processing' || c.operatorId || !c.attemptedAt || c.finalReference)
      return;
    if (
      order.quote.supplierScope !== this.supplier.cacheScope ||
      !order.pnr ||
      !order.supplierBookingId ||
      order.ticketAttemptedAt
    )
      throw conflict();
    const found = await this.supplier.getBooking(flightLookupInput(order));
    if (
      found.status !== 'released' ||
      order.pnr !== found.pnr ||
      order.supplierBookingId !== found.bookingId
    )
      throw new DomainError(
        'FLIGHT_RELEASE_UNKNOWN',
        'The original hold release requires another supplier lookup.',
        503,
      );
    // GetBookingDetails confirms release but supplies no final penalty. A separately verified settlement is needed before a gateway refund.
    await this.db.flightCancellation.updateMany({
      where: {
        bookingId: id,
        status: 'processing',
        operatorId: null,
        finalReference: null,
        quoteId: c.quoteId,
      },
      data: { finalReference: 'verified-hold-release:' + found.bookingId },
    });
  }

  private audit(tx: Prisma.TransactionClient, bookingId: string, userId: string, action: string) {
    return tx.auditLog.create({
      data: {
        userId,
        action: 'flight.cancellation.' + action,
        metadata: { flightBookingId: bookingId },
      },
    });
  }
}
