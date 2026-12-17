import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import { Queue, Worker } from 'bullmq';
import type Redis from 'ioredis';
import { PinoLogger } from 'nestjs-pino';

import { DomainError } from '../common/errors/domain-error';
import type { Environment } from '../config/environment';
import { DatabaseService } from '../database/database.service';
import { RedisService } from '../infrastructure/redis/redis.service';
import { BookingCancellationService } from '../modules/bookings/booking-cancellation.service';
import { BookingFulfillmentService } from '../modules/bookings/booking-fulfillment.service';
import { FlightCancellationsService } from '../modules/flights/flight-cancellations.service';
import { FlightFulfillmentService } from '../modules/flights/flight-fulfillment.service';
import { LifecycleEmailService } from '../modules/notifications/lifecycle-email.service';
import { NotificationsService } from '../modules/notifications/notifications.service';
import { PaymentsService } from '../modules/payments/payments.service';

interface OutboxJob {
  eventId: string;
}

@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private queue?: Queue<OutboxJob>;
  private worker?: Worker<OutboxJob>;
  private workerConnection?: Redis;
  private interval?: NodeJS.Timeout;
  private publishing = false;
  private scanning = false;
  private scanInterval?: NodeJS.Timeout;

  constructor(
    private readonly config: ConfigService<Environment, true>,
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly fulfillment: BookingFulfillmentService,
    private readonly flightCancellations: FlightCancellationsService,
    private readonly flightFulfillment: FlightFulfillmentService,
    private readonly cancellation: BookingCancellationService,
    private readonly notifications: NotificationsService,
    private readonly lifecycle: LifecycleEmailService,
    private readonly payments: PaymentsService,
    private readonly logger: PinoLogger,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.config.get('JOBS_ENABLED', { infer: true })) return;
    this.queue = new Queue<OutboxJob>('hotel-workflow', { connection: this.redis.client });
    this.workerConnection = this.redis.client.duplicate({ maxRetriesPerRequest: null });
    this.worker = new Worker<OutboxJob>('hotel-workflow', (job) => this.process(job), {
      connection: this.workerConnection,
      concurrency: 4,
    });
    this.worker.on('error', () =>
      this.logger.error({ operation: 'workflow-worker' }, 'Workflow worker unavailable'),
    );
    this.worker.on('failed', (job) =>
      this.logger.warn(
        { operation: 'workflow-job', jobId: job?.id },
        'Workflow job deferred; inspect durable outbox',
      ),
    );
    this.interval = setInterval(() => {
      void this.publishPending();
    }, 5_000);
    this.interval.unref();
    this.scanInterval = setInterval(() => void this.scanCheckouts(), 60_000);
    this.scanInterval.unref();
    void this.scanCheckouts();
    await this.publishPending();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.scanInterval) clearInterval(this.scanInterval);
    if (this.interval) clearInterval(this.interval);
    await this.worker?.close();
    await this.queue?.close();
    this.workerConnection?.disconnect();
  }

  private async scanCheckouts() {
    if (this.scanning) return;
    this.scanning = true;
    try {
      await this.lifecycle.scan();
    } catch {
      this.logger.error({ operation: 'checkout-email-scan' }, 'Checkout email scan deferred');
    } finally {
      this.scanning = false;
    }
  }

  private async publishPending(): Promise<void> {
    if (this.publishing || !this.queue) return;
    this.publishing = true;
    try {
      const events = await this.database.outboxEvent.findMany({
        where: { completedAt: null, availableAt: { lte: new Date() }, attempts: { lt: 8 } },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });
      for (const event of events) {
        await this.queue.add(
          event.kind,
          { eventId: event.id },
          {
            jobId: event.id,
            attempts: 1,
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
      }
    } catch {
      this.logger.error(
        { operation: 'outbox-publish' },
        'Pending workflow events remain in the database for retry',
      );
    } finally {
      this.publishing = false;
    }
  }

  private async process(job: Job<OutboxJob>): Promise<void> {
    const event = await this.database.outboxEvent.findUniqueOrThrow({
      where: { id: job.data.eventId },
    });
    if (event.completedAt || event.availableAt > new Date() || event.attempts >= 8) return;
    try {
      switch (event.kind) {
        case 'ENQUIRY_RECEIVED_EMAIL':
        case 'ENQUIRY_ANSWERED_EMAIL':
        case 'HOTEL_REMINDER_EMAIL':
        case 'FLIGHT_REMINDER_EMAIL':
        case 'PACKAGE_REMINDER_EMAIL':
        case 'PACKAGE_EXPIRY_EMAIL':
        case 'HOTEL_CANCELLATION_QUOTE_EMAIL':
        case 'FLIGHT_CANCELLATION_QUOTE_EMAIL':
        case 'PAYMENT_FAILED_EMAIL':
        case 'HOTEL_CHECKOUT_EMAIL':
        case 'FLIGHT_CHECKOUT_EMAIL':
        case 'DEAL_EMAIL':
          await this.lifecycle.send(event);
          break;
        case 'FLIGHT_FULFILLMENT':
          await this.flightFulfillment.fulfill(event.aggregateId);
          break;
        case 'FLIGHT_TICKET_REFUND':
          await this.flightCancellations.submitRefund(event.aggregateId);
          break;
        case 'FLIGHT_RELEASE':
          await this.flightCancellations.release(event.aggregateId);
          break;
        case 'FLIGHT_RELEASE_CHECK':
          await this.flightCancellations.reconcileRelease(event.aggregateId);
          break;
        case 'FLIGHT_STATUS_CHECK':
          await this.flightFulfillment.reconcile(event.aggregateId);
          break;
        case 'BOOKING_FULFILLMENT':
          await this.fulfillment.fulfill(event.aggregateId);
          break;
        case 'BOOKING_STATUS_CHECK':
          await this.fulfillment.reconcile(event.aggregateId);
          break;
        case 'PACKAGE_PAYMENT_EMAIL':
          await this.notifications.sendPackage(event.aggregateId);
          break;
        case 'PACKAGE_REFUND_EMAIL':
          await this.notifications.sendPackage(
            event.aggregateId,
            event.dedupeKey.slice('package-refund-email:'.length),
          );
          break;
        case 'FLIGHT_PAYMENT_EMAIL':
          await this.notifications.sendFlight(event.aggregateId, 'receipt');
          break;
        case 'FLIGHT_CANCELLATION_EMAIL':
          await this.notifications.sendFlight(event.aggregateId, 'cancellation');
          break;
        case 'FLIGHT_TICKET_EMAIL':
          await this.notifications.sendFlight(event.aggregateId, 'ticket');
          break;
        case 'FLIGHT_REFUND_EMAIL':
          await this.notifications.sendFlight(
            event.aggregateId,
            'refund',
            event.dedupeKey.slice('flight-refund-email:'.length),
          );
          break;
        case 'BOOKING_CONFIRMATION_EMAIL':
          await this.notifications.sendBookingConfirmation(event.aggregateId);
          break;
        case 'PACKAGE_DOCUMENT_EMAIL':
          await this.notifications.sendPackageDocument(event.aggregateId);
          break;
        case 'PACKAGE_OFFER_EMAIL':
          await this.notifications.sendPackageUpdate(event.aggregateId, 'offer');
          break;
        case 'PACKAGE_REQUEST_EMAIL':
          await this.notifications.sendPackageUpdate(event.aggregateId, 'request');
          break;
        case 'PACKAGE_OUTCOME_EMAIL':
          await this.notifications.sendPackageUpdate(event.aggregateId, 'outcome');
          break;
        case 'BOOKING_REQUEST_REPLY_EMAIL':
          await this.notifications.sendBookingRequestReply(event.aggregateId);
          break;
        case 'PAYMENT_RECEIPT_EMAIL':
          await this.notifications.sendPaymentReceipt(event.aggregateId);
          break;
        case 'REFUND_STATUS_EMAIL':
          await this.notifications.sendRefundStatus(
            event.aggregateId,
            event.dedupeKey.startsWith('refund-status:')
              ? event.dedupeKey.slice('refund-status:'.length)
              : undefined,
          );
          break;
        case 'BOOKING_CANCELLATION_EMAIL':
          await this.notifications.sendCancellation(event.aggregateId);
          break;
        case 'BOOKING_CANCELLATION':
          await this.cancellation.process(event.aggregateId);
          break;
        case 'FLIGHT_CHECKOUT_EXPIRY':
          await this.payments.expireFlightCheckout(event.aggregateId);
          break;
        case 'PAYMENT_RECONCILIATION':
          await this.payments.reconcile(
            event.aggregateId,
            event.dedupeKey.startsWith('payment-notification:'),
          );
          break;
        case 'REFUND_PROCESSING':
          await this.payments.processRefund(event.aggregateId);
          break;
        default:
          throw new DomainError(
            'UNSUPPORTED_JOB',
            'The worker must be updated for this operation.',
            503,
          );
      }
      await this.database.outboxEvent.update({
        where: { id: event.id },
        data: { completedAt: new Date(), lastError: null },
      });
    } catch (error) {
      const code = error instanceof DomainError ? error.code : 'JOB_FAILED';
      await this.database.outboxEvent.update({
        where: { id: event.id },
        data: {
          attempts: { increment: 1 },
          lastError: code,
          availableAt: new Date(Date.now() + Math.min(3_600_000, 30_000 * 2 ** event.attempts)),
        },
      });
      // Store/log codes only. Provider exception messages can contain credentials or PII.
      throw new Error(code);
    }
  }
}
