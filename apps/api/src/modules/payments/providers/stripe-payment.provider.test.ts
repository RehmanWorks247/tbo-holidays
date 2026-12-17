import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../../config/environment';
import { StripePaymentProvider } from './stripe-payment.provider';

const paymentId = '10bc87de-a877-44bf-aab5-b639e569bc13';
const bookingId = '20bc87de-a877-44bf-aab5-b639e569bc13';
const webhookSecret = 'whsec_synthetic_test_only';
const sdk = new Stripe('sk_test_synthetic_test_only');
const session = {
  id: 'cs_test_booking',
  object: 'checkout.session',
  mode: 'payment',
  client_reference_id: paymentId,
  metadata: { paymentId, bookingId },
  amount_total: 12500,
  currency: 'usd',
  payment_status: 'paid',
  status: 'complete',
  payment_intent: 'pi_booking',
  url: 'https://checkout.stripe.com/c/pay/cs_test_booking',
  expires_at: Math.floor(Date.now() / 1000) + 1800,
  livemode: false,
};

function provider(extra: Partial<Environment> = {}) {
  return new StripePaymentProvider(
    new ConfigService<Environment, true>({
      STRIPE_SECRET_KEY: 'sk_test_synthetic_test_only',
      STRIPE_WEBHOOK_SECRET: webhookSecret,
      STRIPE_PAYMENT_METHODS: 'card,klarna,paypal',
      STRIPE_API_TIMEOUT_MS: 1000,
      TBO_BOOKINGS_ENABLED: true,
      JOBS_ENABLED: true,
      WEB_ORIGIN: 'https://hotels.example',
      ...extra,
    }),
  );
}

function signedEvent(
  object: unknown = session,
  type = 'checkout.session.completed',
  timestamp = Math.floor(Date.now() / 1000),
) {
  const raw = Buffer.from(
    JSON.stringify({ id: 'evt_test', object: 'event', type, livemode: false, data: { object } }),
  );
  return {
    raw,
    headers: {
      'stripe-signature': sdk.webhooks.generateTestHeaderString({
        payload: raw.toString(),
        secret: webhookSecret,
        timestamp,
      }),
    },
  };
}

