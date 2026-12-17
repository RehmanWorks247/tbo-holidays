import { isDeepStrictEqual } from 'node:util';

import {
  flightContactSchema,
  flightSearchRequestSchema,
  flightServiceOptionSchema,
  flightTravellerSchema,
} from '@hotel/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FlightBooking, FlightQuote } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { scheduleReminder } from '../notifications/email-schedule';
import { PricingService } from '../pricing/pricing.service';
import { verifiedTickets } from './flight-documents';
import { flightLookupInput } from './flight-lookup';
import {
  FLIGHT_SUPPLIER,
  type FlightDispatchReceipt,
  type FlightSupplier,
  type SupplierFlightReview,
} from './flight-supplier';

type Order = FlightBooking & { quote: FlightQuote };

function selectedServices(value: unknown) {
  return flightServiceOptionSchema
    .array()
    .parse(value)
    .filter((s) => s.selectedPassengers?.length)
    .map((s) => ({
      ...s,
      selectedPassengers: [...(s.selectedPassengers ?? [])].sort((a, b) => a - b),
    }))
    .sort((a, b) => (a.id ?? '').localeCompare(b.id ?? ''));
}

@Injectable()
export class FlightFulfillmentService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(FLIGHT_SUPPLIER) private readonly supplier: FlightSupplier,
    private readonly pricing: PricingService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  private load(id: string) {
    return this.db.flightBooking.findUniqueOrThrow({ where: { id }, include: { quote: true } });
  }

  async fulfill(id: string): Promise<void> {
    const order = await this.load(id);
    if (
      order.paymentStatus !== 'PAYMENT_SUCCEEDED' ||
      !['AWAITING_FULFILLMENT', 'HELD'].includes(order.status)
    )
      return;
    this.assertScope(order);
    const criteria = flightSearchRequestSchema.parse(order.quote.criteria);
    const travellers = flightTravellerSchema.array().parse(order.travellers);
    const contact = flightContactSchema.parse(order.contact);
    // A paid GDS hold is independently identified before its separate ticket dispatch.
    const hold =
      order.status === 'HELD' && order.pnr && order.supplierBookingId
        ? { pnr: order.pnr, bookingId: order.supplierBookingId }
        : undefined;
    if (order.status === 'HELD' && !hold)
      throw new DomainError(
        'FLIGHT_HOLD_UNVERIFIED',
        'The flight reservation requires review.',
        503,
      );
    const deadline =
      order.createdAt.getTime() +
      this.config.get('MAX_PAYMENT_FULFILLMENT_SECONDS', { infer: true }) * 1000;
    const operation = order.quote.isLcc || hold ? 'ticket' : 'book';
    let send: () => Promise<FlightDispatchReceipt>;
    let review: SupplierFlightReview;
    try {
      if (Date.now() >= deadline) throw new Error();
      const reference = order.supplierReference ?? order.quote.supplierReference;
      review =
        hold && this.supplier.reviewHeld
          ? await this.supplier.reviewHeld(reference, criteria)
          : await this.supplier.review(reference, criteria);
      if (!this.matchesAccepted(order, review) || Date.now() >= deadline) throw new Error();
      const input = {
        clientReference: id,
        review,
        criteria,
        travellers,
        contact,
        ...(hold ? { hold } : {}),
      };
      send = this.supplier.prepareDispatch
        ? await this.supplier.prepareDispatch(input, operation)
        : () => this.supplier.dispatch(input, operation);
      if (Date.now() >= deadline) throw new Error();
    } catch {
      await this.preDispatchFailure(order);
      return;
    }
    const stage = operation === 'ticket' ? 'TICKETING' : 'BOOKING';
    const claimed = await this.db.$transaction(async (tx) => {
      const changed = await tx.flightBooking.updateMany({
        where: {
          id,
          version: order.version,
          status: order.status,
          paymentStatus: 'PAYMENT_SUCCEEDED',
          cancellation: { is: null },
          ...(operation === 'ticket' ? { ticketAttemptedAt: null } : { bookAttemptedAt: null }),
        },
        data: {
          status: stage,
          version: { increment: 1 },
          supplierReference: review.reference,
          ...(operation === 'ticket'
            ? { ticketAttemptedAt: new Date() }
            : { bookAttemptedAt: new Date() }),
        },
      });
      if (!changed.count) return false;
      // A crash after this commit can only lead to a lookup, including a crash before the network send.
      await tx.outboxEvent.create({
        data: {
          kind: 'FLIGHT_STATUS_CHECK',
          aggregateId: id,
          dedupeKey: 'flight-check:' + operation + ':' + id,
          availableAt: new Date(Date.now() + 6 * 60_000),
        },
      });
      return true;
    });
    if (!claimed) return;
    try {
      const receipt = await send();
      // A Book/Ticket receipt is a lookup hint. Only an independent detail read can release a ticket.
      if (
        (!order.pnr || order.pnr === receipt.pnr) &&
        (!order.supplierBookingId || order.supplierBookingId === receipt.bookingId)
      ) {
        await this.db.flightBooking.updateMany({
          where: { id, status: stage, version: order.version + 1 },
          data: {
            ...(receipt.pnr ? { pnr: receipt.pnr } : {}),
            ...(receipt.bookingId ? { supplierBookingId: receipt.bookingId } : {}),
          },
        });
      }
    } catch {
      await this.db.flightBooking.updateMany({
        where: { id, status: stage },
        data: { failureCode: 'FLIGHT_DISPATCH_UNKNOWN' },
      });
      return;
    }
    await this.reconcile(id);
  }

  private assertScope(order: Order) {
    if (
      !this.config.get('TBO_AIR_READS_ENABLED', { infer: true }) ||
      order.quote.supplierScope !== this.supplier.cacheScope
    )
      throw new DomainError(
        'FLIGHT_SUPPLIER_MISMATCH',
        'The original flight supplier account is required.',
        503,
      );
  }

  private matchesAccepted(order: Order, review: SupplierFlightReview) {
    const q = order.quote;
    return (
      this.config.get('TBO_AIR_BOOKINGS_ENABLED', { infer: true }) &&
      q.bookingSupported &&
      review.bookingSupported &&
      q.reconciliationReference === review.reconciliationReference &&
      q.isLcc === review.isLcc &&
      q.refundable === review.refundable &&
      q.passportRequired === review.passportRequired &&
      isDeepStrictEqual(q.itinerary, review.segments) &&
      isDeepStrictEqual(q.pricingSnapshot, this.pricing.calculateBookingTotal(review.price)) &&
      isDeepStrictEqual(q.fareRules, review.rules) &&
      isDeepStrictEqual(selectedServices(q.services), selectedServices(review.services))
    );
  }

  private async preDispatchFailure(order: Order) {
    if (order.bookAttemptedAt || order.ticketAttemptedAt) {
      // A held or ambiguous reservation can incur a penalty. It requires an operator decision.
      await this.db.flightBooking.updateMany({
        where: { id: order.id, version: order.version, status: 'HELD', cancellation: { is: null } },
        data: {
          status: 'REVIEW_REQUIRED',
          failureCode: 'FLIGHT_HELD_FARE_REVIEW',
          version: { increment: 1 },
        },
      });
      return;
    }
    await this.db.$transaction(async (tx) => {
      const changed = await tx.flightBooking.updateMany({
        where: {
          id: order.id,
          version: order.version,
          status: 'AWAITING_FULFILLMENT',
          paymentStatus: 'PAYMENT_SUCCEEDED',
          bookAttemptedAt: null,
          ticketAttemptedAt: null,
        },
        data: {
          status: 'FAILED',
          paymentStatus: 'REFUND_PENDING',
          failureCode: 'FLIGHT_RECHECK_FAILED',
          version: { increment: 1 },
        },
      });
      if (!changed.count) return;
      const payment = await tx.payment.findUniqueOrThrow({ where: { flightBookingId: order.id } });
      const refund = await tx.refund.create({
        data: {
          flightBookingId: order.id,
          paymentId: payment.id,
          idempotencyKey: 'flight-recheck-refund:' + order.id,
          amount: payment.amount,
          currency: payment.currency,
          reason: 'FLIGHT_RECHECK_FAILED',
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
    });
  }

  async reconcile(id: string): Promise<void> {
    const order = await this.load(id);
    if (
      order.paymentStatus !== 'PAYMENT_SUCCEEDED' ||
      !['BOOKING', 'TICKETING'].includes(order.status)
    )
      return;
    this.assertScope(order);
    const input = flightLookupInput(order);
    const found = await this.supplier.getBooking(input);
    const tickets =
      found.status === 'ticketed' ? verifiedTickets(found.tickets, input.travellerCount) : null;
    if (
      !found.pnr ||
      !found.bookingId ||
      (found.status !== 'ticketed' && found.status !== 'held') ||
      (found.status === 'ticketed' && !tickets) ||
      (order.ticketAttemptedAt && found.status !== 'ticketed') ||
      (order.pnr && order.pnr !== found.pnr) ||
      (order.supplierBookingId && order.supplierBookingId !== found.bookingId)
    )
      throw new DomainError(
        'FLIGHT_OUTCOME_UNKNOWN',
        'The flight supplier outcome requires another lookup.',
        503,
      );
    const next = found.status === 'ticketed' ? 'TICKETED' : 'HELD';
    await this.db.$transaction(async (tx) => {
      const changed = await tx.flightBooking.updateMany({
        where: {
          id,
          version: order.version,
          status: order.status,
          paymentStatus: 'PAYMENT_SUCCEEDED',
        },
        data: {
          status: next,
          ...(tickets ? { tickets } : {}),
          pnr: found.pnr,
          supplierBookingId: found.bookingId,
          version: { increment: 1 },
          failureCode: null,
        },
      });
      if (!changed.count) return;
      if (next === 'HELD')
        await tx.outboxEvent.create({
          data: { kind: 'FLIGHT_FULFILLMENT', aggregateId: id, dedupeKey: 'flight-ticket:' + id },
        });
      else {
        await tx.outboxEvent.create({
          data: {
            kind: 'FLIGHT_TICKET_EMAIL',
            aggregateId: id,
            dedupeKey: 'flight-ticket-email:' + id,
          },
        });
        const departure = flightSearchRequestSchema.parse(order.quote.criteria).departureDate;
        await scheduleReminder(tx, 'FLIGHT_REMINDER_EMAIL', id, new Date(departure));
      }
    });
  }
}
