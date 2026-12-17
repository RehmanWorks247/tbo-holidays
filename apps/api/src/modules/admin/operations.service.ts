import {
  flightSupplierRefundReceiptSchema,
  supplierSettlementReportSchema,
} from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { assertMinorAmount } from '../pricing/currency.service';

const settlementPageSize = 25;

@Injectable()
export class OperationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly config?: ConfigService<Environment, true>,
  ) {}
  async overview(settlementPage = 1, actorId?: string, emailPage = 1) {
    const [
      outbox,
      cancellations,
      pendingOutbox,
      exhaustedOutbox,
      reconciliation,
      refunds,
      reviews,
      flightReviews,
      flightCancellations,
      deliveryIssues,
    ] = await Promise.all([
      this.database.outboxEvent.findMany({
        where: { completedAt: null },
        orderBy: [{ attempts: 'desc' }, { createdAt: 'asc' }],
        take: 100,
      }),
      this.database.bookingCancellation.findMany({
        where: { status: { in: ['requested', 'review', 'processing'] } },
        include: {
          booking: { select: { id: true, hotelName: true, currency: true, totalAmount: true } },
        },
        orderBy: { requestedAt: 'asc' },
        take: 100,
      }),
      this.database.outboxEvent.count({ where: { completedAt: null } }),
      this.database.outboxEvent.count({ where: { completedAt: null, attempts: { gte: 8 } } }),
      this.database.booking.count({ where: { bookingStatus: 'RECONCILIATION_REQUIRED' } }),
      this.database.refund.count({
        where: { status: { in: ['PENDING', 'PROCESSING', 'FAILED'] } },
      }),
      this.database.booking.findMany({
        where: {
          bookingStatus: 'RECONCILIATION_REQUIRED',
          failureCode: 'SUPPLIER_SETTLEMENT_REVIEW',
        },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        skip: (settlementPage - 1) * settlementPageSize,
        take: settlementPageSize + 1,
        select: {
          id: true,
          hotelName: true,
          confirmationNumber: true,
          supplierBookingId: true,
          currency: true,
          baseAmount: true,
          taxAmount: true,
          feeAmount: true,
          auditLogs: {
            where: { action: 'booking.supplier.settlement_review' },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: { metadata: true },
          },
        },
      }),
      this.database.flightBooking.findMany({
        where: { status: { in: ['BOOKING', 'HELD', 'TICKETING', 'REVIEW_REQUIRED'] } },
        select: {
          id: true,
          status: true,
          paymentStatus: true,
          currency: true,
          totalAmount: true,
          failureCode: true,
          updatedAt: true,
        },
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: 100,
      }),
      this.database.flightCancellation.findMany({
        where: { status: { not: 'cancelled' } },
        orderBy: { requestedAt: 'asc' },
        take: 100,
        include: {
          booking: { select: { pnr: true, currency: true, totalAmount: true, status: true } },
        },
      }),
      this.database.notificationDelivery.findMany({
        where: {
          status: { in: ['unknown', 'delayed', 'failed', 'bounced', 'suppressed', 'complained'] },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (emailPage - 1) * settlementPageSize,
        take: settlementPageSize + 1,
        select: {
          id: true,
          bookingId: true,
          flightBookingId: true,
          packageOfferId: true,
          userId: true,
          kind: true,
          status: true,
          createdAt: true,
          lastEventAt: true,
          attemptedAt: true,
        },
      }),
    ]);
    return {
      emailMode:
        this.config?.get('EMAIL_PROVIDER', { infer: true }) !== 'resend'
          ? 'disabled'
          : this.config.get('EMAIL_FROM', { infer: true })?.toLowerCase() ===
              'onboarding@resend.dev'
            ? 'simulated'
            : 'live',
      emailDeliveryIssues: {
        page: emailPage,
        hasMore: deliveryIssues.length > settlementPageSize,
        items: deliveryIssues.slice(0, settlementPageSize).map((issue) => ({
          id: issue.id,
          bookingId:
            issue.packageOfferId ?? issue.flightBookingId ?? issue.bookingId ?? issue.userId!,
          product: issue.userId
            ? 'account'
            : issue.packageOfferId
              ? 'package'
              : issue.flightBookingId
                ? 'flight'
                : 'hotel',
          kind: issue.kind,
          status: issue.status,
          updatedAt: (issue.lastEventAt ?? issue.attemptedAt ?? issue.createdAt).toISOString(),
        })),
      },
      flightCancellations: flightCancellations.map((c) => {
        const held = c.booking.status !== 'TICKETED';
        const expired = !!c.expiresAt && c.expiresAt <= new Date();
        const receipt = c.refundReceipt
          ? flightSupplierRefundReceiptSchema.parse(c.refundReceipt)
          : undefined;
        const conflictingReceipt =
          receipt?.status === 'mismatch' ||
          (receipt?.creditAmount !== undefined && receipt.creditAmount !== c.refundCredit) ||
          (receipt?.currency !== undefined && receipt.currency !== c.booking.currency);
        return {
          id: c.bookingId,
          status: c.status === 'accepted' && !c.attemptedAt && expired ? 'requested' : c.status,
          totalAmount: c.booking.totalAmount,
          currency: c.booking.currency,
          pnr: c.booking.pnr ?? undefined,
          quoteId: c.quoteId ?? undefined,
          penaltyAmount: c.penaltyAmount ?? undefined,
          held,
          supplierReceipt: receipt,
          supplierRefundAvailable:
            !held &&
            !!this.config?.get('TBO_AIR_REFUNDS_ENABLED', { infer: true }) &&
            !c.attemptedAt &&
            ['requested', 'quoted'].includes(c.status),
          supplierRefundQuote:
            c.refundQuoteId && c.refundCredit !== null
              ? { id: c.refundQuoteId, currency: c.booking.currency, creditAmount: c.refundCredit }
              : undefined,
          automatedRefund: c.automatedRefund,
          settlementOnly: held || c.automatedRefund,
          canClaim:
            (c.automatedRefund &&
              c.status === 'processing' &&
              !c.operatorId &&
              !!c.attemptedAt &&
              (!!c.refundReceipt || c.attemptedAt.getTime() + 6 * 60_000 < Date.now())) ||
            (!c.automatedRefund && !held && c.status === 'accepted' && !expired) ||
            (held && c.status === 'processing' && !!c.finalReference && !c.operatorId),
          canConfirm:
            !conflictingReceipt &&
            c.status === 'processing' &&
            !!actorId &&
            c.operatorId === actorId,
        };
      }),
      flightReviews: flightReviews.map((row) => ({
        ...row,
        updatedAt: row.updatedAt.toISOString(),
      })),
      outbox: outbox.map((e) => ({
        id: e.id,
        kind: e.kind,
        attempts: e.attempts,
        lastError: e.lastError,
        availableAt: e.availableAt.toISOString(),
        createdAt: e.createdAt.toISOString(),
      })),
      cancellations: cancellations.map((c) => ({
        bookingId: c.bookingId,
        hotelName: c.booking.hotelName,
        currency: c.booking.currency,
        totalAmount: c.booking.totalAmount,
        status: c.status,
      })),
      counts: { pendingOutbox, exhaustedOutbox, reconciliation, refunds },
      settlementReviews: {
        page: settlementPage,
        hasMore: reviews.length > settlementPageSize,
        items: reviews.slice(0, settlementPageSize).map((booking) => {
          const quotedAmount = booking.baseAmount + booking.taxAmount + booking.feeAmount;
          assertMinorAmount(quotedAmount);
          const report = supplierSettlementReportSchema.safeParse(booking.auditLogs[0]?.metadata);
          return {
            bookingId: booking.id,
            hotelName: booking.hotelName,
            confirmationReference: booking.confirmationNumber ?? booking.supplierBookingId,
            quotedCurrency: booking.currency,
            quotedAmount,
            report: report.success ? report.data : null,
          };
        }),
      },
    };
  }
  async retry(userId: string, id: string) {
    await this.database.$transaction(async (tx) => {
      const event = await tx.outboxEvent.findUnique({ where: { id } });
      if (
        event &&
        event.kind.endsWith('_EMAIL') &&
        event.attempts === 0 &&
        event.availableAt > new Date()
      )
        throw new DomainError('WORK_NOT_DUE', 'This work is scheduled for later.', 409);
      if (!event || event.completedAt)
        throw new DomainError('WORK_NOT_PENDING', 'This work is not pending.', 409);
      // Handlers retain their dispatch fences; retry never deletes financial reservations.
      await tx.outboxEvent.update({
        where: { id },
        data: { attempts: 0, availableAt: new Date(), lastError: null },
      });
      await tx.auditLog.create({
        data: {
          userId,
          action: 'operations.work.retried',
          metadata: { eventId: id, kind: event.kind },
        },
      });
    });
    return { scheduled: true };
  }
}
