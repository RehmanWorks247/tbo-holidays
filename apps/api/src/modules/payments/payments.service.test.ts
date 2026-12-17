import { createHash } from 'node:crypto';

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

  function newHotelCheckout(totalAmount: number) {
    const booking = {
      id: 'booking',
      supplier: 'test',
      guestsCapturedAt: new Date(),
      bookingStatus: 'BOOKING_PENDING',
      paymentStatus: 'PAYMENT_PENDING',
      version: 1,
      totalAmount,
      currency: 'USD',
      quote: { expiresAt: new Date(Date.now() + 120_000) },
    };
    const tables = {
      booking: {
        findFirst: vi.fn().mockResolvedValue(booking),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      payment: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUniqueOrThrow: vi.fn(),
        create: vi.fn().mockResolvedValue({
          id: 'payment',
          bookingId: booking.id,
          status: 'PAYMENT_PENDING',
          amount: totalAmount,
          currency: booking.currency,
          checkoutExpiresAt: booking.quote.expiresAt,
        }),
        updateMany: vi.fn(),
      },
      outboxEvent: { create: vi.fn() },
    };
    const database = {
      ...tables,
      $transaction: vi.fn(async (run: (tx: typeof tables) => Promise<unknown>) => run(tables)),
    };
    const adapter = configuredProvider();
    adapter.methods = vi.fn().mockReturnValue({
      provider: 'stripe',
      checkoutAvailable: true,
      eligibility: 'confirmed_at_checkout',
      methods: [{ id: 'card', label: 'Card', installments: false }],
    });
    const service = new PaymentsService(database as unknown as DatabaseService, adapter);
    const request = { bookingId: booking.id, idempotencyKey: 'key' };
    return { adapter, database, request, service };
  }

  it.each([0, -1])('keeps a hotel total of %i out of hosted checkout', async (amount) => {
    const { adapter, database, request, service } = newHotelCheckout(amount);
    await expect(service.methods('user', request.bookingId)).resolves.toMatchObject({
      checkoutAvailable: false,
      methods: [],
      reason: 'BOOKING_NOT_PAYABLE',
    });
    await expect(service.checkout('user', request)).rejects.toMatchObject({
      code: 'BOOKING_NOT_PAYABLE',
    });
    expect(database.booking.updateMany).not.toHaveBeenCalled();
    expect(database.payment.create).not.toHaveBeenCalled();
    expect(adapter.createPayment).not.toHaveBeenCalled();
  });

  it.each(['PAYMENT_SUCCEEDED', 'PAYMENT_FAILED'])(
    'returns %s without a redirect if a webhook won the checkout response race',
    async (status) => {
      const { adapter, database, request, service } = newHotelCheckout(1000);
      const providerPaymentId = 'cs_original';
      vi.mocked(adapter.createPayment).mockResolvedValue({
        providerPaymentId,
        redirectUrl: 'https://checkout.stripe.com/c/pay/cs_original',
        expiresAt: new Date(Date.now() + 1_800_000),
      });
      database.payment.updateMany.mockResolvedValue({ count: 0 });
      database.payment.findUniqueOrThrow.mockResolvedValue({ status, providerPaymentId });
      await expect(service.checkout('user', request)).resolves.toEqual({
        status,
        paymentId: 'payment',
      });
      expect(database.payment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'payment', status: 'PAYMENT_PENDING' }),
        }),
      );
      expect(adapter.createPayment).toHaveBeenCalledOnce();
    },
  );

  function lostHotelCheckout(quoteDeadline = new Date(Date.now() + 120_000)) {
    const request = { bookingId: 'booking', idempotencyKey: 'original-key' };
    const payment = {
      ...request,
      id: 'payment',
      booking: { supplier: 'test', quote: { expiresAt: quoteDeadline } },
      requestHash: createHash('sha256').update(request.bookingId).digest('hex'),
      provider: 'stripe',
      providerPaymentId: null,
      amount: 1000,
      currency: 'USD',
      status: 'PAYMENT_PENDING',
      createdAt: new Date(),
      requiresReconciliation: true,
      checkoutUrl: null,
      checkoutExpiresAt: null,
    };
    const tables = {
      $queryRaw: vi.fn(),
      payment: {
        findFirst: vi.fn(async () => ({ ...payment })),
        findUnique: vi.fn(async () => ({ ...payment })),
        findUniqueOrThrow: vi.fn(async () => ({ ...payment })),
        updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          Object.assign(payment, data);
          return { count: 1 };
        }),
      },
      paymentEvent: { create: vi.fn() },
      booking: { update: vi.fn() },
      outboxEvent: { create: vi.fn() },
      auditLog: { create: vi.fn() },
    };
    const database = {
      ...tables,
      $transaction: vi.fn(async (run: (tx: typeof tables) => Promise<void>) => run(tables)),
    };
    const adapter = configuredProvider();
    const service = new PaymentsService(database as unknown as DatabaseService, adapter);
    const identity = {
      paymentId: payment.id,
      bookingId: request.bookingId,
      providerPaymentId: 'cs_original',
      amount: payment.amount,
      currency: payment.currency,
    };
    const openCheckout = {
      redirectUrl: 'https://checkout.stripe.com/c/pay/cs_original',
      expiresAt: new Date(Date.now() + 1_800_000),
    };
    return { service, adapter, database, quoteDeadline, payment, identity, request, openCheckout };
  }

  it.each(['payment.succeeded', 'payment.failed'] as const)(
    'rejects %s when another session was bound while waiting for the payment lock',
    async (type) => {
      const { adapter, database, identity, payment, service } = lostHotelCheckout();
      vi.mocked(adapter.verifyWebhook).mockResolvedValue({ ...identity, id: 'event', type });
      database.$queryRaw.mockImplementationOnce(async () => {
        Object.assign(payment, { providerPaymentId: 'cs_concurrent' });
      });
      await expect(service.webhook('stripe', Buffer.from('signed'), {})).rejects.toMatchObject({
        code: 'PAYMENT_EVENT_MISMATCH',
      });
      expect(database.paymentEvent.create).not.toHaveBeenCalled();
      expect(database.payment.updateMany).not.toHaveBeenCalled();
      expect(database.outboxEvent.create).not.toHaveBeenCalled();
    },
  );

  it.each(['other-booking', undefined])(
    'rejects a Stripe booking identity of %s on webhook and lookup before durable writes',
    async (bookingId) => {
      const { adapter, service, database, identity } = lostHotelCheckout();
      vi.mocked(adapter.verifyWebhook).mockResolvedValue({
        ...identity,
        bookingId,
        type: 'payment.succeeded',
        id: 'event',
      });
      vi.mocked(adapter.findPayment!).mockResolvedValue({
        ...identity,
        bookingId,
        status: 'succeeded',
      });
      const mismatch = { code: 'PAYMENT_EVENT_MISMATCH' };
      await expect(service.webhook('stripe', Buffer.from('signed'), {})).rejects.toMatchObject(
        mismatch,
      );
      await expect(service.reconcile('payment')).rejects.toMatchObject(mismatch);
      expect(database.paymentEvent.create).not.toHaveBeenCalled();
      expect(database.payment.updateMany).not.toHaveBeenCalled();
      expect(database.outboxEvent.create).not.toHaveBeenCalled();
    },
  );

  it('recovers one open session by lookup and stops resuming it at the hotel quote deadline', async () => {
    const { adapter, service, payment, request, identity, openCheckout, quoteDeadline } =
      lostHotelCheckout();
    vi.mocked(adapter.findPayment!).mockResolvedValue({
      ...identity,
      status: 'pending',
      openCheckout,
    });
    await expect(service.reconcile('payment')).rejects.toMatchObject({ code: 'PAYMENT_PENDING' });
    expect(payment).toMatchObject({
      providerPaymentId: identity.providerPaymentId,
      requiresReconciliation: false,
      checkoutExpiresAt: quoteDeadline,
    });
    await expect(service.checkout('user', request)).resolves.toMatchObject({
      redirectUrl: openCheckout.redirectUrl,
    });
    // A legacy record may still carry the longer Stripe deadline.
    Object.assign(payment, { checkoutExpiresAt: openCheckout.expiresAt });
    payment.booking.quote.expiresAt = new Date(0);
    await expect(service.checkout('user', request)).resolves.not.toHaveProperty('redirectUrl');
    expect(adapter.createPayment).not.toHaveBeenCalled();
  });

  it('recovers an already paid session once when the creation reply was lost', async () => {
    const { adapter, service, database, payment, identity } = lostHotelCheckout();
    vi.mocked(adapter.findPayment!).mockResolvedValue({ ...identity, status: 'succeeded' });
    await service.reconcile(payment.id);
    await service.reconcile(payment.id);
    expect(payment).toMatchObject({
      status: 'PAYMENT_SUCCEEDED',
      providerPaymentId: identity.providerPaymentId,
      requiresReconciliation: false,
    });
    expect(adapter.createPayment).not.toHaveBeenCalled();
    expect(adapter.findPayment).toHaveBeenCalledOnce();
    expect(database.paymentEvent.create).toHaveBeenCalledOnce();
    expect(database.outboxEvent.create).toHaveBeenCalledTimes(2);
  });

  it('withdraws the prior redirect when Stripe no longer reports an open hotel checkout', async () => {
    const { adapter, service, payment, request, identity, openCheckout } = lostHotelCheckout();
    Object.assign(payment, {
      providerPaymentId: identity.providerPaymentId,
      requiresReconciliation: false,
      checkoutUrl: openCheckout.redirectUrl,
      checkoutExpiresAt: openCheckout.expiresAt,
    });
    vi.mocked(adapter.verifyPayment).mockResolvedValue({ ...identity, status: 'pending' });
    await expect(service.reconcile(payment.id)).rejects.toMatchObject({ code: 'PAYMENT_PENDING' });
    await expect(service.checkout('user', request)).resolves.not.toHaveProperty('redirectUrl');
    expect(adapter.createPayment).not.toHaveBeenCalled();
  });

  it('keeps an expired hotel quote closed but records a later confirmed charge for recheck', async () => {
    const { adapter, service, database, payment, identity, openCheckout } = lostHotelCheckout(
      new Date(0),
    );
    vi.mocked(adapter.findPayment!).mockResolvedValue({
      ...identity,
      status: 'pending',
      openCheckout,
    });
    await expect(service.reconcile('payment')).rejects.toMatchObject({ code: 'PAYMENT_PENDING' });
    expect(payment.checkoutUrl).toBeNull();
    vi.mocked(adapter.verifyPayment).mockResolvedValue({ ...identity, status: 'succeeded' });
    await service.reconcile('payment');
    expect(adapter.verifyPayment).toHaveBeenCalledWith(identity.providerPaymentId);
    expect(payment.status).toBe('PAYMENT_SUCCEEDED');
    expect(database.outboxEvent.create).toHaveBeenCalledWith({
      data: {
        kind: 'BOOKING_FULFILLMENT',
        aggregateId: identity.bookingId,
        dedupeKey: 'booking-fulfillment:' + identity.bookingId,
      },
    });
    expect(adapter.createPayment).not.toHaveBeenCalled();
  });

  it('does not create another refund after an ambiguous mutation outcome', async () => {
    const record = {
      id: 'refund',
      paymentId: 'payment',
      bookingId: 'booking',
      status: 'PENDING',
      attemptedAt: null as Date | null,
      providerRefundId: null,
      amount: 750,
      currency: 'USD',
      idempotencyKey: 'refund-key',
      payment: {
        bookingId: 'booking',
        currency: 'USD',
        provider: 'stripe',
        providerPaymentId: 'cs_test_paid',
        amount: 1000,
      },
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
    const evidence = expect.objectContaining({
      originalBooking: { paymentId: 'payment', bookingId: 'booking', grossAmount: 1000 },
      amount: 750,
    });
    expect(adapter.refundPayment).toHaveBeenCalledWith(evidence);
    expect(adapter.findRefund).toHaveBeenCalledWith(evidence);
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it('does not claim a hotel refund linked to another booking’s payment', async () => {
    const database = {
      refund: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: 'refund',
          bookingId: 'booking',
          status: 'PENDING',
          amount: 500,
          currency: 'USD',
          payment: {
            provider: 'stripe',
            providerPaymentId: 'cs_other',
            bookingId: 'other-booking',
            amount: 1000,
            currency: 'USD',
          },
        }),
        updateMany: vi.fn(),
      },
    };
    const adapter = configuredProvider();
    const service = new PaymentsService(database as unknown as DatabaseService, adapter);
    await expect(service.processRefund('refund')).rejects.toMatchObject({
      code: 'REFUND_PAYMENT_MISMATCH',
    });
    expect(database.refund.updateMany).not.toHaveBeenCalled();
    expect(adapter.refundPayment).not.toHaveBeenCalled();
    expect(adapter.findRefund).not.toHaveBeenCalled();
  });

  it('rejects mismatched payment lookup before changing financial state', async () => {
    const { adapter, database, identity, service, payment } = lostHotelCheckout();
    Object.assign(payment, { providerPaymentId: identity.providerPaymentId });
    vi.mocked(adapter.verifyPayment).mockResolvedValue({
      ...identity,
      amount: 1,
      status: 'succeeded',
    });
    await expect(service.reconcile('payment')).rejects.toMatchObject({
      code: 'PAYMENT_EVENT_MISMATCH',
    });
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it('does not treat an absent payment lookup as permission to charge again', async () => {
    const { database, adapter, service } = lostHotelCheckout();
    vi.mocked(adapter.findPayment!).mockResolvedValue(null);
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

  it('disables new and resumed direct PayPal hotel checkouts before provider dispatch', async () => {
    const database = {
      booking: { findFirst: vi.fn().mockResolvedValue({ id: 'booking' }) },
      $transaction: vi.fn(),
    };
    const provider = { ...configuredProvider(), name: 'paypal' };
    const service = new PaymentsService(database as unknown as DatabaseService, provider);
    await expect(service.methods('user', 'booking')).resolves.toMatchObject({
      checkoutAvailable: false,
      methods: [],
    });
    await expect(
      service.checkout('user', { bookingId: 'booking', idempotencyKey: 'existing-key' }),
    ).rejects.toMatchObject({ code: 'CHECKOUT_UNAVAILABLE' });
    expect(database.$transaction).not.toHaveBeenCalled();
    expect(provider.createPayment).not.toHaveBeenCalled();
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
