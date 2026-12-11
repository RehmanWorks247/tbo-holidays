import { createHash } from 'node:crypto';

import type { PaymentMethodsResponse } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
} from './payment-provider';
import {
  minorUnits,
  PaypalClient,
  paypalId,
  paypalMismatch,
  paypalMoney,
  paypalOrder,
} from './paypal-client';

const refundSchema = z.object({
  id: paypalId,
  status: z.enum(['COMPLETED', 'PENDING', 'FAILED', 'CANCELLED']),
  invoice_id: z.string(),
  amount: paypalMoney,
});
const currencies = new Set(['GBP', 'EUR', 'USD']);
const money = (amount: number, currency: string) => ({
  currency_code: currency,
  value: (amount / 100).toFixed(2),
});
const requestKey = (purpose: string, id: string) =>
  createHash('sha256')
    .update(purpose + ':' + id)
    .digest('hex')
    .slice(0, 38);
const invalidSignature = () =>
  new DomainError('INVALID_WEBHOOK_SIGNATURE', 'PayPal notification could not be verified.', 401);

@Injectable()
export class PaypalPaymentProvider implements PaymentProvider {
  readonly name = 'paypal';
  private readonly client: PaypalClient;
  constructor(private readonly config: ConfigService<Environment, true>) {
    this.client = new PaypalClient(config);
  }

  assertConfigured(product: BookingProduct = 'hotel') {
    if (
      product === 'package' ||
      !this.config.get('JOBS_ENABLED', { infer: true }) ||
      !this.config.get(product === 'flight' ? 'TBO_AIR_BOOKINGS_ENABLED' : 'TBO_BOOKINGS_ENABLED', {
        infer: true,
      })
    )
      throw new DomainError('CHECKOUT_UNAVAILABLE', 'Booking checkout is unavailable.', 503);
  }
  methods(currency: string, product: BookingProduct = 'hotel'): PaymentMethodsResponse {
    let available = currencies.has(currency);
    try {
      this.assertConfigured(product);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      available = false;
    }
    return {
      provider: 'paypal',
      checkoutAvailable: available,
      methods: available ? [{ id: 'paypal', label: 'PayPal', installments: false }] : [],
      eligibility: 'confirmed_at_checkout',
      ...(!available ? { reason: 'CHECKOUT_UNAVAILABLE' } : {}),
    };
  }

