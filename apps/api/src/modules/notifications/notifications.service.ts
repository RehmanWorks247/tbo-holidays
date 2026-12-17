import { flightContactSchema, flightSegmentsSchema, formatMinorAmount } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { verifiedClerkEmail } from '../auth/verified-clerk-email';
import {
  acceptedRoomSnapshotSchema,
  customerSnapshotSchema,
  hotelDocumentEnvironment,
} from '../bookings/booking-snapshots';
import { recipientHash } from './email-preferences.service';
import { bookingEmail, escapeHtml, type NotificationKind } from './notification-template';
import {
  type EmailPayload,
  emailPayloadSchema,
  ResendEmailProvider,
} from './resend-email.provider';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService<Environment, true>,
    private readonly provider: ResendEmailProvider,
  ) {}

  async sendBookingConfirmation(bookingId: string): Promise<void> {
    await this.send(bookingId, 'confirmation');
  }
  async sendPaymentReceipt(bookingId: string): Promise<void> {
    await this.send(bookingId, 'payment-receipt');
  }
  async sendRefundStatus(bookingId: string, refundId?: string): Promise<void> {
    await this.send(bookingId, 'refund', refundId);
  }
  async sendCancellation(bookingId: string): Promise<void> {
    await this.send(bookingId, 'cancellation');
  }

  async sendPackageDocument(id: string) {
    const row = await this.database.packageDocument.findUniqueOrThrow({
      where: { id },
      select: {
        withdrawnAt: true,
        packageOffer: {
          select: {
            id: true,
            supplierEnvironment: true,
            contactEmail: true,
          },
        },
      },
    });
    if (row.withdrawnAt) return;
    this.provider.assertConfigured();
    const offer = row.packageOffer;
    const url = this.config.get('WEB_ORIGIN', { infer: true }) + '/account/packages/' + offer.id;
    const subject =
      (offer.supplierEnvironment === 'staging' ? 'Staging · ' : '') +
      'Your package travel document is ready';
    const message = 'Sign in to your package booking to download your document.';
    const payload = emailPayloadSchema.parse({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: [offer.contactEmail],
      subject,
      text: message + '\n' + url,
      html:
        '<p>' + message + '</p><p><a href="' + escapeHtml(url) + '">View package documents</a></p>',
    });
    await this.deliver(
      { packageOfferId: offer.id },
      'package-document',
      'package-document:' + id,
      payload,
    );
  }

  async sendPackageUpdate(id: string, kind: 'offer' | 'request' | 'outcome') {
    const row = await this.database.tboPackageOffer.findUniqueOrThrow({
      where: { id },
      select: {
        status: true,
        expiresAt: true,
        contactEmail: true,
        customerReference: true,
        supplierEnvironment: true,
        enquiry: { select: { user: { select: { clerkId: true } } } },
      },
    });
    // An expired or superseded quote must not invite a traveller to act.
    if (kind === 'offer' && (row.status !== 'offered' || row.expiresAt <= new Date())) return;
    if (kind === 'request' && row.status !== 'requested') return;
    if (kind === 'outcome' && row.status !== 'confirmed' && row.status !== 'unavailable')
      throw new DomainError(
        'PACKAGE_OUTCOME_UNAVAILABLE',
        'The booking has no supplier outcome yet.',
        409,
      );
    this.provider.assertConfigured();
    const recipient =
      kind === 'offer'
        ? await verifiedClerkEmail(
            row.enquiry.user.clerkId,
            this.config.get('CLERK_SECRET_KEY', { infer: true }),
          )
        : row.contactEmail;
    const update = kind === 'outcome' ? row.status : kind;
    let subject: string;
    let message: string;
    switch (update) {
      case 'offer':
        subject = 'Your package quote is ready';
        message =
          'Sign in to see the price, inclusions, terms and expiry before requesting a booking.';
        break;
      case 'request':
        subject = 'We received your package booking request';
        message =
          'The supplier’s decision comes in a separate email. Sign in to check the latest status of your request.';
        break;
      case 'confirmed':
        subject = 'Your package booking is confirmed';
        message =
          'Sign in to view your confirmed package and travel documents as they become available.';
        break;
      default:
        subject = 'Your requested package is unavailable';
        message = 'Sign in to see the travel team’s update to your package request.';
    }
    const details = [message];
    if (update === 'confirmed') details.push('Booking reference: ' + (row.customerReference ?? id));
    const staging = row.supplierEnvironment === 'staging';
    const brand = staging ? 'Supplier test package' : 'Best Holidays';
    const url = this.config.get('WEB_ORIGIN', { infer: true }) + '/account/packages/' + id;
    const payload = emailPayloadSchema.parse({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: [recipient],
      subject: staging ? 'Staging · ' + subject : subject,
      text: [brand, subject, ...details, url].join('\n'),
      html: `<p>${brand}</p><h1>${subject}</h1>${details.map((line) => '<p>' + escapeHtml(line) + '</p>').join('')}<p><a href="${escapeHtml(url)}">View your package</a></p>`,
    });
    await this.deliver(
      { packageOfferId: id },
      'package-' + kind,
      'package-' + kind + ':' + id,
      payload,
    );
  }

  async sendBookingRequestReply(id: string): Promise<void> {
    this.provider.assertConfigured();
    const request = await this.database.bookingRequest.findUnique({
      where: { id },
      select: {
        answeredAt: true,
        packageOffer: { select: { id: true, contactEmail: true, supplierEnvironment: true } },
        hotel: {
          select: {
            id: true,
            supplier: true,
            customerSnapshot: true,
            quote: { select: { supplierMetadata: true } },
          },
        },
        flight: {
          select: { id: true, contact: true, quote: { select: { supplierEnvironment: true } } },
        },
      },
    });
    if (!request?.answeredAt || (!request.hotel && !request.flight && !request.packageOffer))
      throw new DomainError(
        'BOOKING_REPLY_UNAVAILABLE',
        'An answered booking request is required.',
        409,
      );
    const { hotel, flight, packageOffer } = request;
    const hotelContact = hotel
      ? customerSnapshotSchema.safeParse(hotel.customerSnapshot).data
      : undefined;
    const flightContact = flight ? flightContactSchema.safeParse(flight.contact).data : undefined;
    const email = hotelContact?.email ?? flightContact?.email ?? packageOffer?.contactEmail;
    if (!email)
      throw new DomainError(
        'BOOKING_CONTACT_UNAVAILABLE',
        'The booking contact is unavailable.',
        409,
      );
    const staging = hotel
      ? hotelDocumentEnvironment(
          hotel.supplier,
          hotel.quote.supplierMetadata,
          this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
        ) === 'staging'
      : (flight?.quote.supplierEnvironment ?? packageOffer?.supplierEnvironment) !== 'production';
    const path = packageOffer
      ? '/account/packages/' + packageOffer.id
      : hotel
        ? '/booking/' + hotel.id
        : '/account/flights/' + flight!.id;
    const url = this.config.get('WEB_ORIGIN', { infer: true }) + path;
    const subject = 'You have a reply about your booking';
    const text = 'Sign in to your booking to read the travel team’s reply.';
    const payload = emailPayloadSchema.parse({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: [email],
      subject: staging ? 'Staging · ' + subject : subject,
      text: [staging ? 'Supplier test booking' : 'Best Holidays', text, url].join('\n'),
      html: `<p>${staging ? 'Supplier test booking' : 'Best Holidays'}</p><p>${text}</p><p><a href="${escapeHtml(url)}">View your booking</a></p>`,
    });
    await this.deliver(
      packageOffer
        ? { packageOfferId: packageOffer.id }
        : hotel
          ? { bookingId: hotel.id }
          : { flightBookingId: flight!.id },
      'booking-request-reply',
      'booking-request-reply:' + id,
      payload,
    );
  }

  private async send(bookingId: string, kind: NotificationKind, refundId?: string): Promise<void> {
    this.provider.assertConfigured();
    const booking = await this.database.booking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        quote: { select: { supplierMetadata: true } },
        rooms: { orderBy: { roomIndex: 'asc' } },
        refunds: { where: { status: 'SUCCEEDED' }, orderBy: { createdAt: 'desc' } },
      },
    });
    if (kind === 'confirmation' && booking.bookingStatus !== 'BOOKING_CONFIRMED') {
      if (booking.bookingStatus === 'BOOKING_CANCELLED') return;
      throw new DomainError(
        'BOOKING_NOT_CONFIRMED',
        'Hotel confirmation is not available yet.',
        409,
      );
    }
    if (kind === 'cancellation' && booking.bookingStatus !== 'BOOKING_CANCELLED')
      throw new DomainError('BOOKING_NOT_CANCELLED', 'Hotel cancellation is not confirmed.', 409);
    if (
      kind === 'payment-receipt' &&
      !['PAYMENT_SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'].includes(booking.paymentStatus)
    )
      throw new DomainError('PAYMENT_NOT_RECEIVED', 'Payment receipt is not available yet.', 409);
    const refund =
      kind === 'refund'
        ? refundId
          ? booking.refunds.find((item) => item.id === refundId)
          : booking.refunds[0]
        : undefined;
    if (kind === 'refund' && !refund)
      throw new DomainError('REFUND_NOT_COMPLETED', 'A completed refund is required.', 409);
    const contact = customerSnapshotSchema.parse(booking.customerSnapshot);
    const roomNames = acceptedRoomSnapshotSchema.parse(booking.policySnapshot).terms?.roomNames;
    const payload = emailPayloadSchema.parse({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: [contact.email],
      ...bookingEmail({
        kind,
        bookingId,
        hotelName: booking.hotelName,
        staging:
          hotelDocumentEnvironment(
            booking.supplier,
            booking.quote.supplierMetadata,
            this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
          ) === 'staging',
        checkIn: booking.checkIn.toISOString().slice(0, 10),
        checkOut: booking.checkOut.toISOString().slice(0, 10),
        amount: refund?.amount ?? booking.totalAmount,
        currency: booking.currency,
        confirmationNumber: booking.confirmationNumber,
        roomNames: booking.rooms.map((room) => roomNames?.[room.roomIndex] ?? room.roomName),
        policySnapshot: booking.policySnapshot,
        webOrigin: this.config.get('WEB_ORIGIN', { infer: true }),
      }),
    });
    const dedupeKey = `${kind}:${refund?.id ?? bookingId}`;
    await this.deliver({ bookingId }, kind, dedupeKey, payload);
  }

  async sendFlight(
    bookingId: string,
    kind: 'receipt' | 'ticket' | 'refund' | 'cancellation',
    refundId?: string,
  ): Promise<void> {
    this.provider.assertConfigured();
    const booking = await this.database.flightBooking.findUniqueOrThrow({
      where: { id: bookingId },
      include: {
        quote: { select: { itinerary: true, supplierEnvironment: true } },
        cancellation: { select: { status: true, penaltyAmount: true, refundAmount: true } },
      },
    });
    if (kind === 'ticket' && booking.status === 'CANCELLED') return;
    if (
      kind === 'cancellation' &&
      (booking.status !== 'CANCELLED' || booking.cancellation?.status !== 'cancelled')
    )
      throw new DomainError(
        'FLIGHT_NOT_CANCELLED',
        'Flight cancellation is awaiting confirmation.',
        409,
      );
    if (kind === 'ticket' && booking.status !== 'TICKETED')
      throw new DomainError('FLIGHT_NOT_TICKETED', 'Ticketing has not been confirmed.', 409);
    if (
      kind === 'receipt' &&
      !['PAYMENT_SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'].includes(booking.paymentStatus)
    )
      throw new DomainError('PAYMENT_NOT_RECEIVED', 'Payment receipt is not available yet.', 409);
    const refund =
      kind === 'refund' && refundId
        ? await this.database.refund.findFirst({
            where: { id: refundId, flightBookingId: bookingId, status: 'SUCCEEDED' },
          })
        : null;
    if (kind === 'refund' && !refund)
      throw new DomainError('REFUND_NOT_COMPLETED', 'A completed refund is required.', 409);
    const subject = {
      cancellation: 'Your flight booking has been cancelled',
      receipt: 'Your flight payment receipt',
      ticket: 'Your flight is ticketed',
      refund: 'Your flight refund has completed',
    }[kind];
    const amount = formatMinorAmount(
      refund?.amount ?? booking.totalAmount,
      booking.currency,
      'en-GB',
      'code',
    );
    const segments = flightSegmentsSchema.parse(booking.quote.itinerary).flat();
    const staging = booking.quote.supplierEnvironment !== 'production';
    const lines = [
      ...(staging ? ['TBO Air staging · Test booking'] : []),
      subject,
      `Booking reference: ${bookingId}`,
      ...segments.map(
        (s) =>
          `${s.airline} ${s.flightNumber}: ${s.origin} ${s.departure} to ${s.destination} ${s.arrival} (airport local times)`,
      ),
      `${kind === 'refund' ? 'Refund' : 'Booking total'}: ${amount}`,
    ];
    if (kind === 'receipt')
      lines.push(
        'We received your payment. Ticket confirmation follows after the airline issues your ticket.',
      );
    if (kind === 'cancellation' && booking.cancellation) {
      const { penaltyAmount, refundAmount } = booking.cancellation;
      if (penaltyAmount !== null && refundAmount !== null) {
        lines.push(
          'Cancellation charge: ' +
            formatMinorAmount(penaltyAmount, booking.currency, 'en-GB', 'code'),
          'Refund due: ' + formatMinorAmount(refundAmount, booking.currency, 'en-GB', 'code'),
        );
      }
    }
    if (kind === 'ticket' && booking.pnr) lines.push(`Reservation code: ${booking.pnr}`);
    const url = `${this.config.get('WEB_ORIGIN', { infer: true })}/account/flights/${bookingId}`;
    const payload = emailPayloadSchema.parse({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: [flightContactSchema.parse(booking.contact).email],
      subject: staging ? 'Staging · ' + subject : subject,
      text: [...lines, url].join('\n'),
      html: `${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}<p><a href="${escapeHtml(url)}">View your flight booking</a></p>`,
    });
    await this.deliver(
      { flightBookingId: bookingId },
      `flight-${kind}`,
      `flight-${kind}:${refund?.id ?? bookingId}`,
      payload,
    );
  }

  async sendPackage(offerId: string, refundId?: string) {
    this.provider.assertConfigured();
    const offer = await this.database.tboPackageOffer.findUniqueOrThrow({
      where: { id: offerId },
      select: {
        contactEmail: true,
        supplierEnvironment: true,
        payment: { include: { refunds: { where: { status: 'SUCCEEDED' } } } },
      },
    });
    const payment = offer.payment;
    if (
      !offer.contactEmail ||
      !payment ||
      !['PAYMENT_SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'].includes(payment.status)
    )
      throw new DomainError('PAYMENT_NOT_RECEIVED', 'The package receipt is unavailable.', 409);
    const refund = refundId
      ? payment.refunds.find((r) => r.id === refundId && r.packageOfferId === offerId)
      : undefined;
    if (refundId && !refund)
      throw new DomainError('REFUND_NOT_COMPLETED', 'A completed package refund is required.', 409);
    const subject = refund
      ? 'Your package holiday refund has completed'
      : 'Your package holiday payment receipt';
    const staging = offer.supplierEnvironment !== 'production';
    const amount = formatMinorAmount(
      refund?.amount ?? payment.amount,
      payment.currency,
      'en-GB',
      'code',
    );
    const url = this.config.get('WEB_ORIGIN', { infer: true }) + '/account/packages/' + offerId;
    const lines = [
      ...(staging ? ['Supplier test booking'] : []),
      subject,
      (refund ? 'Refund amount: ' : 'Payment received: ') + amount,
    ];
    const payload = emailPayloadSchema.parse({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: [offer.contactEmail],
      subject: staging ? 'Staging · ' + subject : subject,
      text: [...lines, url].join('\n'),
      html:
        lines.map((line) => '<p>' + escapeHtml(line) + '</p>').join('') +
        '<p><a href="' +
        escapeHtml(url) +
        '">View your package booking</a></p>',
    });
    const kind = refund ? 'package-refund' : 'package-payment';
    await this.deliver(
      { packageOfferId: offerId },
      kind,
      kind + '-email:' + (refund?.id ?? payment.id),
      payload,
    );
  }

  async deliver(
    owner:
      | { userId: string }
      | { bookingId: string }
      | { flightBookingId: string }
      | { packageOfferId: string },
    kind: string,
    dedupeKey: string,
    payload: EmailPayload,
  ) {
    const hash = recipientHash(payload.to[0]!);
    const prepared = this.provider.prepare(kind, payload);
    this.provider.assertRecipient(prepared);
    const delivery = await this.database.notificationDelivery.upsert({
      where: { dedupeKey },
      create: { ...owner, kind, dedupeKey, payload: prepared, recipientHash: hash },
      update: {},
    });
    if (delivery.providerMessageId || delivery.status === 'suppressed') return;
    const persisted = emailPayloadSchema.parse(delivery.payload);
    if ((delivery.recipientHash ?? recipientHash(persisted.to[0]!)) !== hash)
      throw new DomainError('EMAIL_RECIPIENT_CHANGED', 'The original email requires review.', 409);
    this.provider.assertRecipient(persisted);
    const blocked = await this.database.notificationDelivery.findFirst({
      where: {
        status: { in: ['bounced', 'complained', 'suppressed'] },
        OR: [
          { recipientHash: hash },
          // Existing deliveries predate indexed recipient hashes.
          { recipientHash: null, payload: { path: ['to', '0'], equals: payload.to[0]! } },
        ],
      },
      select: { id: true },
    });
    if (blocked) {
      await this.database.notificationDelivery.updateMany({
        where: { id: delivery.id, attemptedAt: null, providerMessageId: null },
        data: { status: 'suppressed', lastError: 'EMAIL_RECIPIENT_SUPPRESSED' },
      });
      return;
    }
    const now = new Date();
    if (delivery.attemptedAt && delivery.attemptedAt.getTime() + 23 * 60 * 60_000 <= now.getTime())
      throw new DomainError(
        'EMAIL_RECONCILIATION_REQUIRED',
        'Email requires operator review before another send.',
        503,
      );
    const leaseExpiresAt = new Date(now.getTime() + 30_000);
    const claimed = await this.database.notificationDelivery.updateMany({
      where: {
        id: delivery.id,
        providerMessageId: null,
        status: { not: 'suppressed' },
        attemptedAt: delivery.attemptedAt,
        OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }],
      },
      data: { status: 'processing', attemptedAt: delivery.attemptedAt ?? now, leaseExpiresAt },
    });
    if (!claimed.count)
      throw new DomainError('EMAIL_SEND_PENDING', 'Email sending is already in progress.', 503);
    try {
      // Retry the exact persisted payload only within Resend's 24h key retention.
      const providerMessageId = await this.provider.send(
        persisted,
        this.provider.simulated ? 'test:' + delivery.id : delivery.dedupeKey,
      );
      await this.database.notificationDelivery.updateMany({
        where: { id: delivery.id, leaseExpiresAt },
        data: {
          providerMessageId,
          status: this.provider.simulated ? 'simulated' : 'sent',
          sentAt: new Date(),
          leaseExpiresAt: null,
          lastError: null,
        },
      });
    } catch (error) {
      const rejected =
        error instanceof DomainError && ['EMAIL_REJECTED', 'EMAIL_RATE_LIMIT'].includes(error.code);
      await this.database.notificationDelivery.updateMany({
        where: { id: delivery.id, leaseExpiresAt },
        data: {
          status: rejected ? 'failed' : 'unknown',
          leaseExpiresAt: null,
          lastError: error instanceof DomainError ? error.code : 'EMAIL_OUTCOME_UNKNOWN',
        },
      });
      if (rejected) throw error;
      throw new DomainError(
        'EMAIL_OUTCOME_UNKNOWN',
        'The original email delivery is being checked.',
        503,
      );
    }
  }

  async webhook(
    rawBody: Buffer | undefined,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ) {
    const event = this.provider.verifyWebhook(rawBody, headers);
    if (!event) return { received: true };
    const delivery = await this.database.notificationDelivery.findUnique({
      where: { providerMessageId: event.data.email_id },
    });
    // A webhook can race the original HTTP response. Retry until its ID is stored.
    if (!delivery)
      throw new DomainError('EMAIL_DELIVERY_PENDING', 'Email delivery is not recorded yet.', 503);
    if (delivery.status === 'simulated') return { received: true };
    const statuses: Record<string, string> = {
      'email.sent': 'sent',
      'email.delivered': 'delivered',
      'email.delivery_delayed': 'delayed',
      'email.bounced': 'bounced',
      'email.complained': 'complained',
      'email.failed': 'failed',
      'email.suppressed': 'suppressed',
    };
    const status = statuses[event.type]!;
    const rank: Record<string, number> = {
      pending: 0,
      processing: 0,
      unknown: 0,
      sent: 1,
      delayed: 2,
      delivered: 3,
      failed: 4,
      suppressed: 4,
      bounced: 5,
      complained: 6,
    };
    if ((rank[status] ?? 0) < (rank[delivery.status] ?? 0)) return { received: true };
    const at = new Date(event.created_at);
    await this.database.notificationDelivery.updateMany({
      where: {
        id: delivery.id,
        status: { in: Object.keys(rank).filter((value) => rank[value]! <= rank[status]!) },
        OR: [{ lastEventAt: null }, { lastEventAt: { lte: at } }],
      },
      data: {
        status,
        lastEventAt: at,
        lastEventId: event.id,
        ...(status === 'delivered' ? { deliveredAt: at } : {}),
        ...(rank[status]! >= 4 ? { lastError: event.type.toUpperCase().replace('.', '_') } : {}),
      },
    });
    return { received: true };
  }
}
