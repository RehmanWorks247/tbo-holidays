import type { ConfigService } from '@nestjs/config';
import { z } from 'zod';

import { DomainError } from '../../../common/errors/domain-error';
import type { Environment } from '../../../config/environment';

export const paypalId = z.string().regex(/^[A-Za-z0-9-]{1,127}$/);
export const paypalMoney = z.object({
  currency_code: z.enum(['GBP', 'USD', 'EUR']),
  value: z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/),
});
const capture = z.object({
  id: paypalId,
  status: z.string(),
  amount: paypalMoney,
  final_capture: z.boolean(),
});
export const paypalOrder = z.object({
  id: paypalId,
  intent: z.literal('CAPTURE'),
  status: z.string(),
  purchase_units: z.tuple([
    z.object({
      reference_id: z.uuid(),
      custom_id: z.uuid(),
      amount: paypalMoney,
      payee: z.object({ merchant_id: paypalId }),
      payments: z
        .object({
          captures: z.array(capture).optional(),
          refunds: z.array(z.object({ id: paypalId })).optional(),
        })
        .optional(),
    }),
  ]),
  links: z.array(z.object({ rel: z.string(), href: z.url() })).optional(),
});
export function minorUnits(money: z.infer<typeof paypalMoney>) {
  const [major, fraction = ''] = money.value.split('.');
  const amount = Number(major) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 2_000_000_000)
    throw paypalMismatch();
  return amount;
}
export function paypalMismatch() {
  return new DomainError(
    'PAYMENT_RESPONSE_MISMATCH',
    'PayPal payment details could not be verified.',
    409,
  );
}

export class PaypalClient {
  readonly origin: string;
  readonly checkoutOrigin: string;
  constructor(private readonly config: ConfigService<Environment, true>) {
    const live = config.get('PAYPAL_ENVIRONMENT', { infer: true }) === 'live';
    this.origin = live ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
    this.checkoutOrigin = live ? 'https://www.paypal.com' : 'https://www.sandbox.paypal.com';
  }

  private async request(path: string, init: RequestInit): Promise<unknown> {
    try {
      const response = await fetch(this.origin + path, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 422 && path.endsWith('/capture')) {
        const denied = z
          .object({ details: z.array(z.object({ issue: z.string() })) })
          .safeParse(await response.json());
        if (
          denied.success &&
          denied.data.details.some(
            ({ issue }) => issue === 'INSTRUMENT_DECLINED' || issue === 'TRANSACTION_REFUSED',
          )
        )
          throw new DomainError('PAYMENT_CAPTURE_DECLINED', 'PayPal declined the payment.', 409);
      }
      if (!response.ok) throw new Error('PayPal request failed');
      return await response.json();
    } catch (error) {
      if (error instanceof DomainError) throw error;
      throw new DomainError(
        'PAYMENT_PROVIDER_UNAVAILABLE',
        'The PayPal response could not be confirmed.',
        503,
      );
    }
  }

  async call<T>(schema: z.ZodType<T>, path: string, body?: string, requestId?: string): Promise<T> {
    const credentials = [
      this.config.get('PAYPAL_CLIENT_ID', { infer: true }),
      this.config.get('PAYPAL_CLIENT_SECRET', { infer: true }),
    ];
    const token = z.object({ access_token: z.string().min(1) }).safeParse(
      await this.request('/v1/oauth2/token', {
        method: 'POST',
        headers: {
          Authorization: 'Basic ' + Buffer.from(credentials.join(':')).toString('base64'),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
      }),
    );
    if (!token.success) throw paypalMismatch();
    const response = await this.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      body,
      headers: {
        Authorization: 'Bearer ' + token.data.access_token,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(requestId ? { 'PayPal-Request-Id': requestId } : {}),
      },
    });
    const value = schema.safeParse(response);
    if (!value.success) throw paypalMismatch();
    return value.data;
  }
}
