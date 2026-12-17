import { createHash } from 'node:crypto';

import type { CheckoutRequest, CheckoutResponse, PaymentMethodsResponse } from '@hotel/contracts';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type Payment, Prisma } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import {
  assertBookingSupplierEnvironment,
  bookingMatchesSupplierEnvironment,
} from '../bookings/booking-snapshots';
import { flightQuoteMatchesCabin } from '../flights/flight-lookup';
import { FLIGHT_SUPPLIER, type FlightSupplier } from '../flights/flight-supplier';
import { HOTEL_SUPPLIER, type HotelSupplier } from '../hotels/hotel-supplier';
import { PackagePaymentsService } from './package-payments.service';
import type {
  BookingProduct,
  PaymentProvider,
  RefundLookup,
  VerifiedPaymentEvent,
} from './providers/payment-provider';
import { PAYMENT_PROVIDER } from './providers/payment-provider';

function matchesBooking(
  payment: Payment,
  evidence: Pick<VerifiedPaymentEvent, 'bookingId' | 'merchantAccountId'>,
) {
  if (payment.packageOfferId)
    return (
      evidence.bookingId === payment.packageOfferId &&
      evidence.merchantAccountId === payment.merchantAccountId
    );
  if (payment.provider !== 'stripe') return true;
  return (
    evidence.bookingId !== undefined &&
    evidence.merchantAccountId === undefined &&
    evidence.bookingId === (payment.bookingId ?? payment.flightBookingId)
  );
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly database: DatabaseService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly config?: ConfigService<Environment, true>,
    @Inject(FLIGHT_SUPPLIER) private readonly flightSupplier?: FlightSupplier,
    private readonly packages?: PackagePaymentsService,
    @Inject(HOTEL_SUPPLIER) private readonly hotelSupplier?: HotelSupplier,
  ) {}

  async methods(userId: string, bookingId: string): Promise<PaymentMethodsResponse> {
    const booking = await this.database.booking.findFirst({
      where: { id: bookingId, userId },
      include: { quote: true },
    });
    if (!booking) throw new DomainError('BOOKING_NOT_FOUND', 'Booking not found.', 404);
    if (this.provider.name === 'paypal')
      return {
        provider: 'paypal',
        checkoutAvailable: false,
        methods: [],
        eligibility: 'confirmed_at_checkout',
        reason: 'CHECKOUT_UNAVAILABLE',
      };
    const response = this.provider.methods?.(booking.currency) ?? {
      provider: 'disabled' as const,
      checkoutAvailable: false,
      methods: [],
      eligibility: 'confirmed_at_checkout' as const,
      reason: 'PAYMENT_NOT_CONFIGURED',
    };
    if (
      !bookingMatchesSupplierEnvironment(
        booking,
        this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
        this.hotelSupplier,
      )
    )
      return {
        ...response,
        checkoutAvailable: false,
        methods: [],
        reason: 'SUPPLIER_ENVIRONMENT_MISMATCH',
      };
    if (
      booking.bookingStatus !== 'BOOKING_PENDING' ||
      booking.paymentStatus !== 'PAYMENT_PENDING' ||
      booking.totalAmount <= 0 ||
      booking.quote.expiresAt <= new Date()
    )
      return { ...response, checkoutAvailable: false, methods: [], reason: 'BOOKING_NOT_PAYABLE' };
    return response;
  }

  async flightMethods(userId: string, bookingId: string): Promise<PaymentMethodsResponse> {
    const booking = await this.database.flightBooking.findFirst({
      where: { id: bookingId, userId },
      include: {
        quote: {
          select: {
            bookingSupported: true,
            supplierScope: true,
            expiresAt: true,
            criteria: true,
            itinerary: true,
          },
        },
      },
    });
    if (!booking) throw new DomainError('BOOKING_NOT_FOUND', 'Flight booking not found.', 404);
    const response = this.provider.methods?.(booking.currency, 'flight') ?? {
      provider: 'disabled' as const,
      checkoutAvailable: false,
      methods: [],
      eligibility: 'confirmed_at_checkout' as const,
      reason: 'PAYMENT_NOT_CONFIGURED',
    };
    if (!this.flightPayable(booking))
      return { ...response, checkoutAvailable: false, methods: [], reason: 'BOOKING_NOT_PAYABLE' };
    return response;
  }

  private flightPayable(booking: {
    totalAmount: number;
    status: string;
    paymentStatus: string;
    quote: {
      bookingSupported: boolean;
      supplierScope: string;
      expiresAt: Date;
      criteria: unknown;
      itinerary: unknown;
    };
  }): boolean {
    return (
      this.config?.get('TBO_AIR_BOOKINGS_ENABLED', { infer: true }) === true &&
      booking.totalAmount > 0 &&
      flightQuoteMatchesCabin(booking.quote.itinerary, booking.quote.criteria) &&
      booking.quote.bookingSupported &&
      booking.quote.supplierScope === this.flightSupplier?.cacheScope &&
      booking.status === 'AWAITING_PAYMENT' &&
      booking.paymentStatus === 'PAYMENT_PENDING' &&
      booking.quote.expiresAt > new Date()
    );
  }

  async checkout(
    userId: string,
    request: CheckoutRequest,
    product: BookingProduct = 'hotel',
  ): Promise<CheckoutResponse> {
    if (product === 'hotel' && this.provider.name === 'paypal')
      throw new DomainError('CHECKOUT_UNAVAILABLE', 'Hotel card checkout is unavailable.', 503);
    this.provider.assertConfigured(product);
    const merchantAccountId =
      product === 'package'
        ? await this.packages!.checkoutScope(userId, request.bookingId)
        : undefined;
    const requestHash = createHash('sha256').update(request.bookingId).digest('hex');
    const previous = await this.findCheckout(userId, request, requestHash, product);
    if (previous) return previous;

    // Reserve once before the external side effect. A crash or unknown outcome
    // leaves a durable payment for reconciliation; it never creates a new charge.
    let payment: Payment;
    try {
      payment = await this.database.$transaction(async (tx) => {
        const reservation =
          product === 'package'
            ? await this.packages!.reserve(tx, userId, request.bookingId, merchantAccountId!)
            : product === 'flight'
              ? await this.reserveFlight(tx, userId, request.bookingId)
              : await this.reserveHotel(tx, userId, request.bookingId);
        if (
          this.provider.methods &&
          !this.provider.methods(reservation.currency, product).checkoutAvailable
        )
          throw new DomainError(
            'PAYMENT_METHOD_UNAVAILABLE',
            'Checkout is unavailable for this currency.',
            409,
          );
        const created = await tx.payment.create({
          data: {
            ...reservation,
            provider: this.provider.name,
            idempotencyKey: request.idempotencyKey,
            requestHash,
          },
        });
        // A lost Stripe response needs lookup while the short hotel quote
        // is still resumable. The worker only reads the existing session.
        const earlyLookup =
          this.provider.captureApproved || (product === 'hotel' && this.provider.name === 'stripe');
        await tx.outboxEvent.create({
          data: {
            kind: 'PAYMENT_RECONCILIATION',
            aggregateId: created.id,
            dedupeKey: `payment-reconciliation:${created.id}`,
            availableAt: new Date(Date.now() + (earlyLookup ? 15_000 : 5 * 60_000)),
          },
        });
        if (product === 'flight' && created.checkoutExpiresAt)
          await tx.outboxEvent.create({
            data: {
              kind: 'FLIGHT_CHECKOUT_EXPIRY',
              aggregateId: created.id,
              availableAt: created.checkoutExpiresAt,
              dedupeKey: 'flight-expiry:' + created.id,
            },
          });
        return created;
      });
    } catch (error) {
      if (
        (error instanceof DomainError && error.code === 'CHECKOUT_CONFLICT') ||
        (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      ) {
        const replay = await this.findCheckout(userId, request, requestHash, product);
        if (replay) return replay;
      }
      throw error;
    }

    try {
      const checkout = await this.provider.createPayment({
        paymentId: payment.id,
        ...(merchantAccountId ? { merchantAccountId } : {}),
        bookingId: request.bookingId,
        product,
        idempotencyKey: payment.id,
        amount: payment.amount,
        currency: payment.currency,
      });
      const expiresAt = new Date(
        Math.min(checkout.expiresAt.getTime(), payment.checkoutExpiresAt?.getTime() ?? Infinity),
      );
      const saved = await this.database.payment.updateMany({
        where: {
          id: payment.id,
          status: 'PAYMENT_PENDING',
          OR: [{ providerPaymentId: null }, { providerPaymentId: checkout.providerPaymentId }],
        },
        data: {
          providerPaymentId: checkout.providerPaymentId,
          checkoutUrl: checkout.redirectUrl,
          checkoutExpiresAt: expiresAt,
        },
      });
      if (!saved.count) {
        // A verified webhook may have settled this checkout before its HTTP reply.
        const current = await this.database.payment.findUniqueOrThrow({
          where: { id: payment.id },
          select: { status: true, providerPaymentId: true },
        });
        if (
          current.providerPaymentId !== checkout.providerPaymentId ||
          current.status === 'PAYMENT_PENDING'
        )
          throw new Error('Checkout identity conflict');
        return { paymentId: payment.id, status: current.status };
      }
      return {
        paymentId: payment.id,
        status: payment.status,
        ...(expiresAt > new Date() ? { redirectUrl: checkout.redirectUrl } : {}),
      };
    } catch {
      await this.database.payment.updateMany({
        where: { id: payment.id, status: 'PAYMENT_PENDING', checkoutUrl: null },
        data: { requiresReconciliation: true },
      });
      throw new DomainError(
        'PAYMENT_RECONCILIATION_REQUIRED',
        'The payment outcome is being checked. Do not create another payment.',
        503,
      );
    }
  }

  private async reserveHotel(tx: Prisma.TransactionClient, userId: string, bookingId: string) {
    const booking = await tx.booking.findFirst({
      where: { id: bookingId, userId },
      include: { quote: true },
    });
    if (!booking) throw new DomainError('BOOKING_NOT_FOUND', 'Booking not found.', 404);
    assertBookingSupplierEnvironment(
      booking,
      this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
      this.hotelSupplier,
    );
    if (booking.totalAmount <= 0)
      throw new DomainError(
        'BOOKING_NOT_PAYABLE',
        'Checkout requires a positive hotel booking total.',
        409,
      );
    if (!booking.guestsCapturedAt)
      throw new DomainError(
        'GUEST_DETAILS_REQUIRED',
        'Complete the guest details before checkout.',
        409,
      );
    if (booking.quote.expiresAt <= new Date())
      throw new DomainError(
        'QUOTE_EXPIRED',
        'The quote has expired. Recheck and create a new booking.',
        409,
      );
    const reserved = await tx.booking.updateMany({
      where: {
        id: booking.id,
        version: booking.version,
        bookingStatus: 'BOOKING_PENDING',
        paymentStatus: 'PAYMENT_PENDING',
        payments: { none: {} },
      },
      data: { version: { increment: 1 } },
    });
    if (reserved.count !== 1)
      throw new DomainError(
        'CHECKOUT_CONFLICT',
        'This booking has changed. Reload before checkout.',
        409,
      );
    return {
      bookingId: booking.id,
      amount: booking.totalAmount,
      currency: booking.currency,
      checkoutExpiresAt: booking.quote.expiresAt,
    };
  }

  private async reserveFlight(tx: Prisma.TransactionClient, userId: string, bookingId: string) {
    const booking = await tx.flightBooking.findFirst({
      where: { id: bookingId, userId },
      include: {
        quote: {
          select: {
            bookingSupported: true,
            supplierScope: true,
            expiresAt: true,
            criteria: true,
            itinerary: true,
          },
        },
      },
    });
    if (!booking) throw new DomainError('BOOKING_NOT_FOUND', 'Flight booking not found.', 404);
    if (!this.flightPayable(booking))
      throw new DomainError('BOOKING_NOT_PAYABLE', 'Recheck this fare before checkout.', 409);
    const reserved = await tx.flightBooking.updateMany({
      where: {
        id: booking.id,
        version: booking.version,
        status: 'AWAITING_PAYMENT',
        paymentStatus: 'PAYMENT_PENDING',
        payments: { none: {} },
      },
      data: { version: { increment: 1 } },
    });
    if (reserved.count !== 1)
      throw new DomainError(
        'CHECKOUT_CONFLICT',
        'This flight booking already has a checkout.',
        409,
      );
    return {
      flightBookingId: booking.id,
      amount: booking.totalAmount,
      currency: booking.currency,
      checkoutExpiresAt: booking.quote.expiresAt,
    };
  }

  private async findCheckout(
    userId: string,
    request: CheckoutRequest,
    requestHash: string,
    product: BookingProduct,
  ): Promise<CheckoutResponse | null> {
    const previous = await this.database.payment.findFirst({
      where:
        product === 'package'
          ? { packageOfferId: request.bookingId, packageOffer: { enquiry: { userId } } }
          : product === 'flight'
            ? { flightBookingId: request.bookingId, flightBooking: { userId } }
            : { bookingId: request.bookingId, booking: { userId } },
      include: {
        flightBooking: {
          select: {
            quote: {
              select: {
                supplierScope: true,
                bookingSupported: true,
                expiresAt: true,
                criteria: true,
                itinerary: true,
              },
            },
          },
        },
        booking: {
          select: {
            supplier: true,
            quote: { select: { supplierMetadata: true, expiresAt: true } },
          },
        },
      },
    });
    if (!previous) return null;
    if (previous.provider !== this.provider.name)
      throw new DomainError(
        'PAYMENT_PROVIDER_MISMATCH',
        'The original checkout provider is unavailable.',
        409,
      );
    if (
      previous.flightBooking &&
      (!previous.flightBooking.quote.bookingSupported ||
        !flightQuoteMatchesCabin(
          previous.flightBooking.quote.itinerary,
          previous.flightBooking.quote.criteria,
        ) ||
        previous.flightBooking.quote.supplierScope !== this.flightSupplier?.cacheScope)
    )
      throw new DomainError(
        'SUPPLIER_ENVIRONMENT_MISMATCH',
        'The original flight supplier is unavailable.',
        409,
      );
    if (previous.booking)
      assertBookingSupplierEnvironment(
        previous.booking,
        this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
        this.hotelSupplier,
      );
    if (
      previous.idempotencyKey !== request.idempotencyKey ||
      previous.requestHash !== requestHash
    ) {
      throw new DomainError(
        'CHECKOUT_ALREADY_EXISTS',
        'This booking already has a checkout. Reuse the original request key.',
        409,
      );
    }
    const now = new Date();
    const usableCheckout =
      previous.status === 'PAYMENT_PENDING' &&
      previous.amount > 0 &&
      !previous.requiresReconciliation &&
      previous.checkoutExpiresAt &&
      previous.checkoutExpiresAt > now &&
      (!previous.booking || previous.booking.quote.expiresAt > now) &&
      (!previous.flightBooking || previous.flightBooking.quote.expiresAt > now) &&
      previous.checkoutUrl;
    return {
      paymentId: previous.id,
      status: previous.status,
      ...(usableCheckout ? { redirectUrl: usableCheckout } : {}),
    };
  }

  async webhook(
    providerName: string,
    rawBody: Buffer | undefined,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Promise<{ received: true; duplicate: boolean }> {
    if (providerName !== this.provider.name)
      throw new DomainError('UNKNOWN_PAYMENT_PROVIDER', 'Unknown payment provider.', 404);
    if (!rawBody?.length)
      throw new DomainError('WEBHOOK_BODY_REQUIRED', 'Webhook requires the original request body.');
    // The provider has sole ownership of signature validation. Never parse JSON
    // or trust provider fields in the controller before this completes.
    const event = await this.provider.verifyWebhook(rawBody, headers);
    if (!event) return { received: true, duplicate: false };
    if (event.type === 'payment.refresh') {
      const payment = await this.database.payment.findUnique({
        where: {
          provider_providerPaymentId: {
            provider: providerName,
            providerPaymentId: event.providerPaymentId,
          },
        },
        select: { id: true },
      });
      if (!payment) return { received: true, duplicate: false };
      return this.database.$transaction(async (tx) => {
        const stored = await tx.paymentEvent.createMany({
          data: {
            paymentId: payment.id,
            provider: providerName,
            providerEventId: event.id,
            type: event.type,
            payloadHash: createHash('sha256').update(rawBody).digest('hex'),
          },
          skipDuplicates: true,
        });
        if (stored.count)
          await tx.outboxEvent.create({
            data: {
              kind: 'PAYMENT_RECONCILIATION',
              aggregateId: payment.id,
              dedupeKey: 'payment-notification:' + providerName + ':' + event.id,
            },
          });
        return { received: true, duplicate: stored.count === 0 };
      });
    }
    if (event.merchantAccountId) {
      const payment = await this.database.payment.findUnique({
        where: { id: event.paymentId },
        include: { packageOffer: { select: { supplierEnvironment: true } } },
      });
      if (
        !payment?.packageOffer ||
        payment.packageOfferId !== event.bookingId ||
        payment.merchantAccountId !== event.merchantAccountId
      )
        throw new DomainError(
          'PAYMENT_EVENT_MISMATCH',
          'The package payment account could not be verified.',
          409,
        );
      await this.packages!.verifyMerchant(
        payment.merchantAccountId,
        payment.packageOffer.supplierEnvironment,
      );
      const verified = await this.provider.verifyPayment(event.providerPaymentId);
      if (
        verified.providerPaymentId !== event.providerPaymentId ||
        verified.paymentId !== payment.id ||
        verified.merchantAccountId !== payment.merchantAccountId ||
        verified.bookingId !== payment.packageOfferId ||
        verified.amount !== event.amount ||
        verified.currency !== event.currency ||
        (event.type === 'payment.succeeded'
          ? verified.status !== 'succeeded'
          : verified.status === 'succeeded')
      )
        throw new DomainError(
          'PAYMENT_EVENT_MISMATCH',
          'The original package session does not match the event.',
          409,
        );
    }
    return this.applyVerifiedEvent(event, createHash('sha256').update(rawBody).digest('hex'));
  }

  async expireFlightCheckout(paymentId: string): Promise<void> {
    const payment = await this.database.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { flightBooking: { select: { quote: { select: { expiresAt: true } } } } },
    });
    if (!payment.flightBooking || !payment.flightBookingId || payment.status !== 'PAYMENT_PENDING')
      return;
    if (payment.flightBooking.quote.expiresAt > new Date())
      throw new DomainError('QUOTE_STILL_VALID', 'This flight quote is still valid.', 409);
    if (payment.provider === this.provider.name && this.provider.captureApproved) {
      // PayPal approval alone cannot move money. The database deadline fences capture.
      return this.reconcile(paymentId);
    }
    if (payment.provider !== this.provider.name || !this.provider.expireCheckout)
      throw new DomainError(
        'PAYMENT_PROVIDER_MISMATCH',
        'The original checkout provider is unavailable.',
        503,
      );
    const sessionId =
      payment.providerPaymentId ??
      (await this.provider.findPayment?.({ paymentId, createdAt: payment.createdAt }))
        ?.providerPaymentId;
    if (!sessionId)
      throw new DomainError(
        'PAYMENT_OUTCOME_UNKNOWN',
        'The original checkout is being located.',
        503,
      );
    await this.provider.expireCheckout({
      providerPaymentId: sessionId,
      paymentId,
      bookingId: payment.flightBookingId,
      amount: payment.amount,
      currency: payment.currency,
    });
    // A completed session may have settled just before expiration. Apply the independently verified gateway outcome.
    await this.reconcile(paymentId);
  }

  async reconcile(paymentId: string, notification = false): Promise<void> {
    const payment = await this.database.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: {
        packageOffer: { select: { supplierEnvironment: true } },
        booking: { select: { quote: { select: { expiresAt: true } } } },
      },
    });
    if (
      payment.status !== 'PAYMENT_PENDING' &&
      !payment.requiresReconciliation &&
      !(notification && payment.status === 'PAYMENT_FAILED')
    )
      return;
    if (payment.provider !== this.provider.name)
      throw new DomainError(
        'PAYMENT_PROVIDER_MISMATCH',
        'The original payment provider is unavailable.',
        503,
      );
    if (payment.packageOffer)
      await this.packages!.verifyMerchant(
        payment.merchantAccountId,
        payment.packageOffer.supplierEnvironment,
      );
    const outcome = payment.providerPaymentId
      ? await this.provider.verifyPayment(payment.providerPaymentId)
      : await this.provider.findPayment?.({ paymentId: payment.id, createdAt: payment.createdAt });
    if (!outcome)
      throw new DomainError(
        'PAYMENT_OUTCOME_UNKNOWN',
        'The original payment requires reconciliation.',
        503,
      );
    if (
      !matchesBooking(payment, outcome) ||
      (this.provider.captureApproved &&
        outcome.bookingId !== (payment.bookingId ?? payment.flightBookingId)) ||
      outcome.paymentId !== payment.id ||
      outcome.amount !== payment.amount ||
      outcome.currency !== payment.currency ||
      (payment.providerPaymentId && payment.providerPaymentId !== outcome.providerPaymentId)
    )
      throw new DomainError(
        'PAYMENT_EVENT_MISMATCH',
        'Payment lookup does not match the reservation.',
        409,
      );
    if (outcome.status === 'pending' && this.provider.captureApproved && outcome.uncaptured) {
      if (
        payment.checkoutExpiresAt &&
        payment.checkoutExpiresAt <= new Date() &&
        !payment.captureDispatchedAt
      ) {
        await this.applyVerifiedEvent(
          {
            id: 'expired:' + payment.id,
            paymentId,
            providerPaymentId: outcome.providerPaymentId,
            amount: payment.amount,
            currency: payment.currency,
            type: 'payment.failed',
          },
          createHash('sha256')
            .update('expired:' + payment.id)
            .digest('hex'),
          true,
        );
        return;
      }
      if (
        outcome.approvedForCapture &&
        !payment.captureDispatchedAt &&
        payment.status === 'PAYMENT_PENDING'
      ) {
        this.provider.assertConfigured(payment.flightBookingId ? 'flight' : 'hotel');
        if (payment.bookingId) {
          const booking = await this.database.booking.findUniqueOrThrow({
            where: { id: payment.bookingId },
            include: { quote: true },
          });
          assertBookingSupplierEnvironment(
            booking,
            this.config?.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
            this.hotelSupplier,
          );
        } else if (payment.flightBookingId) {
          const flight = await this.database.flightBooking.findUniqueOrThrow({
            where: { id: payment.flightBookingId },
            include: { quote: true },
          });
          if (!this.flightPayable(flight))
            throw new DomainError(
              'BOOKING_NOT_PAYABLE',
              'The original flight quote is unavailable.',
              409,
            );
        }
        const now = new Date();
        const claimed = await this.database.payment.updateMany({
          where: {
            id: payment.id,
            status: 'PAYMENT_PENDING',
            provider: this.provider.name,
            providerPaymentId: outcome.providerPaymentId,
            checkoutExpiresAt: { gt: now },
            captureDispatchedAt: null,
          },
          data: { captureDispatchedAt: now },
        });
        if (claimed.count) {
          try {
            await this.provider.captureApproved(outcome.providerPaymentId, payment.id);
          } catch (error) {
            if (!(error instanceof DomainError) || error.code !== 'PAYMENT_CAPTURE_DECLINED')
              throw error;
            const event: VerifiedPaymentEvent = {
              id: 'declined:' + payment.id,
              paymentId,
              providerPaymentId: outcome.providerPaymentId,
              type: 'payment.failed',
              amount: payment.amount,
              currency: payment.currency,
            };
            await this.applyVerifiedEvent(
              event,
              createHash('sha256').update(JSON.stringify(event)).digest('hex'),
            );
            return;
          }
          // Read authoritative order and capture details through the same identity and amount checks.
          return this.reconcile(payment.id, notification);
        }
      }
    }
    if (outcome.status === 'pending') {
      // Restoring the original link must not extend either deadline. A
      // possible later settlement still needs verification and fulfilment.
      const expiresAt = Math.min(
        payment.booking?.quote.expiresAt.getTime() ?? Infinity,
        payment.checkoutExpiresAt?.getTime() ?? Infinity,
        outcome.openCheckout?.expiresAt.getTime() ?? Infinity,
      );
      const hotelCheckout = payment.booking && payment.provider === 'stripe';
      const canResume = (payment.packageOfferId || hotelCheckout) && expiresAt > Date.now();
      await this.database.payment.updateMany({
        where: {
          id: payment.id,
          status: 'PAYMENT_PENDING',
          OR: [{ providerPaymentId: null }, { providerPaymentId: outcome.providerPaymentId }],
        },
        data: {
          providerPaymentId: outcome.providerPaymentId,
          ...(canResume && outcome.openCheckout
            ? {
                checkoutUrl: outcome.openCheckout.redirectUrl,
                checkoutExpiresAt: new Date(expiresAt),
                requiresReconciliation: false,
              }
            : hotelCheckout
              ? { checkoutUrl: null }
              : {}),
        },
      });
      if (notification) return;
      throw new DomainError('PAYMENT_PENDING', 'Payment is still pending.', 503);
    }
    if (payment.status === 'PAYMENT_SUCCEEDED' && outcome.status === 'succeeded') {
      await this.database.payment.update({
        where: { id: payment.id },
        data: { requiresReconciliation: false },
      });
      return;
    }
    const event: VerifiedPaymentEvent = {
      ...(outcome.bookingId ? { bookingId: outcome.bookingId } : {}),
      ...(outcome.merchantAccountId ? { merchantAccountId: outcome.merchantAccountId } : {}),
      id: `reconcile:${payment.id}:${outcome.status}`,
      paymentId: payment.id,
      providerPaymentId: outcome.providerPaymentId,
      amount: outcome.amount,
      currency: outcome.currency,
      type: outcome.status === 'succeeded' ? 'payment.succeeded' : 'payment.failed',
    };
    await this.applyVerifiedEvent(
      event,
      createHash('sha256').update(JSON.stringify(event)).digest('hex'),
    );
  }

  async processRefund(refundId: string): Promise<void> {
    const refund = await this.database.refund.findUniqueOrThrow({
      where: { id: refundId },
      include: { payment: true, packageOffer: { select: { supplierEnvironment: true } } },
    });
    if (refund.status === 'SUCCEEDED') return;
    if (refund.status === 'FAILED')
      throw new DomainError('REFUND_FAILED', 'The refund requires operator review.', 503);
    if (refund.payment.provider !== this.provider.name || !refund.payment.providerPaymentId)
      throw new DomainError(
        'REFUND_PAYMENT_UNAVAILABLE',
        'The original payment must be reconciled first.',
        503,
      );
    if (
      refund.bookingId !== refund.payment.bookingId ||
      refund.flightBookingId !== refund.payment.flightBookingId ||
      refund.packageOfferId !== refund.payment.packageOfferId ||
      refund.currency !== refund.payment.currency ||
      refund.amount <= 0 ||
      refund.amount > refund.payment.amount
    )
      throw new DomainError(
        'REFUND_PAYMENT_MISMATCH',
        'The refund does not match the original payment.',
        409,
      );
    if (refund.packageOffer)
      await this.packages!.verifyMerchant(
        refund.payment.merchantAccountId,
        refund.packageOffer.supplierEnvironment,
      );
    const bookingId = refund.bookingId ?? refund.flightBookingId;
    const input = {
      providerPaymentId: refund.payment.providerPaymentId,
      ...(bookingId
        ? {
            originalBooking: {
              paymentId: refund.paymentId,
              bookingId,
              grossAmount: refund.payment.amount,
            },
          }
        : {}),
      ...(refund.packageOfferId && refund.payment.merchantAccountId
        ? {
            originalPackage: {
              paymentId: refund.payment.id,
              offerId: refund.packageOfferId,
              merchantAccountId: refund.payment.merchantAccountId,
              grossAmount: refund.payment.amount,
            },
          }
        : {}),
      amount: refund.amount,
      currency: refund.currency,
      idempotencyKey: refund.idempotencyKey,
    };
    let outcome: RefundLookup | null | undefined;
    if (refund.attemptedAt || refund.providerRefundId || refund.status === 'PROCESSING') {
      // A crash before the HTTP call and a lost HTTP response are deliberately
      // indistinguishable. Lookup only: absence never authorizes another refund.
      outcome = await this.provider.findRefund?.({
        ...input,
        ...(refund.providerRefundId ? { providerRefundId: refund.providerRefundId } : {}),
      });
    } else {
      const claimed = await this.database.refund.updateMany({
        where: { id: refund.id, status: 'PENDING', attemptedAt: null },
        data: { status: 'PROCESSING', attemptedAt: new Date() },
      });
      if (claimed.count !== 1)
        throw new DomainError('REFUND_PENDING', 'Refund processing is already in progress.', 503);
      try {
        outcome = await this.provider.refundPayment(input);
      } catch (error) {
        await this.database.refund.update({
          where: { id: refund.id },
          data: { lastError: error instanceof DomainError ? error.code : 'REFUND_OUTCOME_UNKNOWN' },
        });
        throw new DomainError(
          'REFUND_OUTCOME_UNKNOWN',
          'The refund outcome is being checked.',
          503,
        );
      }
    }
    if (!outcome)
      throw new DomainError(
        'REFUND_OUTCOME_UNKNOWN',
        'The original refund requires operator review.',
        503,
      );
    if (outcome.status !== 'succeeded') {
      await this.database.refund.updateMany({
        where: { id: refund.id, status: { in: ['PENDING', 'PROCESSING'] } },
        data: {
          providerRefundId: outcome.providerRefundId,
          status: outcome.status === 'failed' ? 'FAILED' : 'PROCESSING',
          lastError: outcome.status === 'failed' ? 'REFUND_FAILED' : null,
        },
      });
      throw new DomainError(
        outcome.status === 'failed' ? 'REFUND_FAILED' : 'REFUND_PENDING',
        'The refund has not completed.',
        503,
      );
    }
    await this.database.$transaction(async (tx) => {
      const applied = await tx.refund.updateMany({
        where: { id: refund.id, status: { in: ['PENDING', 'PROCESSING'] } },
        data: { providerRefundId: outcome.providerRefundId, status: 'SUCCEEDED', lastError: null },
      });
      if (!applied.count) return;
      // Serialize refund finalization per payment before reading aggregate state.
      await tx.payment.update({ where: { id: refund.paymentId }, data: { updatedAt: new Date() } });
      const completed = await tx.refund.aggregate({
        where: { paymentId: refund.paymentId, status: 'SUCCEEDED' },
        _sum: { amount: true },
      });
      const unfinished = await tx.refund.count({
        where: { paymentId: refund.paymentId, status: { not: 'SUCCEEDED' } },
      });
      if ((completed._sum.amount ?? 0) > 0 && unfinished === 0) {
        await tx.payment.update({
          where: { id: refund.paymentId },
          data: { status: 'REFUNDED', requiresReconciliation: false },
        });
        if (refund.flightBookingId)
          await tx.flightBooking.update({
            where: { id: refund.flightBookingId },
            data: { paymentStatus: 'REFUNDED', version: { increment: 1 } },
          });
        else if (refund.bookingId)
          await tx.booking.update({
            where: { id: refund.bookingId },
            data: { paymentStatus: 'REFUNDED', version: { increment: 1 } },
          });
      }
      if (refund.flightBookingId)
        await tx.outboxEvent.create({
          data: {
            kind: 'FLIGHT_REFUND_EMAIL',
            aggregateId: refund.flightBookingId,
            dedupeKey: `flight-refund-email:${refund.id}`,
          },
        });
      if (refund.packageOfferId)
        await tx.outboxEvent.create({
          data: {
            kind: 'PACKAGE_REFUND_EMAIL',
            aggregateId: refund.packageOfferId,
            dedupeKey: 'package-refund-email:' + refund.id,
          },
        });
      if (refund.bookingId)
        await tx.outboxEvent.create({
          data: {
            kind: 'REFUND_STATUS_EMAIL',
            aggregateId: refund.bookingId,
            dedupeKey: `refund-status:${refund.id}`,
          },
        });
      await tx.auditLog.create({
        data: {
          bookingId: refund.bookingId,
          action: 'refund.succeeded',
          metadata: {
            refundId: refund.id,
            ...(refund.packageOfferId ? { packageOfferId: refund.packageOfferId } : {}),
            ...(refund.flightBookingId ? { flightBookingId: refund.flightBookingId } : {}),
          },
        },
      });
    });
  }

  private async applyVerifiedEvent(
    event: VerifiedPaymentEvent,
    payloadHash: string,
    expiredUncaptured = false,
  ) {
    try {
      await this.database.$transaction(async (tx) => {
        // Serialize the first session binding with checkout creation, recovery
        // and other verified events before testing the provider identity.
        await tx.$queryRaw`SELECT id FROM "Payment" WHERE id=${event.paymentId}::uuid FOR UPDATE`;
        const payment = await tx.payment.findUnique({
          where: { id: event.paymentId },
        });
        if (!payment || payment.provider !== this.provider.name) {
          throw new DomainError('PAYMENT_NOT_FOUND', 'Payment not found.', 404);
        }
        if (
          !matchesBooking(payment, event) ||
          payment.amount !== event.amount ||
          payment.currency !== event.currency ||
          (payment.providerPaymentId !== null &&
            payment.providerPaymentId !== event.providerPaymentId)
        ) {
          throw new DomainError(
            'PAYMENT_EVENT_MISMATCH',
            'Payment event does not match the reserved payment.',
            409,
          );
        }
        await tx.paymentEvent.create({
          data: {
            provider: this.provider.name,
            providerEventId: event.id,
            paymentId: payment.id,
            type: event.type,
            payloadHash,
          },
        });
        if (event.type === 'payment.succeeded') {
          const applied = await tx.payment.updateMany({
            where: { id: payment.id, status: { in: ['PAYMENT_PENDING', 'PAYMENT_FAILED'] } },
            data: {
              status: 'PAYMENT_SUCCEEDED',
              providerPaymentId: event.providerPaymentId,
              requiresReconciliation: false,
            },
          });
          if (applied.count === 1 && payment.flightBookingId) {
            await tx.flightBooking.update({
              where: { id: payment.flightBookingId },
              data: {
                paymentStatus: 'PAYMENT_SUCCEEDED',
                status: 'AWAITING_FULFILLMENT',
                version: { increment: 1 },
              },
            });
            await tx.outboxEvent.create({
              data: {
                kind: 'FLIGHT_FULFILLMENT',
                aggregateId: payment.flightBookingId,
                dedupeKey: `flight-fulfillment:${payment.flightBookingId}`,
              },
            });
            await tx.outboxEvent.create({
              data: {
                kind: 'FLIGHT_PAYMENT_EMAIL',
                aggregateId: payment.flightBookingId,
                dedupeKey: `flight-payment-email:${payment.id}`,
              },
            });
          } else if (applied.count === 1 && payment.packageOfferId) {
            await tx.outboxEvent.create({
              data: {
                kind: 'PACKAGE_PAYMENT_EMAIL',
                aggregateId: payment.packageOfferId,
                dedupeKey: 'package-payment-email:' + payment.id,
              },
            });
          } else if (applied.count === 1 && payment.bookingId) {
            await tx.booking.update({
              where: { id: payment.bookingId },
              data: { paymentStatus: 'PAYMENT_SUCCEEDED', version: { increment: 1 } },
            });
            await tx.outboxEvent.create({
              data: {
                kind: 'BOOKING_FULFILLMENT',
                aggregateId: payment.bookingId,
                dedupeKey: `booking-fulfillment:${payment.bookingId}`,
              },
            });
            await tx.outboxEvent.create({
              data: {
                kind: 'PAYMENT_RECEIPT_EMAIL',
                aggregateId: payment.bookingId,
                dedupeKey: `payment-receipt:${payment.id}`,
              },
            });
          }
        } else {
          const applied = await tx.payment.updateMany({
            where: {
              id: payment.id,
              status: 'PAYMENT_PENDING',
              ...(expiredUncaptured ? { captureDispatchedAt: null } : {}),
            },
            data: {
              status: 'PAYMENT_FAILED',
              providerPaymentId: event.providerPaymentId,
              requiresReconciliation: false,
            },
          });
          if (applied.count === 1)
            await tx.outboxEvent.create({
              data: {
                kind: 'PAYMENT_FAILED_EMAIL',
                aggregateId: payment.id,
                dedupeKey: 'payment-failed-email:' + payment.id,
                availableAt: new Date(Date.now() + 5 * 60_000),
              },
            });
          if (applied.count === 1 && payment.flightBookingId)
            await tx.flightBooking.update({
              where: { id: payment.flightBookingId },
              data: { paymentStatus: 'PAYMENT_FAILED', version: { increment: 1 } },
            });
          else if (applied.count === 1 && payment.bookingId)
            await tx.booking.update({
              where: { id: payment.bookingId },
              data: { paymentStatus: 'PAYMENT_FAILED', version: { increment: 1 } },
            });
        }
        await tx.auditLog.create({
          data: {
            bookingId: payment.bookingId,
            action: event.type,
            metadata: {
              paymentId: payment.id,
              eventId: event.id,
              ...(payment.packageOfferId ? { packageOfferId: payment.packageOfferId } : {}),
              ...(payment.flightBookingId ? { flightBookingId: payment.flightBookingId } : {}),
            },
          },
        });
      });
      return { received: true as const, duplicate: false };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.database.paymentEvent.findUnique({
          where: {
            provider_providerEventId: { provider: this.provider.name, providerEventId: event.id },
          },
        });
        if (existing?.paymentId === event.paymentId && existing.payloadHash === payloadHash) {
          return { received: true as const, duplicate: true };
        }
        throw new DomainError(
          'PAYMENT_EVENT_CONFLICT',
          'A payment event identifier was reused with different data.',
          409,
        );
      }
      throw error;
    }
  }
}
