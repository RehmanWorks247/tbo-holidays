import { describe, expect, it, vi } from 'vitest';

import { DomainError } from '../../common/errors/domain-error';
import type { DatabaseService } from '../../database/database.service';
import { PaymentsService } from './payments.service';
import { DisabledPaymentProvider } from './providers/disabled-payment.provider';
import type { PaymentProvider } from './providers/payment-provider';

describe('payment trust boundary', () => {
  const configuredProvider = (): PaymentProvider => ({
    name: 'stripe',
    assertConfigured: vi.fn(),
    verifyWebhook: vi.fn(),
    createPayment: vi.fn(),
    verifyPayment: vi.fn(),
    refundPayment: vi.fn(),
    findRefund: vi.fn(),
    findPayment: vi.fn(),
  });

  it('does not create another refund after an ambiguous mutation outcome', async () => {
    const record = {
      id: 'refund',
      paymentId: 'payment',
      bookingId: 'booking',
      status: 'PENDING',
      attemptedAt: null as Date | null,
      providerRefundId: null,
      amount: 1000,
      currency: 'USD',
      idempotencyKey: 'refund-key',
      payment: { provider: 'stripe', providerPaymentId: 'cs_test_paid', amount: 1000 },
    };
    const database = {
      refund: {
        findUniqueOrThrow: vi.fn(async () => ({ ...record })),
        updateMany: vi.fn(async () => {
          record.attemptedAt = new Date();
          record.status = 'PROCESSING';
          return { count: 1 };
        }),
        update: vi.fn(),
      },
      $transaction: vi.fn(),
    };
    const adapter = configuredProvider();
    vi.mocked(adapter.refundPayment).mockRejectedValue(new Error('Timeout after provider effect'));
    vi.mocked(adapter.findRefund!).mockResolvedValue(null);
    const service = new PaymentsService(database as unknown as DatabaseService, adapter);
    await expect(service.processRefund('refund')).rejects.toMatchObject({
      code: 'REFUND_OUTCOME_UNKNOWN',
    });
    await expect(service.processRefund('refund')).rejects.toMatchObject({
      code: 'REFUND_OUTCOME_UNKNOWN',
    });
    expect(adapter.refundPayment).toHaveBeenCalledTimes(1);
    expect(adapter.findRefund).toHaveBeenCalledTimes(1);
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it('rejects mismatched payment lookup before changing financial state', async () => {
    const database = {
      payment: {
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({
            id: 'payment',
            status: 'PAYMENT_PENDING',
            amount: 1000,
            currency: 'USD',
            provider: 'stripe',
            providerPaymentId: 'cs_test_paid',
          }),
      },
      $transaction: vi.fn(),
    };
    const adapter = configuredProvider();
    vi.mocked(adapter.verifyPayment).mockResolvedValue({
      paymentId: 'payment',
      providerPaymentId: 'cs_test_paid',
      amount: 1,
      currency: 'USD',
      status: 'succeeded',
    });
    const service = new PaymentsService(database as unknown as DatabaseService, adapter);
    await expect(service.reconcile('payment')).rejects.toMatchObject({
      code: 'PAYMENT_EVENT_MISMATCH',
    });
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it('does not treat an absent payment lookup as permission to charge again', async () => {
    const database = {
      payment: {
        findUniqueOrThrow: vi
          .fn()
          .mockResolvedValue({
            id: 'payment',
            status: 'PAYMENT_PENDING',
            amount: 1000,
            currency: 'USD',
            provider: 'stripe',
            providerPaymentId: null,
            createdAt: new Date(),
          }),
      },
      $transaction: vi.fn(),
    };
    const adapter = configuredProvider();
    vi.mocked(adapter.findPayment!).mockResolvedValue(null);
    const service = new PaymentsService(database as unknown as DatabaseService, adapter);
    await expect(service.reconcile('payment')).rejects.toMatchObject({
      code: 'PAYMENT_OUTCOME_UNKNOWN',
    });
    expect(adapter.createPayment).not.toHaveBeenCalled();
    expect(database.$transaction).not.toHaveBeenCalled();
  });
  it('rejects disabled checkout without creating a payment', async () => {
    const database = { $transaction: vi.fn() };
    const service = new PaymentsService(
      database as unknown as DatabaseService,
      new DisabledPaymentProvider(),
    );
    await expect(
      service.checkout('user', { bookingId: 'booking', idempotencyKey: 'key' }),
    ).rejects.toMatchObject({ code: 'PAYMENT_NOT_CONFIGURED' });
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it('never reads or mutates persistence before authenticating the raw webhook', async () => {
    const database = { $transaction: vi.fn() };
    const verifyWebhook = vi
      .fn()
      .mockRejectedValue(new DomainError('INVALID_WEBHOOK_SIGNATURE', 'Invalid signature.', 401));
    const provider: PaymentProvider = {
      name: 'test',
      assertConfigured: vi.fn(),
      verifyWebhook,
      createPayment: vi.fn(),
      verifyPayment: vi.fn(),
      refundPayment: vi.fn(),
    };
    const service = new PaymentsService(database as unknown as DatabaseService, provider);
    const rawBody = Buffer.from('{"payment":"untrusted"}');
    const headers = { 'test-signature': 'invalid' };
    await expect(service.webhook('test', rawBody, headers)).rejects.toMatchObject({
      code: 'INVALID_WEBHOOK_SIGNATURE',
    });
    expect(verifyWebhook).toHaveBeenCalledWith(rawBody, headers);
    expect(database.$transaction).not.toHaveBeenCalled();
  });
});
