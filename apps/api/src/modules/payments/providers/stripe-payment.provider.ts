import type { PaymentMethod, PaymentMethodsResponse } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { z } from 'zod';

import { DomainError } from '../../../common/errors/domain-error';
import type { Environment } from '../../../config/environment';
import type {
  BookingProduct,
  CreatePaymentInput,
  PaymentLookup,
  PaymentProvider,
  RefundInput,
  RefundLookup,
  VerifiedPaymentEvent,
} from './payment-provider';
import {
  stripeRefundSchema,
  type StripeSession,
  stripeSessionSchema,
} from './stripe-payment.schemas';

const methods: PaymentMethod[] = [
  { id: 'card', label: 'Credit or debit card', installments: false },
  { id: 'klarna', label: 'Klarna', installments: true },
  { id: 'paypal', label: 'PayPal', installments: false },
];
const flexibleCurrencies = new Set(['USD', 'EUR', 'GBP']);

@Injectable()
export class StripePaymentProvider implements PaymentProvider {
  readonly name = 'stripe';
  private client?: Stripe;

  constructor(private readonly config: ConfigService<Environment, true>) {}

  assertConfigured(product: BookingProduct = 'hotel'): void {
    this.stripe();
    if (!this.config.get('STRIPE_WEBHOOK_SECRET', { infer: true }))
      throw new DomainError(
        'PAYMENT_NOT_CONFIGURED',
        'Payment verification is not configured.',
        503,
      );
    if (
      !this.config.get(
        (
          {
            package: 'TBO_PACKAGE_PAYMENTS_ENABLED',
            flight: 'TBO_AIR_BOOKINGS_ENABLED',
            hotel: 'TBO_BOOKINGS_ENABLED',
          } as const
        )[product],
        {
          infer: true,
        },
      ) ||
      !this.config.get('JOBS_ENABLED', { infer: true })
    )
      throw new DomainError('CHECKOUT_UNAVAILABLE', 'Booking checkout is not available yet.', 503);
  }

  async verifyMerchant(accountId: string, environment: string, requireCharges = false) {
    const live = /^(sk|rk)_live_/.test(this.config.get('STRIPE_SECRET_KEY', { infer: true }) ?? '');
    if (
      (environment !== 'production' && environment !== 'staging') ||
      live !== (environment === 'production')
    )
      throw new DomainError(
        'PACKAGE_MERCHANT_MISMATCH',
        'The original payment environment is unavailable.',
        409,
      );
    const account = await this.remote(() => this.stripe().accounts.retrieveCurrent());
    if (
      account.id !== accountId ||
      (requireCharges &&
        (account.charges_enabled !== true || (live && account.payouts_enabled !== true)))
    )
      throw new DomainError(
        'PACKAGE_MERCHANT_MISMATCH',
        'The approved Stripe account is unavailable.',
        409,
      );
  }

  methods(currency: string, product: BookingProduct = 'hotel'): PaymentMethodsResponse {
    try {
      this.assertConfigured(product);
      const enabled = this.config.get('STRIPE_PAYMENT_METHODS', { infer: true }).split(',');
      const available = methods.filter(
        (method) =>
          enabled.includes(method.id) &&
          (method.id === 'card' || (product !== 'hotel' && flexibleCurrencies.has(currency))),
      );
      return {
        provider: 'stripe',
        checkoutAvailable: available.length > 0,
        methods: available,
        eligibility: 'confirmed_at_checkout',
      };
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      return {
        provider: 'stripe',
        checkoutAvailable: false,
        methods: [],
        eligibility: 'confirmed_at_checkout',
        reason: error.code,
      };
    }
  }

