import { createHash, randomUUID } from 'node:crypto';

import { adminOperationsResponseSchema } from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import { OperationsService } from '../src/modules/admin/operations.service';
import { bookingDocument } from '../src/modules/bookings/booking-documents';
import { BookingFulfillmentService } from '../src/modules/bookings/booking-fulfillment.service';
import { BookingsService } from '../src/modules/bookings/bookings.service';
import { CustomersService } from '../src/modules/customers/customers.service';
import type { HotelSupplier, SupplierRate } from '../src/modules/hotels/hotel-supplier';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { ResendEmailProvider } from '../src/modules/notifications/resend-email.provider';
import { PaymentsService } from '../src/modules/payments/payments.service';
import type {
  PaymentProvider,
  VerifiedPaymentEvent,
} from '../src/modules/payments/providers/payment-provider';
import { PaypalPaymentProvider } from '../src/modules/payments/providers/paypal-payment.provider';
import { CurrencyService } from '../src/modules/pricing/currency.service';
import { MarkupService } from '../src/modules/pricing/markup.service';
import { PricingService } from '../src/modules/pricing/pricing.service';

// Run against a dedicated migrated PostgreSQL database; never reuse production.
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.toLowerCase().includes('test')) {
  throw new Error(
    'Integration tests require TEST_DATABASE_URL pointing to a dedicated database whose name contains test.',
  );
}
const database = new DatabaseService(new ConfigService<Environment, true>({ DATABASE_URL: url }));
const bookings = new BookingsService(database, new CustomersService());
const pricingConfig = new ConfigService<Environment, true>({
  MARKUP_BASIS_POINTS: 1000,
  QUOTE_TTL_SECONDS: 600,
});
const pricing = new PricingService(
  database,
  pricingConfig,
  new CurrencyService(),
  new MarkupService(pricingConfig),
);
const userId = randomUUID();

const rate: SupplierRate = {
  hotelId: 'integration-hotel',
  supplierRateId: 'test-rate-reference',
  roomName: 'Selected room',
  refundable: true,
  cancellationPolicies: [],
  price: { currency: 'USD', baseAmount: 10000, taxAmount: 1000, feeAmount: 0 },
};

function paymentProvider(event: VerifiedPaymentEvent): PaymentProvider {
  return {
    name: 'test-only',
    assertConfigured() {},
    createPayment: vi.fn(async (input) => ({
      providerPaymentId: `provider-${input.paymentId}`,
      redirectUrl: 'https://example.test/checkout',
      expiresAt: new Date(Date.now() + 60_000),
    })),
    // The unit suite verifies that failed signature validation prevents persistence.
    // This test adapter returns a pre-authenticated event to exercise real DB transactions.
    verifyWebhook: vi.fn(async () => event),
    verifyPayment: vi.fn(),
    refundPayment: vi.fn(),
  };
}

async function createQuote(
  selectedRate = rate,
  rooms = [{ adults: 1, childrenAges: [] }],
  supplier = 'test-only',
  service = pricing,
) {
  return service.createQuote({
    userId,
    supplier,
    rateId: randomUUID(),
    rate: selectedRate,
    hotel: { id: selectedRate.hotelId, name: 'Integration fixture', images: [], facilities: [] },
    criteria: {
      destination: 'fixture-city',
      checkIn: '2030-01-10',
      checkOut: '2030-01-12',
      nationality: 'PK',
      rooms,
      currency: 'USD',
    },
  });
}

async function readyForPayment() {
  const quote = await createQuote();
  const booking = await bookings.createIntent(userId, {
    quoteId: quote.id,
    idempotencyKey: randomUUID(),
  });
  await bookings.updateGuests(userId, booking.id, {
    contactEmail: 'guest@example.test',
    contactPhone: '+12025550123',
    guests: [
      {
        title: 'Ms',
        firstName: 'Integration',
        lastName: 'Guest',
        roomIndex: 0,
        type: 'ADULT',
        leadGuest: true,
      },
    ],
  });
  return booking;
}

async function createReadyBooking(concurrentCheckout = false) {
  const booking = await readyForPayment();
  const event: VerifiedPaymentEvent = {
    id: randomUUID(),
    paymentId: '',
    providerPaymentId: '',
    type: 'payment.succeeded',
    amount: 12000,
    currency: 'USD',
  };
  const provider = paymentProvider(event);
  const payments = new PaymentsService(database, provider);
  const checkoutRequest = {
    bookingId: booking.id,
    idempotencyKey: randomUUID(),
  };
  const [checkout, checkoutReplay] = await Promise.all([
    payments.checkout(userId, checkoutRequest),
    concurrentCheckout ? payments.checkout(userId, checkoutRequest) : Promise.resolve(undefined),
  ]);
  event.paymentId = checkout.paymentId;
  event.providerPaymentId = `provider-${checkout.paymentId}`;
  return { booking, payments, event, provider, checkout, checkoutReplay };
}

