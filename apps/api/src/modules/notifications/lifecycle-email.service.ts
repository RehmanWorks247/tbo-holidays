import { emailDealSchema, flightSearchRequestSchema, holidayPlanSchema } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { OutboxEvent } from '@prisma/client';

import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { verifiedClerkEmail } from '../auth/verified-clerk-email';
import { hotelDocumentEnvironment } from '../bookings/booking-snapshots';
import { enqueueIdleCheckouts, idleCheckout } from './checkout-follow-up';
import { recipientHash } from './email-preferences.service';
import { escapeHtml } from './notification-template';
import { NotificationsService } from './notifications.service';
import { emailPayloadSchema, ResendEmailProvider } from './resend-email.provider';

interface Notice {
  userId: string;
  subject: string;
  message: string;
  path: string;
  action: string;
  staging?: boolean;
  reminder?: boolean;
  marketing?: 'deals' | 'checkout';
  since?: Date;
}

const dateOnly = (date: Date) => date.toISOString().slice(0, 10);
const cancellationQuote = {
  subject: 'Your cancellation quote is ready',
  message:
    'Review the charge and expiry in your account. Your booking has not been cancelled. You must accept the terms to proceed.',
  action: 'Review cancellation',
};

@Injectable()
export class LifecycleEmailService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService<Environment, true>,
    private readonly notifications: NotificationsService,
    private readonly provider: ResendEmailProvider,
  ) {}

  async scan() {
    if (this.config.get('EMAIL_PROVIDER', { infer: true }) === 'resend')
      await enqueueIdleCheckouts(this.db);
  }

  async send(event: OutboxEvent) {
    const notice = await this.notice(event);
    if (!notice) return;
    this.provider.assertConfigured();
    const user = await this.db.user.findUnique({
      where: { id: notice.userId },
      select: { clerkId: true },
    });
    if (!user) return;
    const email = await verifiedClerkEmail(
      user.clerkId,
      this.config.get('CLERK_SECRET_KEY', { infer: true }),
    );
    const hash = recipientHash(email);
    const prefs = await this.db.emailPreferences.findUnique({ where: { userId: notice.userId } });
    if (notice.reminder && prefs?.reminders === false) return;
    const origin = this.config.get('WEB_ORIGIN', { infer: true });
    let unsubscribe: string | undefined;
    if (notice.marketing) {
      const opted = notice.marketing === 'deals' ? prefs?.dealsSince : prefs?.checkoutSince;
      if (!prefs || !opted || !notice.since || opted > notice.since || prefs.recipientHash !== hash)
        return;
      unsubscribe = origin + '/unsubscribe?token=' + prefs.unsubscribeToken;
    }
    const url = origin + notice.path;
    const subject = (notice.staging ? 'Staging · ' : '') + notice.subject;
    const settings = origin + '/account#email-preferences';
    const footer = unsubscribe
      ? 'Unsubscribe from deals and checkout emails'
      : notice.reminder
        ? 'Manage trip reminders'
        : undefined;
    const link = unsubscribe ?? settings;
    const payload = emailPayloadSchema.parse({
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: [email],
      subject,
      text: [
        'Best Holidays',
        subject,
        notice.message,
        notice.action + ' · ' + url,
        ...(footer ? [footer + ' · ' + link] : []),
      ].join('\n\n'),
      html: `<div style="max-width:560px;margin:auto;font:16px/1.6 Arial,sans-serif;color:#142d43"><strong style="color:#006b63">Best Holidays</strong><h1 style="font-size:24px;line-height:1.25">${escapeHtml(subject)}</h1><p>${escapeHtml(notice.message)}</p><p><a style="display:inline-block;padding:10px 20px;background:#006b63;color:white;border-radius:8px" href="${escapeHtml(url)}">${escapeHtml(notice.action)}</a></p>${footer ? '<p><a href="' + escapeHtml(link) + '">' + footer + '</a></p>' : ''}</div>`,
      ...(unsubscribe?.startsWith('https://')
        ? {
            headers: {
              'List-Unsubscribe': '<' + unsubscribe + '>',
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          }
        : {}),
    });
    await this.notifications.deliver(
      { userId: notice.userId },
      notice.marketing ?? event.kind.toLowerCase().replaceAll('_', '-'),
      event.dedupeKey,
      payload,
    );
  }

  private async notice({
    kind,
    aggregateId: id,
    dedupeKey,
    createdAt,
  }: OutboxEvent): Promise<Notice | undefined> {
    const now = new Date();
    const today = dateOnly(now);
    const staging = this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }) === 'staging';
    switch (kind) {
      case 'ENQUIRY_RECEIVED_EMAIL':
      case 'ENQUIRY_ANSWERED_EMAIL': {
        const row = await this.db.holidayEnquiry.findUnique({
          where: { id },
          select: { userId: true, answeredAt: true },
        });
        if (!row || !!row.answeredAt !== (kind === 'ENQUIRY_ANSWERED_EMAIL')) return;
        return {
          userId: row.userId,
          subject: row.answeredAt
            ? 'The travel team replied to your enquiry'
            : 'We received your holiday enquiry',
          message: row.answeredAt
            ? 'Sign in to read the reply and review your travel plans.'
            : 'We’ll review your itinerary and let you know when we reply. An enquiry does not reserve a trip.',
          path: '/account/enquiries',
          action: 'View enquiries',
          staging,
        };
      }
      case 'DEAL_EMAIL': {
        const row = await this.db.emailDeal.findUnique({ where: { id: dedupeKey.split(':')[1]! } });
        if (!row || row.expiresAt <= now) return;
        const deal = emailDealSchema.parse({
          id: row.id,
          subject: row.subject,
          message: row.message,
          collection: row.collection,
          expiresAt: row.expiresAt.toISOString(),
        });
        return {
          userId: id,
          subject: deal.subject,
          message: deal.message + ' Check current prices and availability for your dates.',
          path: '/holiday-types/' + deal.collection,
          action: 'Explore holidays',
          marketing: 'deals',
          since: row.createdAt,
          staging,
        };
      }
      case 'HOTEL_CHECKOUT_EMAIL':
      case 'FLIGHT_CHECKOUT_EMAIL': {
        const q = await idleCheckout(this.db, id, kind === 'HOTEL_CHECKOUT_EMAIL');
        if (!q) return;
        const hotel = 'checkIn' in q;
        if (
          hotel
            ? q.checkIn <= new Date(today)
            : !q.bookingSupported ||
              flightSearchRequestSchema.parse(q.criteria).departureDate <= today
        )
          return;
        return {
          userId: q.userId,
          since: q.createdAt,
          marketing: 'checkout',
          subject: hotel ? 'Still planning your hotel stay?' : 'Still planning your flight?',
          message:
            'Your earlier quote has expired. Check fresh prices and availability if you’d like to continue. No fare or room is being held by this email.',
          action: hotel ? 'Check rooms' : 'Search flights',
          path: hotel ? '/hotels/' + encodeURIComponent(q.hotelId) : '/flights',
          staging: hotel
            ? hotelDocumentEnvironment(
                q.supplier,
                q.supplierMetadata,
                this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
              ) === 'staging'
            : q.supplierEnvironment !== 'production',
        };
      }
      case 'PAYMENT_FAILED_EMAIL': {
        const payment = await this.db.payment.findUnique({
          where: { id },
          select: {
            status: true,
            requiresReconciliation: true,
            booking: {
              select: {
                id: true,
                userId: true,
                supplier: true,
                quote: { select: { supplierMetadata: true } },
              },
            },
            flightBooking: {
              select: { id: true, userId: true, quote: { select: { supplierEnvironment: true } } },
            },
            packageOffer: {
              select: {
                id: true,
                supplierEnvironment: true,
                enquiry: { select: { userId: true } },
              },
            },
          },
        });
        if (
          !payment ||
          payment.status !== 'PAYMENT_FAILED' ||
          payment.requiresReconciliation ||
          now.getTime() - createdAt.getTime() > 86400000
        )
          return;
        const { booking, flightBooking, packageOffer } = payment;
        const userId = booking?.userId ?? flightBooking?.userId ?? packageOffer?.enquiry.userId;
        if (!userId) return;
        return {
          userId,
          subject: 'Your payment didn’t complete',
          message:
            'Check the latest status in your account before taking any further action. If you see a charge, contact the travel team before trying again.',
          path: booking
            ? '/booking/' + booking.id
            : flightBooking
              ? '/account/flights/' + flightBooking.id
              : '/account/packages/' + packageOffer!.id,
          action: 'Check booking status',
          staging: booking
            ? hotelDocumentEnvironment(
                booking.supplier,
                booking.quote.supplierMetadata,
                this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
              ) === 'staging'
            : (flightBooking?.quote.supplierEnvironment ?? packageOffer?.supplierEnvironment) !==
              'production',
        };
      }
      case 'HOTEL_CANCELLATION_QUOTE_EMAIL':
      case 'HOTEL_REMINDER_EMAIL': {
        const b = await this.db.booking.findUnique({
          where: { id },
          select: {
            userId: true,
            bookingStatus: true,
            paymentStatus: true,
            checkIn: true,
            supplier: true,
            quote: { select: { supplierMetadata: true } },
            cancellation: { select: { status: true, penaltyExpiresAt: true } },
          },
        });
        if (
          !b ||
          b.bookingStatus !== 'BOOKING_CONFIRMED' ||
          b.paymentStatus !== 'PAYMENT_SUCCEEDED'
        )
          return;
        const base = {
          userId: b.userId,
          path: '/booking/' + id,
          staging:
            hotelDocumentEnvironment(
              b.supplier,
              b.quote.supplierMetadata,
              this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
            ) === 'staging',
        };
        if (kind === 'HOTEL_CANCELLATION_QUOTE_EMAIL') {
          const c = b.cancellation;
          if (
            c?.status !== 'review' ||
            !c.penaltyExpiresAt ||
            c.penaltyExpiresAt <= now ||
            !dedupeKey.endsWith(':' + c.penaltyExpiresAt.getTime())
          )
            return;
          return { ...base, ...cancellationQuote };
        }
        if (b.cancellation || dateOnly(b.checkIn) <= today) return;
        return {
          ...base,
          reminder: true,
          subject: 'Your hotel stay is coming up',
          message:
            'Check-in is on ' +
            dateOnly(b.checkIn) +
            '. Review your voucher, arrival details and any charges due at the hotel.',
          action: 'View your stay',
        };
      }
      case 'FLIGHT_CANCELLATION_QUOTE_EMAIL':
      case 'FLIGHT_REMINDER_EMAIL': {
        const b = await this.db.flightBooking.findUnique({
          where: { id },
          select: {
            userId: true,
            status: true,
            paymentStatus: true,
            quote: { select: { criteria: true, supplierEnvironment: true } },
            cancellation: { select: { status: true, expiresAt: true, quoteId: true } },
          },
        });
        if (!b || b.paymentStatus !== 'PAYMENT_SUCCEEDED') return;
        const base = {
          userId: b.userId,
          path: '/account/flights/' + id,
          staging: b.quote.supplierEnvironment !== 'production',
        };
        if (kind === 'FLIGHT_CANCELLATION_QUOTE_EMAIL') {
          const c = b.cancellation;
          if (
            b.status === 'CANCELLED' ||
            c?.status !== 'quoted' ||
            !c.expiresAt ||
            c.expiresAt <= now ||
            dedupeKey !== 'flight-cancellation-quote:' + c.quoteId
          )
            return;
          return { ...base, ...cancellationQuote };
        }
        const date = flightSearchRequestSchema.parse(b.quote.criteria).departureDate;
        if (b.cancellation || b.status !== 'TICKETED' || date <= today) return;
        return {
          ...base,
          reminder: true,
          subject: 'Your flight is coming up',
          message:
            'Your departure date is ' +
            date +
            '. Check your airline’s latest schedule, baggage rules and check-in instructions.',
          action: 'View flight details',
        };
      }
      case 'PACKAGE_REMINDER_EMAIL':
      case 'PACKAGE_EXPIRY_EMAIL': {
        const offer = await this.db.tboPackageOffer.findUnique({
          where: { id },
          select: {
            supplierEnvironment: true,
            status: true,
            expiresAt: true,
            enquiry: { select: { userId: true, plan: true } },
            refunds: { select: { id: true }, take: 1 },
          },
        });
        if (!offer) return;
        const base = {
          userId: offer.enquiry.userId,
          path: '/account/packages/' + id,
          staging: offer.supplierEnvironment !== 'production',
          reminder: true,
        };
        if (kind === 'PACKAGE_EXPIRY_EMAIL') {
          if (offer.status !== 'offered' || offer.expiresAt <= now) return;
          return {
            ...base,
            subject: 'Your package quote expires soon',
            message:
              'Review your offer and its expiry in your account. Availability must still be confirmed.',
            action: 'Review package',
          };
        }
        const date = holidayPlanSchema.parse(offer.enquiry.plan).departure;
        if (offer.status !== 'confirmed' || offer.refunds.length || date <= today) return;
        return {
          ...base,
          subject: 'Your package holiday is coming up',
          message:
            'Your planned departure is ' +
            date +
            '. Review the latest documents and arrangements with the travel team.',
          action: 'View package',
        };
      }
    }
  }
}