  async createPayment(input: CreatePaymentInput) {
    this.assertConfigured(input.product);
    if (!currencies.has(input.currency)) throw paypalMismatch();
    const returnUrl =
      this.config.get('WEB_ORIGIN', { infer: true }) +
      (input.product === 'flight' ? '/account/flights/' : '/booking/') +
      input.bookingId;
    const created = await this.client.call(
      z.object({
        id: paypalId,
        links: z.array(z.object({ rel: z.string(), href: z.url() })).optional(),
      }),
      '/v2/checkout/orders',
      JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            reference_id: input.bookingId,
            custom_id: input.paymentId,
            amount: money(input.amount, input.currency),
            payee: { merchant_id: this.config.get('PAYPAL_MERCHANT_ID', { infer: true }) },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              user_action: 'PAY_NOW',
              shipping_preference: 'NO_SHIPPING',
              return_url: returnUrl + '?payment=returned',
              cancel_url: returnUrl,
            },
          },
        },
      }),
      requestKey('order', input.paymentId),
    );
    const order = await this.order(created.id);
    const lookup = this.lookup(order);
    const href = (created.links ?? order.links)?.find((link) =>
      ['payer-action', 'approve'].includes(link.rel),
    )?.href;
    const url = href ? URL.parse(href) : null;
    if (
      !url ||
      url.origin !== this.client.checkoutOrigin ||
      url.username ||
      url.password ||
      lookup.paymentId !== input.paymentId ||
      lookup.bookingId !== input.bookingId ||
      lookup.amount !== input.amount ||
      lookup.currency !== input.currency
    )
      throw paypalMismatch();
    return {
      providerPaymentId: order.id,
      redirectUrl: url.href,
      expiresAt: new Date(Date.now() + 30 * 60_000),
    };
  }

  private async order(id: string) {
    if (!paypalId.safeParse(id).success) throw paypalMismatch();
    const order = await this.client.call(paypalOrder, '/v2/checkout/orders/' + id);
    if (
      order.id !== id ||
      order.purchase_units[0].payee.merchant_id !==
        this.config.get('PAYPAL_MERCHANT_ID', { infer: true })
    )
      throw paypalMismatch();
    return order;
  }
  private lookup(order: z.infer<typeof paypalOrder>): PaymentLookup {
    const unit = order.purchase_units[0];
    if (unit.payee.merchant_id !== this.config.get('PAYPAL_MERCHANT_ID', { infer: true }))
      throw paypalMismatch();
    const captures = unit.payments?.captures ?? [];
    const capture = captures[0];
    if (
      captures.length > 1 ||
      (capture &&
        (minorUnits(capture.amount) !== minorUnits(unit.amount) ||
          capture.amount.currency_code !== unit.amount.currency_code))
    )
      throw paypalMismatch();
    let status: PaymentLookup['status'] = 'pending';
    if (
      capture?.status === 'COMPLETED' &&
      capture.final_capture &&
      order.status === 'COMPLETED' &&
      !unit.payments?.refunds?.length
    )
      status = 'succeeded';
    else if (
      capture?.status === 'DECLINED' ||
      capture?.status === 'DENIED' ||
      (!capture && order.status === 'VOIDED')
    )
      status = 'failed';
    return {
      providerPaymentId: order.id,
      paymentId: unit.custom_id,
      bookingId: unit.reference_id,
      amount: minorUnits(unit.amount),
      currency: unit.amount.currency_code,
      status,
      uncaptured:
        captures.length === 0 &&
        ['CREATED', 'PAYER_ACTION_REQUIRED', 'APPROVED', 'SAVED'].includes(order.status),
      approvedForCapture: order.status === 'APPROVED' && captures.length === 0,
    };
  }
  async verifyPayment(id: string) {
    return this.lookup(await this.order(id));
  }
  async captureApproved(id: string, paymentId: string) {
    const response = await this.client.call(
      z.object({ id: paypalId }),
      '/v2/checkout/orders/' + paypalId.parse(id) + '/capture',
      '{}',
      requestKey('capture', paymentId),
    );
    if (response.id !== id) throw paypalMismatch();
  }

  async verifyWebhook(
    raw: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ) {
    const get = (name: string) => {
      const value = headers['paypal-' + name];
      if (typeof value !== 'string' || !value.length) throw invalidSignature();
      return value;
    };
    const cert = URL.parse(get('cert-url'));
    if (
      !cert ||
      cert.protocol !== 'https:' ||
      cert.username ||
      cert.password ||
      ![
        'api.paypal.com',
        'api-m.paypal.com',
        'api.sandbox.paypal.com',
        'api-m.sandbox.paypal.com',
      ].includes(cert.host) ||
      !cert.pathname.startsWith('/v1/notifications/certs/')
    )
      throw invalidSignature();
    const fields = {
      auth_algo: get('auth-algo'),
      cert_url: cert.href,
      transmission_id: get('transmission-id'),
      transmission_sig: get('transmission-sig'),
      transmission_time: get('transmission-time'),
      webhook_id: this.config.get('PAYPAL_WEBHOOK_ID', { infer: true }),
    };
    let data: unknown;
    const body = raw.toString('utf8');
    try {
      data = JSON.parse(body);
    } catch {
      throw invalidSignature();
    }
    const event = z
      .object({ id: paypalId, event_type: z.string(), resource: z.unknown() })
      .safeParse(data);
    if (!event.success) throw invalidSignature();
    // Embed the original event bytes in PayPal's postback envelope.
    const verification = await this.client.call(
      z.object({ verification_status: z.string() }),
      '/v1/notifications/verify-webhook-signature',
      JSON.stringify(fields).slice(0, -1) + ',"webhook_event":' + body + '}',
    );
    if (verification.verification_status !== 'SUCCESS') throw invalidSignature();
    let orderId: string;
    if (event.data.event_type === 'CHECKOUT.ORDER.APPROVED') {
      const approved = z.object({ id: paypalId }).safeParse(event.data.resource);
      if (!approved.success) throw paypalMismatch();
      orderId = approved.data.id;
    } else if (
      [
        'PAYMENT.CAPTURE.COMPLETED',
        'PAYMENT.CAPTURE.DENIED',
        'PAYMENT.CAPTURE.PENDING',
        'PAYMENT.CAPTURE.DECLINED',
      ].includes(event.data.event_type)
    ) {
      const capture = z
        .object({ supplementary_data: z.object({ related_ids: z.object({ order_id: paypalId }) }) })
        .safeParse(event.data.resource);
      if (!capture.success) throw paypalMismatch();
      orderId = capture.data.supplementary_data.related_ids.order_id;
    } else return null;
    return { type: 'payment.refresh' as const, id: event.data.id, providerPaymentId: orderId };
  }

  private refundOutcome(refund: z.infer<typeof refundSchema>, input: RefundInput): RefundLookup {
    if (
      refund.invoice_id !== requestKey('refund', input.idempotencyKey) ||
      minorUnits(refund.amount) !== input.amount ||
      refund.amount.currency_code !== input.currency
    )
      throw paypalMismatch();
    return {
      providerRefundId: refund.id,
      status:
        refund.status === 'COMPLETED'
          ? 'succeeded'
          : refund.status === 'PENDING'
            ? 'pending'
            : 'failed',
    };
  }
  async refundPayment(input: RefundInput) {
    const order = await this.order(input.providerPaymentId);
    const result = this.lookup(order);
    const capture = order.purchase_units[0].payments?.captures?.[0];
    if (
      !capture ||
      result.status !== 'succeeded' ||
      result.currency !== input.currency ||
      result.amount < input.amount ||
      input.originalPackage
    )
      throw paypalMismatch();
    const key = requestKey('refund', input.idempotencyKey);
    return this.refundOutcome(
      await this.client.call(
        refundSchema,
        '/v2/payments/captures/' + capture.id + '/refund',
        JSON.stringify({ amount: money(input.amount, input.currency), invoice_id: key }),
        key,
      ),
      input,
    );
  }
  async findRefund(input: RefundInput & { providerRefundId?: string }) {
    const order = await this.order(input.providerPaymentId);
    for (const item of order.purchase_units[0].payments?.refunds ?? []) {
      if (input.providerRefundId && item.id !== input.providerRefundId) continue;
      const refund = await this.client.call(refundSchema, '/v2/payments/refunds/' + item.id);
      if (refund.id !== item.id) throw paypalMismatch();
      if (refund.invoice_id === requestKey('refund', input.idempotencyKey))
        return this.refundOutcome(refund, input);
    }
    return null;
  }
}