describe('Stripe hosted payment boundary', () => {
  it('verifies exact raw signatures before accepting paid checkout sessions', async () => {
    const event = signedEvent();
    await expect(provider().verifyWebhook(event.raw, event.headers)).resolves.toEqual({
      id: 'evt_test',
      paymentId,
      bookingId,
      providerPaymentId: session.id,
      amount: 12500,
      currency: 'USD',
      type: 'payment.succeeded',
    });
    await expect(
      provider().verifyWebhook(Buffer.from(`${event.raw.toString()} `), event.headers),
    ).rejects.toMatchObject({ code: 'INVALID_WEBHOOK_SIGNATURE' });
  });

  it('rejects stale/future signatures, identity mismatch and mismatched environment', async () => {
    for (const timestamp of [
      Math.floor(Date.now() / 1000) - 600,
      Math.floor(Date.now() / 1000) + 600,
    ]) {
      const event = signedEvent(session, undefined, timestamp);
      await expect(provider().verifyWebhook(event.raw, event.headers)).rejects.toMatchObject({
        code: 'INVALID_WEBHOOK_SIGNATURE',
      });
    }
    for (const object of [
      { ...session, client_reference_id: bookingId },
      { ...session, livemode: true },
    ]) {
      const event = signedEvent(object);
      await expect(provider().verifyWebhook(event.raw, event.headers)).rejects.toMatchObject({
        code: 'PAYMENT_IDENTITY_MISMATCH',
      });
    }
  });

  it('ignores unrelated signed events and unpaid session completion', async () => {
    for (const event of [
      signedEvent({}, 'customer.created'),
      signedEvent({ ...session, payment_status: 'unpaid' }),
    ])
      await expect(provider().verifyWebhook(event.raw, event.headers)).resolves.toBeNull();
  });

  it('returns only a valid open Stripe URL and preserves the hotel identity on lookup', async () => {
    const open = { ...session, status: 'open', payment_status: 'unpaid' };
    const retrieve = vi.fn().mockResolvedValueOnce(open);
    const adapter = provider();
    Object.defineProperty(adapter, 'client', { value: { checkout: { sessions: { retrieve } } } });
    await expect(adapter.verifyPayment(session.id)).resolves.toMatchObject({
      paymentId,
      bookingId,
      status: 'pending',
      openCheckout: {
        redirectUrl: session.url,
        expiresAt: new Date(session.expires_at * 1000),
      },
    });
    for (const response of [
      session,
      { ...open, status: 'expired' },
      { ...open, expires_at: 1 },
      { ...open, url: 'https://other.example/checkout' },
      { ...open, url: 'https://untrusted@checkout.stripe.com/checkout' },
    ]) {
      retrieve.mockResolvedValueOnce(response);
      expect(await adapter.verifyPayment(session.id)).not.toHaveProperty('openCheckout');
    }
  });

  it('does not recover an ambiguous payment split across Stripe result pages', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ data: [session], has_more: true })
      .mockResolvedValueOnce({ data: [{ ...session, id: 'cs_other' }], has_more: false });
    const adapter = provider();
    Object.defineProperty(adapter, 'client', { value: { checkout: { sessions: { list } } } });
    await expect(adapter.findPayment({ paymentId, createdAt: new Date() })).rejects.toMatchObject({
      code: 'PAYMENT_LOOKUP_AMBIGUOUS',
    });
    expect(list).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ starting_after: session.id }),
    );
  });

  it('matches the original hotel session before issuing or locating a partial refund', async () => {
    const adapter = provider();
    const retrieve = vi.fn().mockResolvedValue(session);
    const refund = {
      id: 're_partial',
      payment_intent: session.payment_intent,
      metadata: { refundKey: 'refund-key' },
      amount: 7500,
      currency: session.currency,
      status: 'succeeded',
    };
    const refunds = {
      create: vi.fn().mockResolvedValue(refund),
      list: vi.fn().mockResolvedValue({ data: [refund], has_more: false }),
    };
    Object.defineProperty(adapter, 'client', {
      value: { checkout: { sessions: { retrieve } }, refunds },
    });
    const input = {
      originalBooking: { paymentId, bookingId, grossAmount: session.amount_total },
      providerPaymentId: session.id,
      amount: refund.amount,
      currency: 'USD',
      idempotencyKey: refund.metadata.refundKey,
    };
    for (const wrong of [
      { ...session, id: 'cs_other' },
      { ...session, client_reference_id: bookingId, metadata: { paymentId: bookingId, bookingId } },
      { ...session, metadata: { paymentId, bookingId: paymentId } },
      { ...session, metadata: { paymentId, bookingId, merchantAccountId: 'acct_package' } },
      { ...session, amount_total: session.amount_total + 1 },
      { ...session, currency: 'gbp' },
      { ...session, payment_status: 'unpaid' },
    ]) {
      retrieve.mockResolvedValueOnce(wrong).mockResolvedValueOnce(wrong);
      const mismatch = { code: 'REFUND_PAYMENT_MISMATCH' };
      await expect(adapter.refundPayment(input)).rejects.toMatchObject(mismatch);
      await expect(adapter.findRefund(input)).rejects.toMatchObject(mismatch);
    }
    await expect(
      adapter.refundPayment({ ...input, originalBooking: undefined }),
    ).rejects.toMatchObject({
      code: 'REFUND_PAYMENT_MISMATCH',
    });
    expect(refunds.create).not.toHaveBeenCalled();
    expect(refunds.list).not.toHaveBeenCalled();
    const issued = await adapter.refundPayment(input);
    await expect(adapter.findRefund(input)).resolves.toEqual(issued);
    expect(refunds.create).toHaveBeenCalledOnce();
    expect(refunds.list).toHaveBeenCalledOnce();
  });

  it('offers only configured currency-compatible candidates and gates sales', () => {
    expect(
      provider()
        .methods('USD')
        .methods.map((method) => method.id),
    ).toEqual(['card']);
    expect(
      provider({ TBO_AIR_BOOKINGS_ENABLED: true })
        .methods('USD', 'flight')
        .methods.map((method) => method.id),
    ).toEqual(['card', 'klarna', 'paypal']);
    expect(provider({ STRIPE_PAYMENT_METHODS: 'paypal' }).methods('USD')).toMatchObject({
      checkoutAvailable: false,
      methods: [],
    });
    expect(
      provider()
        .methods('PKR')
        .methods.map((method) => method.id),
    ).toEqual(['card']);
    expect(provider({ JOBS_ENABLED: false }).methods('USD')).toMatchObject({
      checkoutAvailable: false,
      methods: [],
    });
    expect(provider({ TBO_BOOKINGS_ENABLED: false }).methods('USD')).toMatchObject({
      checkoutAvailable: false,
    });
  });

  it('sends exact server money and stable identity over real HTTP with dynamic methods', async () => {
    const requests: { path: string; key: string | string[] | undefined; body: URLSearchParams }[] =
      [];
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
      requests.push({
        path: request.url ?? '',
        key: request.headers['idempotency-key'],
        body: new URLSearchParams(Buffer.concat(chunks).toString()),
      });
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ ...session, payment_status: 'unpaid', status: 'open' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const adapter = provider();
      Object.defineProperty(adapter, 'client', {
        value: new Stripe('sk_test_synthetic_test_only', {
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          protocol: 'http',
          maxNetworkRetries: 0,
        }),
      });
      await expect(
        adapter.createPayment({
          paymentId,
          bookingId,
          amount: 12500,
          currency: 'USD',
          idempotencyKey: paymentId,
        }),
      ).resolves.toMatchObject({ providerPaymentId: session.id });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.path).toBe('/v1/checkout/sessions');
      expect(requests[0]?.key).toBe(paymentId);
      expect(requests[0]?.body.get('line_items[0][price_data][unit_amount]')).toBe('12500');
      expect(requests[0]?.body.get('metadata[paymentId]')).toBe(paymentId);
      // Allow for a 30-second difference between the application and provider clocks.
      const providerNow = Math.floor(Date.now() / 1000) + 30;
      const secondsRemaining = Number(requests[0]?.body.get('expires_at')) - providerNow;
      expect(secondsRemaining).toBeGreaterThanOrEqual(30 * 60);
      expect(secondsRemaining).toBeLessThanOrEqual(31 * 60);
      expect(requests[0]?.body.get('success_url')).toBe(
        `https://hotels.example/booking/${bookingId}?payment=returned`,
      );
      expect(requests[0]?.body.get('cancel_url')).toBe(
        `https://hotels.example/booking/${bookingId}`,
      );
      expect(requests[0]?.body.get('allowed_payment_method_types[0]')).toBe('card');
      expect(requests[0]?.body.has('allowed_payment_method_types[1]')).toBe(false);
      expect(requests[0]?.body.get('billing_address_collection')).toBe('required');
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('verifies the original flight payment before expiring an open checkout exactly once', async () => {
    const sessionPath = '/v1/checkout/sessions/' + session.id;
    const requests: string[] = [];
    const expirationKeys: (string | string[] | undefined)[] = [];
    let status = 'open';
    const server = createServer((request, response) => {
      const operation = request.method + ' ' + request.url;
      requests.push(operation);
      response.setHeader('Content-Type', 'application/json');
      if (operation === 'POST ' + sessionPath + '/expire') {
        expirationKeys.push(request.headers['idempotency-key']);
        status = 'expired';
      } else if (operation !== 'GET ' + sessionPath) {
        response.writeHead(404).end();
        return;
      }
      response.end(JSON.stringify({ ...session, payment_status: 'unpaid', status }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const adapter = provider();
      Object.defineProperty(adapter, 'client', {
        value: new Stripe('sk_test_synthetic_test_only', {
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          protocol: 'http',
          maxNetworkRetries: 0,
        }),
      });
      const input = {
        providerPaymentId: session.id,
        paymentId,
        bookingId,
        amount: session.amount_total,
        currency: 'USD',
      };
      await expect(
        adapter.expireCheckout({ ...input, amount: input.amount + 1 }),
      ).rejects.toMatchObject({ code: 'PAYMENT_EVENT_MISMATCH' });
      expect(requests).toEqual(['GET ' + sessionPath]);
      await adapter.expireCheckout(input);
      await adapter.expireCheckout(input);
      expect(requests).toEqual([
        'GET ' + sessionPath,
        'GET ' + sessionPath,
        'POST ' + sessionPath + '/expire',
        'GET ' + sessionPath,
      ]);
      expect(expirationKeys).toEqual(['flight-expiry:' + paymentId]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('does not retry a timed-out checkout mutation', async () => {
    let attempts = 0;
    const server = createServer(() => {
      attempts++;
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const adapter = provider();
      Object.defineProperty(adapter, 'client', {
        value: new Stripe('sk_test_synthetic_test_only', {
          host: '127.0.0.1',
          port: (server.address() as AddressInfo).port,
          protocol: 'http',
          timeout: 60,
          maxNetworkRetries: 0,
        }),
      });
      await expect(
        adapter.createPayment({
          paymentId,
          bookingId,
          amount: 12500,
          currency: 'USD',
          idempotencyKey: paymentId,
        }),
      ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
      expect(attempts).toBe(1);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.runIf(Boolean(process.env.STRIPE_SIMULATION_PORT))(
    'exercises checkout, lookup and refund through the local Postman simulation',
    async () => {
      const adapter = provider();
      Object.defineProperty(adapter, 'client', {
        value: new Stripe('sk_test_synthetic_test_only', {
          host: '127.0.0.1',
          port: Number(process.env.STRIPE_SIMULATION_PORT),
          protocol: 'http',
          maxNetworkRetries: 0,
          httpClient: Stripe.createFetchHttpClient((url, init) =>
            fetch(url, { ...init, headers: { ...init?.headers, 'x-mock-slug': 'stripe' } }),
          ),
        }),
      });
      const checkout = await adapter.createPayment({
        paymentId,
        bookingId,
        amount: 12500,
        currency: 'USD',
        idempotencyKey: paymentId,
      });
      await expect(adapter.verifyPayment(checkout.providerPaymentId)).resolves.toMatchObject({
        paymentId,
        status: 'succeeded',
      });
      const input = {
        originalBooking: { paymentId, bookingId, grossAmount: 12500 },
        providerPaymentId: checkout.providerPaymentId,
        amount: 12500,
        currency: 'USD',
        idempotencyKey: `refund:${paymentId}`,
      };
      const refund = await adapter.refundPayment(input);
      await expect(adapter.findRefund(input)).resolves.toEqual(refund);
    },
  );
});