describe('transactional booking workflow with PostgreSQL', () => {
  it.skipIf(!process.env.PAYPAL_SIMULATION_URL)(
    'reconciles a pre-existing PayPal hotel order and fulfils it once',
    async () => {
      const origin = process.env.PAYPAL_SIMULATION_URL!;
      const realFetch = globalThis.fetch;
      const captureRequests: string[] = [];
      const forwarding = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        const url = new URL(String(input));
        if (url.origin !== 'https://api-m.sandbox.paypal.com')
          throw new Error('Unexpected test destination');
        if (url.pathname.endsWith('/capture')) captureRequests.push(url.pathname);
        const headers = new Headers(init?.headers);
        headers.set('x-mock-slug', 'paypal');
        return realFetch(origin + url.pathname, { ...init, headers });
      });
      onTestFinished(() => forwarding.mockRestore());
      const config = new ConfigService<Environment, true>({
        PAYPAL_ENVIRONMENT: 'sandbox',
        PAYPAL_MERCHANT_ID: 'fixture-merchant',
        PAYPAL_CLIENT_ID: 'fixture-id',
        PAYPAL_CLIENT_SECRET: 'fixture-secret',
        PAYPAL_WEBHOOK_ID: 'fixture-webhook',
        JOBS_ENABLED: true,
        TBO_BOOKINGS_ENABLED: true,
        WEB_ORIGIN: 'http://localhost:3000',
      });
      const provider = new PaypalPaymentProvider(config);
      const payments = new PaymentsService(database, provider, config);
      // Simulate a pending order persisted when direct PayPal hotel sales were enabled.
      async function existingPaypalOrder() {
        const booking = await readyForPayment();
        const paymentId = randomUUID();
        const checkout = await provider.createPayment({
          product: 'hotel',
          paymentId,
          bookingId: booking.id,
          idempotencyKey: paymentId,
          amount: booking.price.totalAmount,
          currency: booking.price.currency,
        });
        await database.payment.create({
          data: {
            id: paymentId,
            bookingId: booking.id,
            provider: provider.name,
            amount: booking.price.totalAmount,
            currency: booking.price.currency,
            providerPaymentId: checkout.providerPaymentId,
            idempotencyKey: randomUUID(),
            requestHash: createHash('sha256').update(booking.id).digest('hex'),
            checkoutUrl: checkout.redirectUrl,
            checkoutExpiresAt: checkout.expiresAt,
          },
        });
        return { booking, checkout: { ...checkout, paymentId } };
      }
      const { booking, checkout } = await existingPaypalOrder();
      expect(new URL(checkout.redirectUrl!).origin).toBe('https://www.sandbox.paypal.com');
      const orderId = new URL(checkout.redirectUrl!).searchParams.get('token')!;
      const approve = await realFetch(origin + '/__test/approve/' + orderId, {
        method: 'POST',
        headers: { 'x-mock-slug': 'paypal' },
      });
      expect(approve.ok).toBe(true);
      const bytes = Buffer.from(
        JSON.stringify({
          id: 'WH-' + randomUUID(),
          event_type: 'CHECKOUT.ORDER.APPROVED',
          resource: { id: orderId },
        }),
      );
      const headers = {
        'paypal-webhook-id': 'fixture-webhook',
        'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/fixture',
        'paypal-auth-algo': 'SHA256withRSA',
        'paypal-transmission-id': 'fixture',
        'paypal-transmission-time': new Date().toISOString(),
        'paypal-transmission-sig': 'fixture-signature',
      };
      await expect(
        payments.webhook('paypal', bytes, { ...headers, 'paypal-transmission-sig': 'invalid' }),
      ).rejects.toMatchObject({ code: 'INVALID_WEBHOOK_SIGNATURE' });
      expect(captureRequests).toHaveLength(0);
      await Promise.all([
        payments.webhook('paypal', bytes, headers),
        payments.webhook('paypal', bytes, headers),
      ]);
      await payments.webhook('paypal', bytes, headers);
      expect(captureRequests).toHaveLength(0);
      const work = await database.outboxEvent.findMany({
        where: {
          aggregateId: checkout.paymentId,
          dedupeKey: { startsWith: 'payment-notification:paypal:' },
        },
      });
      expect(work).toHaveLength(1);
      await Promise.all([
        payments.reconcile(checkout.paymentId, true),
        payments.reconcile(checkout.paymentId, true),
      ]);
      const completed = Buffer.from(
        JSON.stringify({
          id: 'WH-' + randomUUID(),
          event_type: 'PAYMENT.CAPTURE.COMPLETED',
          resource: {
            id: 'fixture-capture',
            supplementary_data: { related_ids: { order_id: orderId } },
          },
        }),
      );
      expect(await payments.webhook('paypal', completed, headers)).toEqual({
        received: true,
        duplicate: false,
      });
      expect(await payments.webhook('paypal', completed, headers)).toEqual({
        received: true,
        duplicate: true,
      });
      await payments.reconcile(checkout.paymentId, true);
      expect(captureRequests).toHaveLength(1);
      expect((await bookings.get(userId, booking.id)).paymentStatus).toBe('PAYMENT_SUCCEEDED');
      expect(
        await database.outboxEvent.count({
          where: { aggregateId: booking.id, kind: 'BOOKING_FULFILLMENT' },
        }),
      ).toBe(1);
      const supplier: HotelSupplier = {
        name: 'test-only',
        searchHotels: vi.fn(),
        getHotelDetails: vi.fn(),
        getAvailability: vi.fn(),
        recheckPrice: vi.fn(async () => rate),
        createBooking: vi.fn(async () => ({
          status: 'confirmed' as const,
          supplierBookingId: 'fixture-confirmation',
        })),
        getBooking: vi.fn(),
        cancelBooking: vi.fn(),
      };
      const fulfillment = new BookingFulfillmentService(database, supplier);
      await fulfillment.fulfill(booking.id);
      await fulfillment.fulfill(booking.id);
      expect(supplier.createBooking).toHaveBeenCalledTimes(1);
      expect((await bookings.get(userId, booking.id)).bookingStatus).toBe('BOOKING_CONFIRMED');
      const refund = {
        providerPaymentId: orderId,
        idempotencyKey: randomUUID(),
        currency: 'USD',
        amount: 12000,
      };
      const issued = await provider.refundPayment(refund);
      expect(issued.status).toBe('succeeded');
      expect(await provider.findRefund(refund)).toEqual(issued);

      // A second booking expires while the buyer is approving it at PayPal.
      const { booking: lateBooking, checkout: late } = await existingPaypalOrder();
      const lateId = new URL(late.redirectUrl!).searchParams.get('token')!;
      await realFetch(origin + '/__test/approve/' + lateId, {
        method: 'POST',
        headers: { 'x-mock-slug': 'paypal' },
      });
      await database.payment.update({
        where: { id: late.paymentId },
        data: { checkoutExpiresAt: new Date(Date.now() - 1000) },
      });
      await payments.reconcile(late.paymentId);
      expect((await bookings.get(userId, lateBooking.id)).paymentStatus).toBe('PAYMENT_FAILED');
      expect(captureRequests).toHaveLength(1);
      expect(
        await database.outboxEvent.count({
          where: { kind: 'BOOKING_FULFILLMENT', aggregateId: lateBooking.id },
        }),
      ).toBe(0);
    },
  );
  beforeAll(async () => {
    await database.$connect();
    await database.user.create({ data: { id: userId, clerkId: `integration-${userId}` } });
  });

  afterAll(async () => {
    const ownedBookings = await database.booking.findMany({
      where: { userId },
      select: { id: true },
    });
    const bookingIds = ownedBookings.map((booking) => booking.id);
    const payments = await database.payment.findMany({
      where: { bookingId: { in: bookingIds } },
      select: { id: true },
    });
    const refunds = await database.refund.findMany({
      where: { bookingId: { in: bookingIds } },
      select: { id: true },
    });
    await database.outboxEvent.deleteMany({
      where: {
        aggregateId: {
          in: [
            ...bookingIds,
            ...payments.map((payment) => payment.id),
            ...refunds.map((refund) => refund.id),
          ],
        },
      },
    });
    await database.paymentEvent.deleteMany({
      where: { paymentId: { in: payments.map((payment) => payment.id) } },
    });
    await database.refund.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await database.notificationDelivery.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await database.payment.deleteMany({ where: { bookingId: { in: bookingIds } } });
    await database.auditLog.deleteMany({
      where: { OR: [{ userId }, { bookingId: { in: bookingIds } }] },
    });
    await database.booking.deleteMany({ where: { userId } });
    await database.priceQuote.deleteMany({ where: { userId } });
    await database.user.deleteMany({ where: { id: userId } });
    await database.$disconnect();
  });

  it('atomically consumes one quote and persists concurrent intent idempotency', async () => {
    const quote = await createQuote();
    const request = { quoteId: quote.id, idempotencyKey: randomUUID() };
    const [first, replay] = await Promise.all([
      bookings.createIntent(userId, request),
      bookings.createIntent(userId, request),
    ]);
    expect(first.id).toBe(replay.id);
    expect(await database.booking.count({ where: { quoteId: quote.id } })).toBe(1);
    expect(
      (await database.priceQuote.findUniqueOrThrow({ where: { id: quote.id } })).consumedAt,
    ).not.toBeNull();
    const other = await createQuote();
    await expect(
      bookings.createIntent(userId, { ...request, quoteId: other.id }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('preserves the room names of a single multi-room rate on trips and vouchers', async () => {
    const roomNames = ['Courtyard double', 'Family suite'];
    const quote = await createQuote(
      {
        ...rate,
        roomName: roomNames.join(' + '),
        terms: {
          roomNames,
          amenities: [],
          promotions: [],
          rateConditions: [],
          supplements: [
            { payment: 'at-property', description: 'Bath tax', amount: 150, currency: 'JPY' },
          ],
        },
      },
      [
        { adults: 1, childrenAges: [] },
        { adults: 2, childrenAges: [] },
      ],
    );
    const booking = await bookings.createIntent(userId, {
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
    });
    expect(booking.rooms.map((room) => room.name)).toEqual(roomNames);
    const stored = await database.bookingRoom.findMany({
      where: { bookingId: booking.id },
      orderBy: { roomIndex: 'asc' },
    });
    expect(stored.map((room) => room.roomName)).toEqual(roomNames);
    // Older records stored the joined combination in every BookingRoom.
    await database.bookingRoom.updateMany({
      where: { bookingId: booking.id },
      data: { roomName: roomNames.join(' + ') },
    });
    const reread = await bookings.get(userId, booking.id);
    expect(reread.rooms.map((room) => room.name)).toEqual(roomNames);
    const voucher = bookingDocument(reread, 'voucher');
    expect(voucher).toContain('Best Holidays');
    expect(voucher).toContain(
      new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'JPY' }).format(150),
    );
    expect(voucher).not.toContain(roomNames.join(' + '));
  });

  it.each([
    ['staging', 'production', 'staging'],
    ['production', 'staging', 'production'],
    [undefined, 'staging', 'staging'],
    [undefined, 'production', undefined],
  ] as const)(
    'preserves quote environment %s when the active supplier changes to %s',
    async (atQuote, current, expected) => {
      vi.stubEnv('TBO_SUPPLIER_ENVIRONMENT', atQuote);
      onTestFinished(() => {
        vi.unstubAllEnvs();
      });
      const quoteConfig = new ConfigService<Environment, true>({
        TBO_SUPPLIER_ENVIRONMENT: atQuote,
        MARKUP_BASIS_POINTS: 1000,
        QUOTE_TTL_SECONDS: 600,
      });
      const service = new PricingService(
        database,
        quoteConfig,
        new CurrencyService(),
        new MarkupService(quoteConfig),
      );
      const quote = await createQuote(rate, [{ adults: 1, childrenAges: [] }], 'TBO', service);
      expect(quote.supplierMetadata).toEqual(atQuote ? { supplierEnvironment: atQuote } : {});
      const reader = new BookingsService(
        database,
        new CustomersService(),
        undefined,
        new ConfigService<Environment, true>({ TBO_SUPPLIER_ENVIRONMENT: current }),
      );
      const intent = await reader.createIntent(userId, {
        quoteId: quote.id,
        idempotencyKey: randomUUID(),
      });
      const record = await reader.get(userId, intent.id);
      expect(record.supplierEnvironment).toBe(expected);
      for (const type of ['voucher', 'receipt'] as const) {
        const html = bookingDocument(record, type);
        if (expected === 'staging') {
          expect(html).toContain('STAGING TEST');
          expect(html).toContain('Test total');
          expect(html).not.toContain('Present this confirmation');
          expect(html).not.toContain('This receipt records your payment');
        } else {
          expect(html).not.toContain('STAGING TEST');
        }
      }
    },
  );

  it('shows an independently confirmed TBO reservation during settlement review and withholds the voucher', async () => {
    const quote = await createQuote(rate, [{ adults: 1, childrenAges: [] }], 'TBO');
    const intent = await bookings.createIntent(userId, {
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
    });
    await database.booking.update({
      where: { id: intent.id },
      data: {
        bookingStatus: 'RECONCILIATION_REQUIRED',
        paymentStatus: 'PAYMENT_SUCCEEDED',
        failureCode: 'SUPPLIER_SETTLEMENT_REVIEW',
        confirmationNumber: 'CONFIRM-FIXTURE',
      },
    });
    expect((await bookings.get(userId, intent.id)).supplierSettlementReview).toBeUndefined();
    await database.booking.update({ where: { id: intent.id }, data: { confirmedAt: new Date() } });
    const underReview = await bookings.get(userId, intent.id);
    expect(underReview).toMatchObject({
      supplierSettlementReview: true,
      confirmationReference: 'CONFIRM-FIXTURE',
      voucherAvailable: false,
      price: { totalAmount: quote.totalAmount },
    });
    expect(underReview).not.toHaveProperty('supplierMetadata');
    expect(underReview).not.toHaveProperty('failureCode');
    expect(bookingDocument(underReview, 'receipt')).toContain('Supplier billing review');
    const operations = new OperationsService(database);
    const missing = (await operations.overview()).settlementReviews.items.find(
      (item) => item.bookingId === intent.id,
    );
    expect(missing?.report).toBeNull();
    await database.auditLog.create({
      data: {
        bookingId: intent.id,
        action: 'booking.supplier.settlement_review',
        metadata: { reportedAmount: 15639, reportedCurrency: 'GBP', unexpected: 'private fixture' },
      },
    });
    const overview = adminOperationsResponseSchema.parse(await operations.overview());
    expect(overview.settlementReviews.items.find((item) => item.bookingId === intent.id)).toEqual({
      bookingId: intent.id,
      hotelName: quote.hotelName,
      confirmationReference: 'CONFIRM-FIXTURE',
      quotedAmount: rate.price.baseAmount + rate.price.taxAmount + rate.price.feeAmount,
      quotedCurrency: rate.price.currency,
      report: { reportedCurrency: 'GBP', reportedAmount: 15639 },
    });
    expect(JSON.stringify(await bookings.get(userId, intent.id))).not.toContain('reportedAmount');
  });

  it('holds payment and fulfillment when the active TBO account mode differs from the quote', async () => {
    const staging = new ConfigService<Environment, true>({
      TBO_SUPPLIER_ENVIRONMENT: 'staging',
      MARKUP_BASIS_POINTS: 1000,
      QUOTE_TTL_SECONDS: 600,
    });
    const production = new ConfigService<Environment, true>({
      TBO_SUPPLIER_ENVIRONMENT: 'production',
    });
    const priced = new PricingService(
      database,
      staging,
      new CurrencyService(),
      new MarkupService(staging),
    );
    const quote = await createQuote(rate, [{ adults: 1, childrenAges: [] }], 'TBO', priced);
    const booking = await bookings.createIntent(userId, {
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
    });
    await bookings.updateGuests(userId, booking.id, {
      contactEmail: 'guest@example.test',
      contactPhone: '+12025550123',
      guests: [
        {
          title: 'Ms',
          firstName: 'Test',
          lastName: 'Guest',
          roomIndex: 0,
          type: 'ADULT',
          leadGuest: true,
        },
      ],
    });
    const event: VerifiedPaymentEvent = {
      id: randomUUID(),
      paymentId: '',
      providerPaymentId: '',
      type: 'payment.succeeded',
      amount: booking.price.totalAmount,
      currency: booking.price.currency,
    };
    const adapter = paymentProvider(event);
    const livePayments = new PaymentsService(database, adapter, production);
    const checkout = { bookingId: booking.id, idempotencyKey: randomUUID() };
    expect(await livePayments.methods(userId, booking.id)).toMatchObject({
      checkoutAvailable: false,
      reason: 'SUPPLIER_ENVIRONMENT_MISMATCH',
    });
    await expect(livePayments.checkout(userId, checkout)).rejects.toMatchObject({
      code: 'SUPPLIER_ENVIRONMENT_MISMATCH',
    });
    expect(await database.payment.count({ where: { bookingId: booking.id } })).toBe(0);
    const testPayments = new PaymentsService(database, adapter, staging);
    const original = await testPayments.checkout(userId, checkout);
    await expect(livePayments.checkout(userId, checkout)).rejects.toMatchObject({
      code: 'SUPPLIER_ENVIRONMENT_MISMATCH',
    });
    expect(adapter.createPayment).toHaveBeenCalledTimes(1);
    event.paymentId = original.paymentId;
    event.providerPaymentId = 'provider-' + original.paymentId;
    await testPayments.webhook('test-only', Buffer.from('sandbox-payment'), {});
    const supplier: HotelSupplier = {
      name: 'TBO',
      searchHotels: vi.fn(),
      getHotelDetails: vi.fn(),
      getAvailability: vi.fn(),
      recheckPrice: vi.fn(),
      createBooking: vi.fn(),
      getBooking: vi.fn(),
      cancelBooking: vi.fn(),
    };
    const fulfillment = new BookingFulfillmentService(database, supplier, production);
    await expect(fulfillment.fulfill(booking.id)).rejects.toMatchObject({
      code: 'SUPPLIER_ENVIRONMENT_MISMATCH',
    });
    expect(supplier.recheckPrice).not.toHaveBeenCalled();
    expect(supplier.createBooking).not.toHaveBeenCalled();
    expect((await bookings.get(userId, booking.id)).bookingStatus).toBe('BOOKING_PENDING');
  });

  it('isolates quotes and bookings by authenticated owner', async () => {
    const quote = await createQuote();
    await expect(
      bookings.createIntent(randomUUID(), { quoteId: quote.id, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ code: 'QUOTE_NOT_FOUND' });
    const booking = await bookings.createIntent(userId, {
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
    });
    await expect(bookings.get(randomUUID(), booking.id)).rejects.toMatchObject({
      code: 'BOOKING_NOT_FOUND',
    });
  });

  it('persists complete quote terms and the selling floor in immutable booking snapshots', async () => {
    const selectedRate: SupplierRate = {
      ...rate,
      price: { ...rate.price, minimumSellingAmount: 15000 },
      cancellationPolicies: [
        {
          roomIndex: 0,
          from: '2030-01-09T18:00:00',
          timeBasis: 'property-local',
          chargeType: 'percentage',
          percentageBasisPoints: 10000,
        },
      ],
      terms: {
        roomNames: [rate.roomName],
        amenities: ['Breakfast'],
        promotions: [],
        rateConditions: ['Present a matching photo ID.'],
        supplements: [
          {
            roomIndex: 0,
            payment: 'at-property',
            description: 'City tax',
            amount: 400,
            currency: 'EUR',
          },
        ],
      },
    };
    const quote = await createQuote(selectedRate);
    const response = await bookings.createIntent(userId, {
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
    });
    const persistedQuote = await database.priceQuote.findUniqueOrThrow({ where: { id: quote.id } });
    const booking = await database.booking.findUniqueOrThrow({ where: { id: response.id } });
    expect(persistedQuote.policySnapshot).toEqual({
      refundable: selectedRate.refundable,
      cancellationPolicies: selectedRate.cancellationPolicies,
      terms: selectedRate.terms,
    });
    expect(persistedQuote.pricingSnapshot).toMatchObject({
      baseAmount: 10000,
      taxAmount: 1000,
      feeAmount: 0,
      markupAmount: 4000,
      totalAmount: 15000,
      minimumSellingAmount: 15000,
    });
    expect(booking.policySnapshot).toEqual(persistedQuote.policySnapshot);
    expect(booking.pricingSnapshot).toEqual(persistedQuote.pricingSnapshot);
    expect(booking.totalAmount).toBe(15000);
    expect(persistedQuote.consumedAt).not.toBeNull();
    expect(JSON.stringify(response)).not.toContain('minimumSellingAmount');
    expect(JSON.stringify(response)).not.toContain(selectedRate.supplierRateId);
  });

  it('resolves concurrent checkout replays to one persisted payment and one gateway call', async () => {
    const fixture = await createReadyBooking(true);
    expect(fixture.checkoutReplay?.paymentId).toBe(fixture.checkout.paymentId);
    expect(fixture.provider.createPayment).toHaveBeenCalledTimes(1);
    expect(await database.payment.count({ where: { bookingId: fixture.booking.id } })).toBe(1);
  });

  it('deduplicates concurrent webhooks and ignores a late failure after success', async () => {
    const fixture = await createReadyBooking();
    const bytes = Buffer.from('authenticated-success-event');
    const results = await Promise.all([
      fixture.payments.webhook('test-only', bytes, {}),
      fixture.payments.webhook('test-only', bytes, {}),
    ]);
    expect(results.map((result) => result.duplicate).sort()).toEqual([false, true]);
    expect(
      await database.paymentEvent.count({ where: { paymentId: fixture.checkout.paymentId } }),
    ).toBe(1);
    expect(
      await database.outboxEvent.count({
        where: { dedupeKey: `booking-fulfillment:${fixture.booking.id}` },
      }),
    ).toBe(1);
    fixture.event.id = randomUUID();
    fixture.event.type = 'payment.failed';
    await fixture.payments.webhook('test-only', Buffer.from('authenticated-late-failure'), {});
    expect((await bookings.get(userId, fixture.booking.id)).paymentStatus).toBe(
      'PAYMENT_SUCCEEDED',
    );
  });

  it('rejects signed events with the wrong currency or amount before recording them', async () => {
    const fixture = await createReadyBooking();
    fixture.event.amount = 1;
    await expect(
      fixture.payments.webhook('test-only', Buffer.from('wrong-amount'), {}),
    ).rejects.toMatchObject({ code: 'PAYMENT_EVENT_MISMATCH' });
    expect(
      await database.paymentEvent.count({ where: { paymentId: fixture.checkout.paymentId } }),
    ).toBe(0);
    expect((await bookings.get(userId, fixture.booking.id)).paymentStatus).toBe('PAYMENT_PENDING');
  });

  it('rolls back deduplication, payment, and booking writes when downstream persistence fails', async () => {
    const fixture = await createReadyBooking();
    const collision = await database.outboxEvent.create({
      data: {
        kind: 'BOOKING_FULFILLMENT',
        aggregateId: fixture.booking.id,
        dedupeKey: `booking-fulfillment:${fixture.booking.id}`,
      },
    });
    const bytes = Buffer.from('rollback-event');
    await expect(fixture.payments.webhook('test-only', bytes, {})).rejects.toMatchObject({
      code: 'PAYMENT_EVENT_CONFLICT',
    });
    expect(
      await database.paymentEvent.count({ where: { paymentId: fixture.checkout.paymentId } }),
    ).toBe(0);
    expect(
      (await database.payment.findUniqueOrThrow({ where: { id: fixture.checkout.paymentId } }))
        .status,
    ).toBe('PAYMENT_PENDING');
    expect((await bookings.get(userId, fixture.booking.id)).paymentStatus).toBe('PAYMENT_PENDING');
    await database.outboxEvent.delete({ where: { id: collision.id } });
    await expect(fixture.payments.webhook('test-only', bytes, {})).resolves.toEqual({
      received: true,
      duplicate: false,
    });
  });

  it('does not retry supplier mutations after an ambiguous timeout and reconciles by stable reference', async () => {
    const fixture = await createReadyBooking();
    await fixture.payments.webhook('test-only', Buffer.from('paid-for-timeout'), {});
    const supplier: HotelSupplier = {
      name: 'test-only',
      searchHotels: vi.fn(),
      getHotelDetails: vi.fn(),
      getAvailability: vi.fn(),
      recheckPrice: vi.fn(async () => rate),
      createBooking: vi.fn().mockRejectedValue(new Error('timeout')),
      getBooking: vi.fn(async () => ({
        status: 'confirmed' as const,
        supplierBookingId: `confirmed-${fixture.booking.id}`,
      })),
      cancelBooking: vi.fn(),
    };
    const fulfillment = new BookingFulfillmentService(database, supplier);
    await fulfillment.fulfill(fixture.booking.id);
    expect((await bookings.get(userId, fixture.booking.id)).bookingStatus).toBe(
      'RECONCILIATION_REQUIRED',
    );
    await fulfillment.fulfill(fixture.booking.id);
    expect(supplier.createBooking).toHaveBeenCalledTimes(1);
    await database.booking.update({
      where: { id: fixture.booking.id },
      data: { supplierAttemptedAt: new Date(Date.now() - 10 * 60_000) },
    });
    await fulfillment.reconcile(fixture.booking.id);
    expect(supplier.getBooking).toHaveBeenCalledWith({
      clientReference: fixture.booking.id,
      bookingReference: (
        await database.booking.findUniqueOrThrow({ where: { id: fixture.booking.id } })
      ).supplierReferenceId,
      verification: {
        bookedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        hotelId: rate.hotelId,
        checkIn: '2030-01-10',
        checkOut: '2030-01-12',
        roomNames: [rate.roomName],
        currency: 'USD',
        netAmount: 11000,
      },
    });
    expect((await bookings.get(userId, fixture.booking.id)).bookingStatus).toBe(
      'BOOKING_CONFIRMED',
    );
  });

  it('retains the supplier reference across a detail outage and records a confirmed settlement discrepancy once', async () => {
    const fixture = await createReadyBooking();
    const id = fixture.booking.id;
    await fixture.payments.webhook('test-only', Buffer.from('paid-for-detail-check'), {});
    const confirmation = 'ref-' + id;
    const lookup = vi
      .fn<HotelSupplier['getBooking']>()
      .mockRejectedValueOnce(new Error('detail unavailable'))
      .mockResolvedValue({
        status: 'confirmed',
        supplierBookingId: confirmation,
        confirmationNumber: confirmation,
        settlementReview: { currency: 'GBP', amount: 15639 },
      });
    const supplier: HotelSupplier = {
      name: 'test-only',
      searchHotels: vi.fn(),
      getHotelDetails: vi.fn(),
      getAvailability: vi.fn(),
      recheckPrice: vi.fn(async () => rate),
      createBooking: vi.fn(async () => ({
        status: 'confirmed' as const,
        supplierBookingId: confirmation,
        requiresVerification: true,
      })),
      getBooking: lookup,
      cancelBooking: vi.fn(),
    };
    const service = new BookingFulfillmentService(database, supplier);
    await expect(service.fulfill(id)).rejects.toThrow('detail unavailable');
    expect(await database.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
      bookingStatus: 'RECONCILIATION_REQUIRED',
      supplierBookingId: confirmation,
      confirmedAt: null,
    });
    await service.fulfill(id);
    await Promise.all([service.reconcile(id), service.reconcile(id)]);
    await service.reconcile(id);
    expect(supplier.createBooking).toHaveBeenCalledTimes(1);
    expect(await database.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
      bookingStatus: 'RECONCILIATION_REQUIRED',
      failureCode: 'SUPPLIER_SETTLEMENT_REVIEW',
      confirmedAt: expect.any(Date),
      confirmationNumber: confirmation,
      paymentStatus: 'PAYMENT_SUCCEEDED',
      currency: 'USD',
      totalAmount: 12000,
    });
    const audits = await database.auditLog.findMany({
      where: { bookingId: id, action: 'booking.supplier.settlement_review' },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toEqual({ reportedCurrency: 'GBP', reportedAmount: 15639 });
    expect(await database.refund.count({ where: { bookingId: id } })).toBe(0);
    expect(
      await database.outboxEvent.count({ where: { dedupeKey: 'booking-confirmation:' + id } }),
    ).toBe(0);
  });

  it('preserves payment for review when a post-dispatch lookup reports cancellation without a verified penalty', async () => {
    const fixture = await createReadyBooking();
    await fixture.payments.webhook('test-only', Buffer.from('paid-for-cancelled-lookup'), {});
    const id = fixture.booking.id;
    const receipt = { supplierBookingId: 'ref-' + id };
    const supplier: HotelSupplier = {
      name: 'test-only',
      searchHotels: vi.fn(),
      getHotelDetails: vi.fn(),
      getAvailability: vi.fn(),
      recheckPrice: vi.fn(async () => rate),
      createBooking: vi.fn(async () => ({ status: 'pending' as const, ...receipt })),
      getBooking: vi.fn(async () => ({ status: 'cancelled' as const, ...receipt })),
      cancelBooking: vi.fn(),
    };
    const service = new BookingFulfillmentService(database, supplier);
    await service.fulfill(id);
    await Promise.all([service.reconcile(id), service.reconcile(id)]);
    await service.reconcile(id);
    expect(await database.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
      bookingStatus: 'RECONCILIATION_REQUIRED',
      paymentStatus: 'PAYMENT_SUCCEEDED',
      failureCode: 'SUPPLIER_CANCELLATION_REVIEW',
    });
    expect(await database.refund.count({ where: { bookingId: id } })).toBe(0);
    expect(
      await database.auditLog.count({
        where: { bookingId: id, action: 'booking.supplier.cancellation_review' },
      }),
    ).toBe(1);
    expect(supplier.createBooking).toHaveBeenCalledTimes(1);
  });

  it.each(['price', 'selling floor', 'terms', 'meal plan'] as const)(
    'requests a refund without sending a supplier mutation if the accepted %s changes',
    async (changed) => {
      const fixture = await createReadyBooking();
      await fixture.payments.webhook('test-only', Buffer.from('paid-before-price-change'), {});
      const rechecked: SupplierRate = {
        ...rate,
        ...(changed === 'meal plan' ? { mealType: 'Room_Only' } : {}),
        price: {
          ...rate.price,
          ...(changed === 'price' ? { baseAmount: 20000 } : {}),
          ...(changed === 'selling floor' ? { minimumSellingAmount: 12001 } : {}),
        },
        ...(changed === 'terms'
          ? {
              terms: {
                roomNames: [rate.roomName],
                amenities: [],
                promotions: [],
                rateConditions: ['New mandatory condition'],
                supplements: [],
              },
            }
          : {}),
      };
      const supplier: HotelSupplier = {
        name: 'test-only',
        searchHotels: vi.fn(),
        getHotelDetails: vi.fn(),
        getAvailability: vi.fn(),
        recheckPrice: vi.fn(async () => rechecked),
        createBooking: vi.fn(),
        getBooking: vi.fn(),
        cancelBooking: vi.fn(),
      };
      const fulfillment = new BookingFulfillmentService(database, supplier);
      await fulfillment.fulfill(fixture.booking.id);
      await fulfillment.fulfill(fixture.booking.id);
      const booking = await bookings.get(userId, fixture.booking.id);
      expect(booking.bookingStatus).toBe('BOOKING_FAILED');
      expect(booking.paymentStatus).toBe('REFUND_PENDING');
      expect(supplier.createBooking).not.toHaveBeenCalled();
      expect(await database.refund.count({ where: { bookingId: booking.id } })).toBe(1);
      expect(await database.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject(
        { failureCode: 'HOTEL_RATE_CHANGED', supplierAttemptedAt: null },
      );
    },
  );

  it.each([11999, 12000])(
    'accepts a rechecked selling floor within the already accepted total: %s',
    async (minimumSellingAmount) => {
      const fixture = await createReadyBooking();
      await fixture.payments.webhook('test-only', Buffer.from('paid-before-floor-recheck'), {});
      const supplier: HotelSupplier = {
        name: 'test-only',
        searchHotels: vi.fn(),
        getHotelDetails: vi.fn(),
        getAvailability: vi.fn(),
        recheckPrice: vi.fn(async () => ({
          ...rate,
          price: { ...rate.price, minimumSellingAmount },
        })),
        createBooking: vi.fn(async () => ({
          status: 'confirmed' as const,
          supplierBookingId: `confirmed-${fixture.booking.id}`,
        })),
        getBooking: vi.fn(),
        cancelBooking: vi.fn(),
      };
      const fulfillment = new BookingFulfillmentService(database, supplier);
      await fulfillment.fulfill(fixture.booking.id);
      const booking = await bookings.get(userId, fixture.booking.id);
      expect(booking.bookingStatus).toBe('BOOKING_CONFIRMED');
      expect(supplier.createBooking).toHaveBeenCalledTimes(1);
      expect(await database.refund.count({ where: { bookingId: booking.id } })).toBe(0);
    },
  );

  it('prevents a paused worker from dispatching after stale undispatched work entered refunds', async () => {
    const fixture = await createReadyBooking();
    await fixture.payments.webhook('test-only', Buffer.from('paid-before-stalled-recheck'), {});
    let announceRecheck: () => void = () => {};
    let completeRecheck: (value: SupplierRate) => void = () => {};
    const recheckStarted = new Promise<void>((resolve) => {
      announceRecheck = resolve;
    });
    const recheckResult = new Promise<SupplierRate>((resolve) => {
      completeRecheck = resolve;
    });
    const supplier: HotelSupplier = {
      name: 'test-only',
      searchHotels: vi.fn(),
      getHotelDetails: vi.fn(),
      getAvailability: vi.fn(),
      recheckPrice: vi.fn(async () => {
        announceRecheck();
        return recheckResult;
      }),
      createBooking: vi.fn(),
      getBooking: vi.fn(),
      cancelBooking: vi.fn(),
    };
    const fulfillment = new BookingFulfillmentService(database, supplier);
    const pending = fulfillment.fulfill(fixture.booking.id);
    await recheckStarted;
    await database.booking.update({
      where: { id: fixture.booking.id },
      data: { updatedAt: new Date(Date.now() - 20 * 60_000) },
    });
    await fulfillment.reconcile(fixture.booking.id);
    completeRecheck(rate);
    await pending;
    expect((await bookings.get(userId, fixture.booking.id)).paymentStatus).toBe('REFUND_PENDING');
    expect(supplier.createBooking).not.toHaveBeenCalled();
  });

  it('does not dispatch when the maximum fulfillment window expires during supplier recheck', async () => {
    const fixture = await createReadyBooking();
    await fixture.payments.webhook('test-only', Buffer.from('paid-before-expiring-recheck'), {});
    const persisted = await database.booking.findUniqueOrThrow({
      where: { id: fixture.booking.id },
      include: { quote: true },
    });
    const supplier: HotelSupplier = {
      name: 'test-only',
      searchHotels: vi.fn(),
      getHotelDetails: vi.fn(),
      getAvailability: vi.fn(),
      recheckPrice: vi.fn(async () => {
        vi.setSystemTime(persisted.createdAt.getTime() + 3_600_001);
        return rate;
      }),
      createBooking: vi.fn(),
      getBooking: vi.fn(),
      cancelBooking: vi.fn(),
    };
    // Only move the clock: database/network timers continue to run normally.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await new BookingFulfillmentService(database, supplier).fulfill(fixture.booking.id);
    } finally {
      vi.useRealTimers();
    }
    expect(supplier.recheckPrice).toHaveBeenCalledTimes(1);
    expect(supplier.createBooking).not.toHaveBeenCalled();
    expect(
      await database.booking.findUniqueOrThrow({ where: { id: fixture.booking.id } }),
    ).toMatchObject({
      bookingStatus: 'BOOKING_FAILED',
      paymentStatus: 'REFUND_PENDING',
      supplierAttemptedAt: null,
      failureCode: 'QUOTE_EXPIRED_BEFORE_FULFILLMENT',
    });
    expect(await database.refund.count({ where: { bookingId: fixture.booking.id } })).toBe(1);
  });

  it('allows a slow payment past the original quote only after unchanged live terms are rechecked', async () => {
    const fixture = await createReadyBooking();
    await fixture.payments.webhook('test-only', Buffer.from('slow-paid-checkout'), {});
    const persisted = await database.booking.findUniqueOrThrow({
      where: { id: fixture.booking.id },
    });
    await database.priceQuote.update({
      where: { id: persisted.quoteId },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const supplier: HotelSupplier = {
      name: 'test-only',
      searchHotels: vi.fn(),
      getHotelDetails: vi.fn(),
      getAvailability: vi.fn(),
      recheckPrice: vi.fn(async () => rate),
      createBooking: vi.fn(async () => ({
        status: 'confirmed' as const,
        supplierBookingId: `confirmed-${fixture.booking.id}`,
      })),
      getBooking: vi.fn(),
      cancelBooking: vi.fn(),
    };
    await new BookingFulfillmentService(database, supplier).fulfill(fixture.booking.id);
    expect(supplier.recheckPrice).toHaveBeenCalledTimes(1);
    expect(supplier.createBooking).toHaveBeenCalledTimes(1);
    expect((await bookings.get(userId, fixture.booking.id)).bookingStatus).toBe(
      'BOOKING_CONFIRMED',
    );
    expect(
      (
        await database.priceQuote.findUniqueOrThrow({ where: { id: persisted.quoteId } })
      ).expiresAt.getTime(),
    ).toBeLessThan(Date.now());
  });

  it('reconciles a payment lookup atomically and deduplicates fulfillment and receipt work', async () => {
    const fixture = await createReadyBooking();
    vi.mocked(fixture.provider.verifyPayment).mockResolvedValue({
      paymentId: fixture.checkout.paymentId,
      providerPaymentId: fixture.event.providerPaymentId,
      amount: fixture.event.amount,
      currency: fixture.event.currency,
      status: 'succeeded',
    });
    await Promise.all([
      fixture.payments.reconcile(fixture.checkout.paymentId),
      fixture.payments.reconcile(fixture.checkout.paymentId),
    ]);
    expect((await bookings.get(userId, fixture.booking.id)).paymentStatus).toBe(
      'PAYMENT_SUCCEEDED',
    );
    expect(
      await database.outboxEvent.count({
        where: { dedupeKey: `booking-fulfillment:${fixture.booking.id}` },
      }),
    ).toBe(1);
    expect(
      await database.outboxEvent.count({
        where: { dedupeKey: `payment-receipt:${fixture.checkout.paymentId}` },
      }),
    ).toBe(1);
  });

  it('claims one refund, reconciles an ambiguous response, and records a partial refund amount', async () => {
    const fixture = await createReadyBooking();
    await fixture.payments.webhook('test-only', Buffer.from('paid-before-refund'), {});
    const refund = await database.refund.create({
      data: {
        bookingId: fixture.booking.id,
        paymentId: fixture.checkout.paymentId,
        idempotencyKey: `integration-refund:${fixture.booking.id}`,
        amount: 4000,
        currency: 'USD',
        reason: 'Cancellation penalty',
      },
    });
    await database.booking.update({
      where: { id: fixture.booking.id },
      data: { bookingStatus: 'BOOKING_CANCELLED', paymentStatus: 'REFUND_PENDING' },
    });
    await database.payment.update({
      where: { id: fixture.checkout.paymentId },
      data: { status: 'REFUND_PENDING' },
    });
    vi.mocked(fixture.provider.refundPayment).mockRejectedValue(
      new Error('Provider committed; response lost'),
    );
    fixture.provider.findRefund = vi
      .fn()
      .mockResolvedValue({ providerRefundId: `refunded-${refund.id}`, status: 'succeeded' });
    await expect(fixture.payments.processRefund(refund.id)).rejects.toMatchObject({
      code: 'REFUND_OUTCOME_UNKNOWN',
    });
    await Promise.all([
      fixture.payments.processRefund(refund.id),
      fixture.payments.processRefund(refund.id),
    ]);
    expect(fixture.provider.refundPayment).toHaveBeenCalledTimes(1);
    expect(await database.refund.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({
      amount: 4000,
      status: 'SUCCEEDED',
    });
    expect((await bookings.get(userId, fixture.booking.id)).paymentStatus).toBe('REFUNDED');
    expect(
      (await database.payment.findUniqueOrThrow({ where: { id: fixture.checkout.paymentId } }))
        .amount,
    ).toBe(12000);
    expect(
      await database.outboxEvent.count({ where: { dedupeKey: `refund-status:${refund.id}` } }),
    ).toBe(1);
  });
  it('retries unknown email delivery using its immutable payload and stops before provider key expiry', async () => {
    const fixture = await createReadyBooking();
    await fixture.payments.webhook('test-only', Buffer.from('paid-email-retry'), {});
    const config = new ConfigService<Environment, true>({
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_synthetic',
      EMAIL_FROM: 'sender@example.test',
      WEB_ORIGIN: 'https://hotel.example.test',
    });
    const provider = new ResendEmailProvider(config);
    const send = vi
      .spyOn(provider, 'send')
      .mockRejectedValueOnce(new Error('Response lost'))
      .mockResolvedValue(randomUUID());
    const notifications = new NotificationsService(database, config, provider);
    await expect(notifications.sendPaymentReceipt(fixture.booking.id)).rejects.toMatchObject({
      code: 'EMAIL_OUTCOME_UNKNOWN',
    });
    const operations = new OperationsService(database);
    const queued = adminOperationsResponseSchema.parse(await operations.overview());
    const issue = queued.emailDeliveryIssues?.items.find(
      (item) => item.bookingId === fixture.booking.id,
    );
    expect(issue).toMatchObject({ kind: 'payment-receipt', status: 'unknown', product: 'hotel' });
    expect(issue).not.toHaveProperty('payload');
    const originalPayload = send.mock.calls[0]?.[0];
    await database.booking.update({
      where: { id: fixture.booking.id },
      data: { hotelName: 'A changed name after the initial attempt' },
    });
    await notifications.sendPaymentReceipt(fixture.booking.id);
    expect(
      (await operations.overview()).emailDeliveryIssues.items.some(
        (item) => item.bookingId === fixture.booking.id,
      ),
    ).toBe(false);
    expect(send.mock.calls[1]?.[0]).toEqual(originalPayload);
    expect(send.mock.calls[1]?.[1]).toBe(send.mock.calls[0]?.[1]);
    await notifications.sendPaymentReceipt(fixture.booking.id);
    expect(send).toHaveBeenCalledTimes(2);
    await database.notificationDelivery.update({
      where: { dedupeKey: `payment-receipt:${fixture.booking.id}` },
      data: {
        providerMessageId: null,
        status: 'unknown',
        attemptedAt: new Date(Date.now() - 24 * 60 * 60_000),
      },
    });
    await expect(notifications.sendPaymentReceipt(fixture.booking.id)).rejects.toMatchObject({
      code: 'EMAIL_RECONCILIATION_REQUIRED',
    });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('claims one concurrent email send and prevents delayed sent events from regressing delivery', async () => {
    const fixture = await createReadyBooking();
    await fixture.payments.webhook('test-only', Buffer.from('paid-concurrent-email'), {});
    const config = new ConfigService<Environment, true>({
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_synthetic',
      EMAIL_FROM: 'sender@example.test',
      WEB_ORIGIN: 'https://hotel.example.test',
    });
    const provider = new ResendEmailProvider(config);
    const messageId = randomUUID();
    const send = vi.spyOn(provider, 'send').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return messageId;
    });
    const notifications = new NotificationsService(database, config, provider);
    await Promise.allSettled([
      notifications.sendPaymentReceipt(fixture.booking.id),
      notifications.sendPaymentReceipt(fixture.booking.id),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    const verified = vi.spyOn(provider, 'verifyWebhook').mockReturnValue({
      id: 'msg_delivered',
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: messageId },
    });
    await notifications.webhook(Buffer.from('verified-by-test-provider'), {});
    verified.mockReturnValue({
      id: 'msg_sent_delayed',
      type: 'email.sent',
      created_at: new Date(Date.now() + 1000).toISOString(),
      data: { email_id: messageId },
    });
    await notifications.webhook(Buffer.from('verified-by-test-provider'), {});
    expect(
      await database.notificationDelivery.findUniqueOrThrow({
        where: { providerMessageId: messageId },
      }),
    ).toMatchObject({ status: 'delivered', lastEventId: 'msg_delivered' });
  });
});