  async createPayment(input: CreatePaymentInput) {
    this.assertConfigured(input.product);
    const eligible = this.methods(input.currency, input.product);
    if (!eligible.methods.length)
      throw new DomainError(
        'PAYMENT_METHOD_UNAVAILABLE',
        'No payment method supports this currency.',
        409,
      );
    const origin = this.config.get('WEB_ORIGIN', { infer: true });
    const path = { flight: 'account/flights', hotel: 'booking', package: 'account/packages' }[
      input.product ?? 'hotel'
    ];
    const bookingUrl = origin + '/' + path + '/' + input.bookingId;
    const metadata = {
      paymentId: input.paymentId,
      bookingId: input.bookingId,
      ...(input.merchantAccountId ? { merchantAccountId: input.merchantAccountId } : {}),
    };
    const session = await this.remote(async () =>
      this.parseSession(
        await this.stripe().checkout.sessions.create(
          {
            mode: 'payment',
            client_reference_id: input.paymentId,
            metadata,
            payment_intent_data: {
              metadata,
            },
            allowed_payment_method_types: eligible.methods.map((method) => method.id),
            ...((input.product ?? 'hotel') === 'hotel'
              ? { billing_address_collection: 'required' as const }
              : {}),
            success_url:
              input.product === 'package' ? bookingUrl : `${bookingUrl}?payment=returned`,
            cancel_url: bookingUrl,
            // Stripe measures its 30-minute minimum at receipt, after request transit.
            expires_at: Math.ceil(Date.now() / 1000) + 31 * 60,
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: input.currency.toLowerCase(),
                  unit_amount: input.amount,
                  product_data: {
                    name: {
                      flight: 'Flight reservation',
                      hotel: 'Hotel reservation',
                      package: 'Package holiday reservation',
                    }[input.product ?? 'hotel'],
                  },
                },
              },
            ],
          },
          { idempotencyKey: input.idempotencyKey },
        ),
      ),
    );
    if (
      session.metadata.paymentId !== input.paymentId ||
      session.metadata.bookingId !== input.bookingId ||
      session.metadata.merchantAccountId !== input.merchantAccountId ||
      session.amount_total !== input.amount ||
      session.currency.toUpperCase() !== input.currency ||
      !session.url ||
      new URL(session.url).origin !== 'https://checkout.stripe.com' ||
      !!new URL(session.url).username ||
      !!new URL(session.url).password
    )
      throw new DomainError(
        'PAYMENT_RESPONSE_MISMATCH',
        'The checkout response could not be verified.',
        502,
      );
    return {
      providerPaymentId: session.id,
      redirectUrl: session.url,
      expiresAt: new Date(session.expires_at * 1000),
    };
  }

  async verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Promise<VerifiedPaymentEvent | null> {
    const signature = headers['stripe-signature'];
    const secret = this.config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
    if (typeof signature !== 'string' || !secret)
      throw new DomainError(
        'INVALID_WEBHOOK_SIGNATURE',
        'Webhook signature verification failed.',
        401,
      );
    let event: Stripe.Event;
    try {
      event = this.stripe().webhooks.constructEvent(rawBody, signature, secret, 300);
      if (Math.abs(Date.now() / 1000 - Number(signature.match(/(?:^|,)t=(\d+)/)?.[1])) > 300)
        throw new Error('Webhook timestamp is outside tolerance.');
    } catch {
      throw new DomainError(
        'INVALID_WEBHOOK_SIGNATURE',
        'Webhook signature verification failed.',
        401,
      );
    }
    if (
      ![
        'checkout.session.completed',
        'checkout.session.async_payment_succeeded',
        'checkout.session.async_payment_failed',
        'checkout.session.expired',
      ].includes(event.type)
    )
      return null;
    const session = this.parseSession(event.data.object);
    if (event.livemode !== session.livemode)
      throw new DomainError(
        'PAYMENT_MODE_MISMATCH',
        'The payment mode could not be verified.',
        409,
      );
    if (event.type === 'checkout.session.completed' && session.payment_status !== 'paid')
      return null;
    const succeeded = session.payment_status === 'paid';
    if (event.type === 'checkout.session.async_payment_succeeded' && !succeeded)
      throw new DomainError(
        'PAYMENT_EVENT_MISMATCH',
        'The payment event could not be verified.',
        409,
      );
    return {
      id: event.id,
      paymentId: session.metadata.paymentId,
      bookingId: session.metadata.bookingId,
      ...(session.metadata.merchantAccountId
        ? { merchantAccountId: session.metadata.merchantAccountId }
        : {}),
      providerPaymentId: session.id,
      amount: session.amount_total,
      currency: session.currency.toUpperCase(),
      type: succeeded ? 'payment.succeeded' : 'payment.failed',
    };
  }

  async expireCheckout(input: {
    providerPaymentId: string;
    paymentId: string;
    bookingId: string;
    amount: number;
    currency: string;
  }) {
    await this.remote(async () => {
      const sessions = this.stripe().checkout.sessions;
      const session = this.parseSession(await sessions.retrieve(input.providerPaymentId));
      if (
        session.id !== input.providerPaymentId ||
        session.metadata.paymentId !== input.paymentId ||
        session.metadata.bookingId !== input.bookingId ||
        session.amount_total !== input.amount ||
        session.currency.toUpperCase() !== input.currency
      )
        throw new DomainError(
          'PAYMENT_EVENT_MISMATCH',
          'The checkout does not match this flight booking.',
          409,
        );
      if (session.status === 'open' && session.payment_status === 'unpaid')
        await sessions.expire(
          session.id,
          {},
          { idempotencyKey: 'flight-expiry:' + input.paymentId },
        );
    });
  }
  async verifyPayment(providerPaymentId: string): Promise<PaymentLookup> {
    return this.remote(async () =>
      this.toLookup(
        this.parseSession(await this.stripe().checkout.sessions.retrieve(providerPaymentId)),
      ),
    );
  }

  async findPayment(input: { paymentId: string; createdAt: Date }): Promise<PaymentLookup | null> {
    return this.remote(async () => {
      let startingAfter: string | undefined;
      let found: PaymentLookup | null = null;
      for (let page = 0; page < 20; page++) {
        const list = await this.stripe().checkout.sessions.list({
          limit: 100,
          created: {
            gte: Math.floor(input.createdAt.getTime() / 1000) - 60,
            lte: Math.floor(input.createdAt.getTime() / 1000) + 300,
          },
          ...(startingAfter ? { starting_after: startingAfter } : {}),
        });
        const matches = list.data.filter(
          (session) => session.metadata?.paymentId === input.paymentId,
        );
        if (matches.length > 1 || (matches.length && found))
          throw new DomainError(
            'PAYMENT_LOOKUP_AMBIGUOUS',
            'Payment requires operator review.',
            503,
          );
        // A lost creation reply can only be recovered from a unique session
        // across the entire bounded lookup window, including later pages.
        if (matches[0]) found = this.toLookup(this.parseSession(matches[0]));
        if (!list.has_more) return found;
        startingAfter = list.data.at(-1)?.id;
        if (!startingAfter) break;
      }
      throw new DomainError(
        'PAYMENT_LOOKUP_INCOMPLETE',
        'Payment lookup requires operator review.',
        503,
      );
    });
  }

  async refundPayment(input: RefundInput): Promise<RefundLookup> {
    return this.remote(async () => {
      const paymentIntent = await this.refundTarget(input);
      return this.parseRefund(
        await this.stripe().refunds.create(
          {
            payment_intent: paymentIntent,
            amount: input.amount,
            metadata: { refundKey: input.idempotencyKey },
          },
          { idempotencyKey: input.idempotencyKey },
        ),
        input,
        paymentIntent,
      );
    });
  }

  async findRefund(
    input: RefundInput & { providerRefundId?: string },
  ): Promise<RefundLookup | null> {
    return this.remote(async () => {
      const paymentIntent = await this.refundTarget(input);
      if (input.providerRefundId)
        return this.parseRefund(
          await this.stripe().refunds.retrieve(input.providerRefundId),
          input,
          paymentIntent,
        );
      let startingAfter: string | undefined;
      for (let page = 0; page < 20; page++) {
        const list = await this.stripe().refunds.list({
          payment_intent: paymentIntent,
          limit: 100,
          ...(startingAfter ? { starting_after: startingAfter } : {}),
        });
        const match = list.data.find(
          (refund) => refund.metadata?.refundKey === input.idempotencyKey,
        );
        if (match) return this.parseRefund(match, input, paymentIntent);
        if (!list.has_more) return null;
        startingAfter = list.data.at(-1)?.id;
        if (!startingAfter) break;
      }
      throw new DomainError(
        'REFUND_LOOKUP_INCOMPLETE',
        'Refund lookup requires operator review.',
        503,
      );
    });
  }

  private async refundTarget(input: RefundInput): Promise<string> {
    const original = input.originalBooking ?? input.originalPackage;
    const bookingId = input.originalBooking?.bookingId ?? input.originalPackage?.offerId;
    const session = this.parseSession(
      await this.stripe().checkout.sessions.retrieve(input.providerPaymentId),
    );
    if (
      !original ||
      (input.originalBooking && input.originalPackage) ||
      session.id !== input.providerPaymentId ||
      session.metadata.paymentId !== original.paymentId ||
      session.metadata.bookingId !== bookingId ||
      session.metadata.merchantAccountId !== input.originalPackage?.merchantAccountId ||
      session.amount_total !== original.grossAmount ||
      session.payment_status !== 'paid' ||
      session.currency.toUpperCase() !== input.currency ||
      !Number.isSafeInteger(input.amount) ||
      input.amount <= 0 ||
      input.amount > session.amount_total ||
      !session.payment_intent
    )
      throw new DomainError(
        'REFUND_PAYMENT_MISMATCH',
        'The original payment could not be verified.',
        409,
      );
    return typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent.id;
  }

  private parseRefund(raw: unknown, input: RefundInput, paymentIntent: string): RefundLookup {
    const refund = stripeRefundSchema.parse(raw);
    const intent =
      typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent.id;
    if (
      refund.amount !== input.amount ||
      refund.currency.toUpperCase() !== input.currency ||
      refund.metadata.refundKey !== input.idempotencyKey ||
      intent !== paymentIntent
    )
      throw new DomainError('REFUND_RESPONSE_MISMATCH', 'The refund could not be verified.', 409);
    return {
      providerRefundId: refund.id,
      status:
        refund.status === 'succeeded'
          ? 'succeeded'
          : ['failed', 'canceled'].includes(refund.status)
            ? 'failed'
            : 'pending',
    };
  }

  private parseSession(raw: unknown): StripeSession {
    const parsed = stripeSessionSchema.safeParse(raw);
    if (!parsed.success)
      throw new DomainError(
        'PAYMENT_RESPONSE_INVALID',
        'The payment response could not be verified.',
        502,
      );
    const session = parsed.data;
    const live = /^(?:sk|rk)_live_/.test(
      this.config.get('STRIPE_SECRET_KEY', { infer: true }) ?? '',
    );
    if (session.client_reference_id !== session.metadata.paymentId || session.livemode !== live)
      throw new DomainError(
        'PAYMENT_IDENTITY_MISMATCH',
        'The payment identity could not be verified.',
        409,
      );
    return session;
  }

  private toLookup(session: StripeSession): PaymentLookup {
    const url = session.url ? URL.parse(session.url) : null;
    const expiresAt = new Date(session.expires_at * 1000);
    const openCheckout =
      session.status === 'open' &&
      session.payment_status === 'unpaid' &&
      url?.origin === 'https://checkout.stripe.com' &&
      !url.username &&
      !url.password &&
      expiresAt > new Date()
        ? { redirectUrl: url.href, expiresAt }
        : undefined;
    return {
      providerPaymentId: session.id,
      paymentId: session.metadata.paymentId,
      bookingId: session.metadata.bookingId,
      ...(session.metadata.merchantAccountId
        ? { merchantAccountId: session.metadata.merchantAccountId }
        : {}),
      ...(openCheckout ? { openCheckout } : {}),
      amount: session.amount_total,
      currency: session.currency.toUpperCase(),
      status:
        session.payment_status === 'paid'
          ? 'succeeded'
          : session.status === 'expired'
            ? 'failed'
            : 'pending',
    };
  }

  private stripe(): Stripe {
    const key = this.config.get('STRIPE_SECRET_KEY', { infer: true });
    if (!key) throw new DomainError('PAYMENT_NOT_CONFIGURED', 'Payments are not configured.', 503);
    this.client ??= new Stripe(key, {
      timeout: this.config.get('STRIPE_API_TIMEOUT_MS', { infer: true }),
      maxNetworkRetries: 0,
    });
    return this.client;
  }

  private async remote<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError(
        error instanceof z.ZodError ? 'PAYMENT_RESPONSE_INVALID' : 'PAYMENT_PROVIDER_UNAVAILABLE',
        'The payment provider response could not be verified. The outcome will be checked.',
        503,
      );
    }
  }
}
