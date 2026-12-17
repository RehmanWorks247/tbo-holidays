import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { ConfigService } from '@nestjs/config';
import { Webhook } from 'svix';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import { bookingEmail } from './notification-template';
import { ResendEmailProvider } from './resend-email.provider';

const secret = `whsec_${Buffer.from('synthetic-test-only-webhook-signing').toString('base64')}`;
const emailId = 'b65296e0-c14f-441b-8eab-61d1b80476db';
const config = new ConfigService<Environment, true>({
  EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 're_synthetic_test_only',
  EMAIL_FROM: 'booking@example.test',
  RESEND_WEBHOOK_SECRET: secret,
});
const payload = {
  from: 'booking@example.test',
  to: ['guest@example.test'],
  subject: 'Payment receipt',
  html: '<p>Receipt</p>',
  text: 'Receipt',
};
const realFetch = globalThis.fetch;

afterEach(() => vi.unstubAllGlobals());

describe('transactional email boundaries', () => {
  it('redacts the entire temporary-sender payload and refuses direct customer delivery', async () => {
    const temporary = new ResendEmailProvider(
      new ConfigService<Environment, true>({
        EMAIL_PROVIDER: 'resend',
        EMAIL_FROM: 'onboarding@resend.dev',
        RESEND_API_KEY: 're_fixture',
      }),
    );
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const original = {
      ...payload,
      from: 'onboarding@resend.dev',
      text: 'Private stay details',
      html: '<p>Private stay details</p>',
    };
    const prepared = temporary.prepare('hotel-reminder-email', original);
    expect(prepared.to).toEqual(['delivered+best-holidays@resend.dev']);
    expect(JSON.stringify(prepared)).not.toMatch(/Private|guest@/);
    await expect(temporary.send(original, 'fixture')).rejects.toMatchObject({
      code: 'EMAIL_SENDER_RESTRICTED',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('authenticates raw Svix payloads and rejects tampering and expired signatures', () => {
    const provider = new ResendEmailProvider(config);
    const raw = Buffer.from(
      JSON.stringify({
        type: 'email.delivered',
        created_at: new Date().toISOString(),
        data: { email_id: emailId },
      }),
    );
    const now = new Date();
    const headers = {
      'svix-id': 'msg_test',
      'svix-timestamp': String(Math.floor(now.getTime() / 1000)),
      'svix-signature': new Webhook(secret).sign('msg_test', now, raw.toString()),
    };
    expect(provider.verifyWebhook(raw, headers)).toMatchObject({
      type: 'email.delivered',
      data: { email_id: emailId },
    });
    expect(() => provider.verifyWebhook(Buffer.from(`${raw.toString()} `), headers)).toThrow(
      'Webhook signature verification failed',
    );
    const old = new Date(Date.now() - 600_000);
    expect(() =>
      provider.verifyWebhook(raw, {
        ...headers,
        'svix-timestamp': String(Math.floor(old.getTime() / 1000)),
        'svix-signature': new Webhook(secret).sign('msg_test', old, raw.toString()),
      }),
    ).toThrow('Webhook signature verification failed');
  });

  it('escapes supplier text and discloses accepted hotel-local penalties and property charges', () => {
    const email = bookingEmail({
      kind: 'confirmation',
      bookingId: 'booking',
      hotelName: '<script>alert(1)</script>',
      checkIn: '2030-01-01',
      checkOut: '2030-01-02',
      amount: 12000,
      currency: 'USD',
      confirmationNumber: 'CONF123',
      roomNames: ['Deluxe & Spa'],
      webOrigin: 'https://hotels.example',
      policySnapshot: {
        refundable: true,
        cancellationPolicies: [
          {
            from: '2030-01-01T12:00:00',
            timeBasis: 'property-local',
            chargeType: 'percentage',
            percentageBasisPoints: 5000,
          },
        ],
        terms: {
          roomNames: ['Deluxe & Spa'],
          amenities: [],
          promotions: [],
          rateConditions: ['Passport required'],
          supplements: [
            { payment: 'at-property', description: 'City tax', amount: 500, currency: 'EUR' },
            { payment: 'at-property', description: 'Bath tax', amount: 150, currency: 'JPY' },
            { payment: 'at-property', description: 'Tourism fee', amount: 2250, currency: 'BHD' },
          ],
        },
      },
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.text).toContain('hotel local time');
    expect(email.text).toContain('50%');
    expect(email.text).toContain('EUR 5.00 (pay at the property)');
    expect(email.text).toContain('JPY 150 (pay at the property)');
    expect(email.text).toContain('BHD 2.250 (pay at the property)');
    expect(email.text).toContain('Best Holidays');
    expect(email.text).toContain('CONF123');
    expect(email.html).toContain('href="https://hotels.example/booking/booking"');
  });

  it('uses real HTTP with a stable idempotency key and normalizes failures without retry', async () => {
    let calls = 0;
    let receivedKey: string | string[] | undefined;
    const server = createServer((request, response) => {
      calls++;
      receivedKey = request.headers['idempotency-key'];
      response.writeHead(calls === 1 ? 200 : 500, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify(calls === 1 ? { id: emailId } : { secret: 'must never escape provider' }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
        realFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/emails`, init),
      );
      const provider = new ResendEmailProvider(config);
      await expect(provider.send(payload, 'receipt:booking')).resolves.toBe(emailId);
      expect(receivedKey).toBe('receipt:booking');
      await expect(provider.send(payload, 'receipt:booking')).rejects.toMatchObject({
        code: 'EMAIL_OUTCOME_UNKNOWN',
      });
      expect(calls).toBe(2);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.runIf(Boolean(process.env.EMAIL_SIMULATION_PORT))(
    'sends the same keyed email once through the Postman simulation',
    async () => {
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
        realFetch(`http://127.0.0.1:${process.env.EMAIL_SIMULATION_PORT}/emails`, {
          ...init,
          headers: { ...init.headers, 'x-mock-slug': 'resend' },
        }),
      );
      const provider = new ResendEmailProvider(config);
      const first = await provider.send(payload, 'receipt:booking');
      expect(await provider.send(payload, 'receipt:booking')).toBe(first);
    },
  );
});
