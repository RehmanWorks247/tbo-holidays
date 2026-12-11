import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../../config/environment';
import { PaypalPaymentProvider } from './paypal-payment.provider';

const config = new ConfigService<Environment, true>({
  PAYPAL_ENVIRONMENT: 'sandbox',
  PAYPAL_MERCHANT_ID: 'MERCHANT',
  PAYPAL_CLIENT_ID: 'fixture',
  PAYPAL_CLIENT_SECRET: 'fixture',
  PAYPAL_WEBHOOK_ID: 'WH-test',
  JOBS_ENABLED: true,
  TBO_BOOKINGS_ENABLED: true,
});
const provider = new PaypalPaymentProvider(config);
const money = { currency_code: 'GBP', value: '120.00' };
const capture = { id: 'CAPTURE-ID', final_capture: true, status: 'COMPLETED', amount: money };
const unit = {
  reference_id: '21efe306-1410-4a6a-8127-0281a7651f66',
  custom_id: '21efe306-1410-4a6a-8127-0281a7651f67',
  amount: money,
  payee: { merchant_id: 'MERCHANT' },
  payments: { captures: [capture] },
};
const order = { id: 'ORDER-ID', intent: 'CAPTURE', status: 'COMPLETED', purchase_units: [unit] };
function serve(payload: unknown) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url === 'https://api-m.sandbox.paypal.com/v1/oauth2/token')
      return Response.json({ access_token: 'fixture' });
    if (url === 'https://api-m.sandbox.paypal.com/v2/checkout/orders/ORDER-ID')
      return Response.json(payload);
    throw new Error('Unexpected request');
  });
}
afterEach(() => vi.restoreAllMocks());
describe('PayPal payment verification', () => {
  it.each([
    { ...order, id: 'OTHER' },
    { ...order, purchase_units: [{ ...unit, payee: { merchant_id: 'OTHER' } }] },
    {
      ...order,
      purchase_units: [
        { ...unit, payments: { captures: [{ ...capture, amount: { ...money, value: '1.00' } }] } },
      ],
    },
    {
      ...order,
      purchase_units: [
        {
          ...unit,
          payments: { captures: [{ ...capture, amount: { ...money, currency_code: 'USD' } }] },
        },
      ],
    },
    { ...order, purchase_units: [{ ...unit, payments: { captures: [capture, capture] } }] },
  ])('rejects a mismatched capture, order or receiving merchant', async (response) => {
    serve(response);
    await expect(provider.verifyPayment(order.id)).rejects.toMatchObject({
      code: 'PAYMENT_RESPONSE_MISMATCH',
    });
  });
  it.each([
    { gateway: 'PENDING', final: true, status: 'pending' },
    { gateway: 'COMPLETED', final: false, status: 'pending' },
    { gateway: 'DENIED', final: true, status: 'failed' },
    { gateway: 'COMPLETED', final: true, status: 'succeeded' },
  ])('checks capture status $gateway and finality $final', async ({ gateway, final, status }) => {
    serve({
      ...order,
      purchase_units: [
        {
          ...unit,
          payments: { captures: [{ ...capture, status: gateway, final_capture: final }] },
        },
      ],
    });
    await expect(provider.verifyPayment(order.id)).resolves.toMatchObject({
      status,
      amount: 12000,
      currency: 'GBP',
      bookingId: unit.reference_id,
      paymentId: unit.custom_id,
    });
  });
  it.each([
    { status: 422, issue: 'INSTRUMENT_DECLINED', code: 'PAYMENT_CAPTURE_DECLINED' },
    { status: 422, issue: 'ORDER_ALREADY_CAPTURED', code: 'PAYMENT_PROVIDER_UNAVAILABLE' },
    { status: 503, issue: 'INTERNAL_ERROR', code: 'PAYMENT_PROVIDER_UNAVAILABLE' },
  ])(
    'distinguishes $issue from a completed or unknown capture',
    async ({ status, issue, code }) => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
        String(input).endsWith('/token')
          ? Response.json({ access_token: 'fixture' })
          : Response.json({ details: [{ issue }] }, { status }),
      );
      await expect(provider.captureApproved(order.id, unit.custom_id)).rejects.toMatchObject({
        code,
      });
    },
  );
  it('shows PayPal only for enabled products and supported currencies', () => {
    expect(provider.methods('GBP').checkoutAvailable).toBe(true);
    expect(provider.methods('PKR').checkoutAvailable).toBe(false);
    expect(provider.methods('GBP', 'flight').checkoutAvailable).toBe(false);
    expect(provider.methods('GBP', 'package').checkoutAvailable).toBe(false);
  });
});
