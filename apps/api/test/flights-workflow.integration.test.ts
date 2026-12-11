import { randomUUID } from 'node:crypto';

import { type CreateFlightBooking, type FlightSearchRequest } from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import type { RedisService } from '../src/infrastructure/redis/redis.service';
import { FlightCancellationsService } from '../src/modules/flights/flight-cancellations.service';
import { FlightFulfillmentService } from '../src/modules/flights/flight-fulfillment.service';
import type { FlightSupplier, SupplierFlightReview } from '../src/modules/flights/flight-supplier';
import { FlightsService } from '../src/modules/flights/flights.service';
import { PaymentsService } from '../src/modules/payments/payments.service';
import type {
  PaymentProvider,
  VerifiedPaymentEvent,
} from '../src/modules/payments/providers/payment-provider';
import { CurrencyService } from '../src/modules/pricing/currency.service';
import { MarkupService } from '../src/modules/pricing/markup.service';
import { PricingService } from '../src/modules/pricing/pricing.service';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.toLowerCase().includes('test'))
  throw new Error('Use a dedicated test database.');
const db = new DatabaseService(new ConfigService<Environment, true>({ DATABASE_URL: url }));
const flightSettings = {
  TBO_AIR_READS_ENABLED: true,
  TBO_AIR_BOOKINGS_ENABLED: true,
  JOBS_ENABLED: true,
  MARKUP_BASIS_POINTS: 1000,
  QUOTE_TTL_SECONDS: 300,
  MAX_PAYMENT_FULFILLMENT_SECONDS: 3600,
};
const config = new ConfigService<Environment, true>(flightSettings);
const pricing = new PricingService(db, config, new CurrencyService(), new MarkupService(config));
const owner = randomUUID();
const other = randomUUID();
const criteria: FlightSearchRequest = {
  origin: 'LHR',
  destination: 'JED',
  departureDate: '2035-01-10',
  adults: 1,
  children: 0,
  infants: 0,
  currency: 'GBP',
  cabinClass: 'economy',
};

function setup(isLcc = false, environment: 'staging' | 'production' = 'staging') {
  const values = new Map<string, string>();
  const redis = {
    client: {
      get: (key: string) => Promise.resolve(values.get(key) ?? null),
      pipeline: () => {
        const writes: Promise<[null, string]>[] = [];
        return {
          set: (key: string, value: string) => {
            values.set(key, value);
            writes.push(Promise.resolve([null, 'OK']));
          },
          exec: () => Promise.all(writes),
        };
      },
    },
  } as unknown as RedisService;
  const reviewed: SupplierFlightReview = {
    reference: 'private-' + randomUUID(),
    reconciliationReference: randomUUID(),
    isLcc,
    refundable: false,
    segments: [
      [
        {
          origin: 'LHR',
          destination: 'JED',
          departure: '2035-01-10T10:00:00',
          arrival: '2035-01-10T18:00:00',
          airline: 'XX',
          flightNumber: '101',
          cabinClass: 'economy',
          checkedBaggage: '20 kg',
          cabinBaggage: '7 kg',
          fareClass: 'Y',
        },
      ],
    ],
    price: { currency: 'GBP', baseAmount: 20000, taxAmount: 1500, feeAmount: 500 },
    rules: ['Changes subject to fee.'],
    services: [],
    passportRequired: true,
    bookingSupported: true,
  };
  const search = vi.fn<FlightSupplier['search']>(async () => [reviewed]);
  const review = vi.fn<FlightSupplier['review']>(async () => reviewed);
  const dispatch = vi.fn<FlightSupplier['dispatch']>(async () => ({
    status: 'pending',
    pnr: 'ABCDEF',
    bookingId: '123',
  }));
  const lookup = vi.fn<FlightSupplier['getBooking']>(async () => ({
    status: 'ticketed',
    tickets: [{ passengerIndex: 0, number: '1234567890123' }],
    pnr: 'ABCDEF',
    bookingId: '123',
  }));
  const prepareDispatch = vi.fn<NonNullable<FlightSupplier['prepareDispatch']>>(
    async (input, operation) => () => dispatch(input, operation),
  );
  const releaseHold = vi.fn(async () => {});
  const refundQuote = {
    currency: 'GBP',
    creditAmount: 19000,
    reference: 'verified-' + randomUUID(),
  };
  const quoteTicketRefund = vi.fn(async () => refundQuote);
  const submitTicketRefund = vi.fn<NonNullable<FlightSupplier['submitTicketRefund']>>(async () => ({
    status: 'pending',
  }));
  const supplier = {
    prepareDispatch,
    assertRefundAvailable() {},
    quoteTicketRefund,
    submitTicketRefund,
    cacheScope: 'fixture-account',
    search,
    review,
    dispatch,
    getBooking: lookup,
    releaseHold,
    assertReleaseAvailable() {},
  };
  const cancellations = new FlightCancellationsService(db, supplier);
  const flights = new FlightsService(
    supplier,
    pricing,
    redis,
    db,
    new ConfigService<Environment, true>({ ...flightSettings, TBO_AIR_ENVIRONMENT: environment }),
  );
  const fulfillment = new FlightFulfillmentService(db, supplier, pricing, config);
  const event: VerifiedPaymentEvent = {
    id: randomUUID(),
    paymentId: '',
    providerPaymentId: '',
    type: 'payment.succeeded',
    amount: 24000,
    currency: 'GBP',
  };
  const provider: PaymentProvider = {
    name: 'flight-test',
    assertConfigured() {},
    createPayment: vi.fn(async (input) => ({
      providerPaymentId: 'session-' + input.paymentId,
      redirectUrl: 'https://example.test/checkout',
      expiresAt: new Date(Date.now() + 60_000),
    })),
    verifyWebhook: vi.fn(async () => event),
    verifyPayment: vi.fn(),
    refundPayment: vi.fn(async () => ({
      providerRefundId: randomUUID(),
      status: 'succeeded' as const,
    })),
  };
  const payments = new PaymentsService(db, provider, config, supplier);
  async function quoteRequest() {
    const { offers } = await flights.search(criteria, '192.0.2.1');
    const offer = offers[0]!;
    const quote = await flights.review(owner, offer.offerId);
    const request: CreateFlightBooking = {
      quoteId: quote.quoteId,
      idempotencyKey: randomUUID(),
      acceptedTerms: true,
      contact: {
        email: 'traveller@example.test',
        dialCode: '+44',
        phone: '1234567890',
        address: 'Test road',
        city: 'London',
        countryCode: 'GB',
        countryName: 'United Kingdom',
      },
      travellers: [
        {
          type: 'adult',
          title: 'Ms',
          firstName: 'Synthetic',
          lastName: 'Traveller',
          dateOfBirth: '1990-02-05',
          gender: 'female',
          nationality: 'GB',
          passportNumber: 'TEST12345',
          passportExpiry: '2036-02-01',
        },
      ],
    };
    return { request, quote, offer };
  }
  async function paid() {
    const { request } = await quoteRequest();
    const booking = await flights.createBooking(owner, request);
    const checkoutRequest = { bookingId: booking.id, idempotencyKey: randomUUID() };
    const [a, b] = await Promise.all([
      payments.checkout(owner, checkoutRequest, 'flight'),
      payments.checkout(owner, checkoutRequest, 'flight'),
    ]);
    expect(a.paymentId).toBe(b.paymentId);
    expect(provider.createPayment).toHaveBeenCalledTimes(1);
    event.paymentId = a.paymentId;
    event.providerPaymentId = 'session-' + a.paymentId;
    await payments.webhook('flight-test', Buffer.from('authenticated-test-event'), {});
    await payments.webhook('flight-test', Buffer.from('authenticated-test-event'), {});
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: booking.id, kind: 'FLIGHT_FULFILLMENT' },
      }),
    ).toBe(1);
    return booking.id;
  }
  return {
    prepareDispatch,
    refundQuote,
    quoteTicketRefund,
    submitTicketRefund,
    releaseHold,
    cancellations,
    reviewed,
    search,
    review,
    dispatch,
    lookup,
    flights,
    fulfillment,
    quoteRequest,
    paid,
    payments,
    provider,
  };
}

describe('durable flight sales with PostgreSQL', () => {
  beforeAll(async () => {
    await db.user.createMany({
      data: [owner, other].map((id) => ({ id, clerkId: 'flight-test-' + id })),
    });
  });
  afterAll(async () => {
    const bookings = await db.flightBooking.findMany({
      where: { userId: owner },
      select: { id: true, payments: { select: { id: true } }, refunds: { select: { id: true } } },
    });
    const ids = bookings.map((b) => b.id);
    const paymentIds = bookings.flatMap((b) => b.payments.map((p) => p.id));
    const refundIds = bookings.flatMap((b) => b.refunds.map((r) => r.id));
    for (const id of ids)
      await db.auditLog.deleteMany({
        where: { metadata: { path: ['flightBookingId'], equals: id } },
      });
    for (const id of paymentIds)
      await db.auditLog.deleteMany({ where: { metadata: { path: ['paymentId'], equals: id } } });
    for (const id of refundIds)
      await db.auditLog.deleteMany({ where: { metadata: { path: ['refundId'], equals: id } } });
    await db.outboxEvent.deleteMany({
      where: { aggregateId: { in: [...ids, ...paymentIds, ...refundIds] } },
    });
    await db.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await db.refund.deleteMany({ where: { flightBookingId: { in: ids } } });
    await db.payment.deleteMany({ where: { flightBookingId: { in: ids } } });
    await db.flightCancellation.deleteMany({ where: { bookingId: { in: ids } } });
    await db.flightBooking.deleteMany({ where: { userId: owner } });
    await db.flightQuote.deleteMany({ where: { userId: owner } });
    await db.user.deleteMany({ where: { id: { in: [owner, other] } } });
    await db.$disconnect();
  });
  it('preserves the sale environment on historical bookings and receipts after the API profile changes', async () => {
    const staging = setup();
    const production = setup(false, 'production');
    const stagedId = await staging.paid();
    const liveId = await production.paid();
    expect((await production.flights.getBooking(owner, stagedId)).quote.environment).toBe(
      'staging',
    );
    expect(await production.flights.document(owner, stagedId, 'receipt')).toContain('Test charge');
    expect((await staging.flights.getBooking(owner, liveId)).quote.environment).toBe('production');
    expect(await staging.flights.document(owner, liveId, 'receipt')).toContain('Amount paid');
  });
  it('keeps tokens and passenger documents private and consumes a quote atomically for its owner', async () => {
    const f = setup();
    const { request, offer, quote } = await f.quoteRequest();
    expect(JSON.stringify({ offer, quote })).not.toContain(f.reviewed.reference);
    expect(quote.price.totalAmount).toBe(24000);
    await expect(f.flights.createBooking(other, request)).rejects.toMatchObject({
      code: 'FLIGHT_QUOTE_NOT_FOUND',
    });
    const bad = {
      ...request,
      travellers: request.travellers.map((v) => ({
        ...v,
        passportNumber: undefined,
        passportExpiry: undefined,
      })),
    };
    await expect(f.flights.createBooking(owner, bad)).rejects.toMatchObject({
      code: 'INVALID_FLIGHT_TRAVELLER',
    });
    const [a, b] = await Promise.all([
      f.flights.createBooking(owner, request),
      f.flights.createBooking(owner, request),
    ]);
    expect(a.id).toBe(b.id);
    expect(JSON.stringify(a)).not.toContain('TEST12345');
    await expect(
      f.flights.createBooking(owner, { ...request, idempotencyKey: randomUUID() }),
    ).rejects.toMatchObject({ code: 'FLIGHT_QUOTE_USED' });
    await expect(f.flights.getBooking(other, a.id)).rejects.toMatchObject({
      code: 'FLIGHT_BOOKING_NOT_FOUND',
    });
    expect((await f.flights.listBookings(other, 1)).items).toEqual([]);
    expect(f.dispatch).not.toHaveBeenCalled();
  });
  it('supports read-only fares while refusing booking, mismatched itineraries and expired quotes', async () => {
    const f = setup();
    f.reviewed.bookingSupported = false;
    const readOnly = await f.quoteRequest();
    expect(readOnly.quote.bookingAvailable).toBe(false);
    await expect(f.flights.createBooking(owner, readOnly.request)).rejects.toMatchObject({
      code: 'FLIGHT_BOOKING_UNAVAILABLE',
    });
    f.reviewed.bookingSupported = true;
    const current = await f.quoteRequest();
    await db.flightQuote.update({
      where: { id: current.quote.quoteId },
      data: { expiresAt: new Date(0) },
    });
    await expect(f.flights.createBooking(owner, current.request)).rejects.toMatchObject({
      code: 'FLIGHT_OFFER_EXPIRED',
    });
    f.reviewed.segments[0]![0]!.arrival = '2035-01-10T19:00:00';
    await expect(f.flights.review(owner, current.offer.offerId)).rejects.toMatchObject({
      code: 'FLIGHT_OFFER_CHANGED',
    });
  });
  it('reconciles a lost GDS Book response, issues one Ticket, and verifies it independently', async () => {
    const f = setup();
    const id = await f.paid();
    f.dispatch.mockRejectedValueOnce(new Error('lost response'));
    f.lookup.mockResolvedValueOnce({ status: 'pending' });
    await Promise.all([f.fulfillment.fulfill(id), f.fulfillment.fulfill(id)]);
    expect(f.dispatch).toHaveBeenCalledTimes(1);
    expect(f.dispatch.mock.calls[0]?.[1]).toBe('book');
    await expect(f.fulfillment.reconcile(id)).rejects.toMatchObject({
      code: 'FLIGHT_OUTCOME_UNKNOWN',
    });
    expect(await db.refund.count({ where: { flightBookingId: id } })).toBe(0);
    f.lookup.mockResolvedValueOnce({ status: 'held', pnr: 'ABCDEF', bookingId: '123' });
    await f.fulfillment.reconcile(id);
    expect((await f.flights.getBooking(owner, id)).status).toBe('HELD');
    await Promise.all([f.fulfillment.fulfill(id), f.fulfillment.fulfill(id)]);
    expect(f.dispatch.mock.calls.map(([, operation]) => operation)).toEqual(['book', 'ticket']);
    expect(f.dispatch.mock.calls[1]?.[0].hold).toEqual({ pnr: 'ABCDEF', bookingId: '123' });
    expect(await f.flights.getBooking(owner, id)).toMatchObject({
      status: 'TICKETED',
      paymentStatus: 'PAYMENT_SUCCEEDED',
      pnr: 'ABCDEF',
    });
    expect(
      await db.outboxEvent.count({ where: { aggregateId: id, kind: 'FLIGHT_TICKET_EMAIL' } }),
    ).toBe(1);
  });
  it('tickets LCC directly once and holds an ambiguous response for lookup', async () => {
    const f = setup(true);
    const id = await f.paid();
    f.dispatch.mockRejectedValueOnce(new Error('timeout'));
    await f.fulfillment.fulfill(id);
    await f.fulfillment.fulfill(id);
    expect(f.dispatch.mock.calls.map(([, operation]) => operation)).toEqual(['ticket']);
    f.lookup.mockResolvedValueOnce({ status: 'held', pnr: 'ABCDEF', bookingId: '123' });
    await expect(f.fulfillment.reconcile(id)).rejects.toMatchObject({
      code: 'FLIGHT_OUTCOME_UNKNOWN',
    });
    expect((await f.flights.getBooking(owner, id)).pnr).toBeUndefined();
    await f.fulfillment.reconcile(id);
    expect((await f.flights.getBooking(owner, id)).status).toBe('TICKETED');
  });
  it('refunds a changed paid fare once before dispatch and never refunds an ambiguous hold', async () => {
    const f = setup();
    const id = await f.paid();
    f.reviewed.price.baseAmount += 100;
    await Promise.all([f.fulfillment.fulfill(id), f.fulfillment.fulfill(id)]);
    expect(f.dispatch).not.toHaveBeenCalled();
    const refund = await db.refund.findFirstOrThrow({ where: { flightBookingId: id } });
    expect(refund.amount).toBe(24000);
    await f.payments.processRefund(refund.id);
    await f.payments.processRefund(refund.id);
    expect(f.provider.refundPayment).toHaveBeenCalledTimes(1);
    expect(await f.flights.getBooking(owner, id)).toMatchObject({
      status: 'FAILED',
      paymentStatus: 'REFUNDED',
      refundedAmount: 24000,
    });
    const held = setup();
    const heldId = await held.paid();
    held.lookup.mockResolvedValueOnce({ status: 'held', pnr: 'ABCDEF', bookingId: '123' });
    await held.fulfillment.fulfill(heldId);
    held.reviewed.rules = ['Different fare conditions.'];
    await held.fulfillment.fulfill(heldId);
    expect(held.dispatch).toHaveBeenCalledTimes(1);
    expect(await held.flights.getBooking(owner, heldId)).toMatchObject({
      status: 'REVIEW_REQUIRED',
      paymentStatus: 'PAYMENT_SUCCEEDED',
    });
    expect(await db.refund.count({ where: { flightBookingId: heldId } })).toBe(0);
  });
  it('requires passenger-attributed ticket numbers, protects downloads and confirms a reviewed partial refund once', async () => {
    const f = setup(true);
    const id = await f.paid();
    f.lookup.mockResolvedValueOnce({ status: 'ticketed', pnr: 'ABCDEF', bookingId: '123' });
    await expect(f.fulfillment.fulfill(id)).rejects.toMatchObject({
      code: 'FLIGHT_OUTCOME_UNKNOWN',
    });
    await expect(f.flights.document(owner, id, 'ticket')).rejects.toMatchObject({
      code: 'FLIGHT_DOCUMENT_PENDING',
    });
    expect(await f.flights.document(owner, id, 'receipt')).toContain('Flight payment receipt');
    await f.fulfillment.reconcile(id);
    const ticket = await f.flights.document(owner, id, 'ticket');
    expect(ticket).toContain('1234567890123');
    expect(ticket).not.toContain('TEST12345');
    await expect(f.flights.document(other, id, 'ticket')).rejects.toMatchObject({
      code: 'FLIGHT_BOOKING_NOT_FOUND',
    });
    await f.cancellations.request(owner, id, {});
    await f.cancellations.quote(other, id, {
      penaltyAmount: 5000,
      currency: 'GBP',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      supplierReference: 'fixture-quote',
    });
    const c = (await f.flights.getBooking(owner, id)).cancellation!;
    await expect(
      f.cancellations.request(owner, id, { quoteId: c.quoteId!, acceptedPenaltyAmount: 0 }),
    ).rejects.toMatchObject({ code: 'FLIGHT_CANCELLATION_CONFLICT' });
    await f.cancellations.request(owner, id, { quoteId: c.quoteId!, acceptedPenaltyAmount: 5000 });
    await f.cancellations.claim(other, id);
    await expect(f.cancellations.claim(owner, id)).rejects.toMatchObject({
      code: 'FLIGHT_CANCELLATION_CONFLICT',
    });
    const input = {
      quoteId: c.quoteId!,
      pnr: 'ABCDEF',
      currency: 'GBP' as const,
      penaltyAmount: 5000,
      supplierReference: 'fixture-final-confirmation',
    };
    await expect(
      f.cancellations.confirm(other, id, { ...input, penaltyAmount: 4000 }),
    ).rejects.toMatchObject({ code: 'FLIGHT_CANCELLATION_CONFLICT' });
    await Promise.all([
      f.cancellations.confirm(other, id, input),
      f.cancellations.confirm(other, id, input),
    ]);
    const refunds = await db.refund.findMany({ where: { flightBookingId: id } });
    expect(refunds).toHaveLength(1);
    expect(refunds[0]?.amount).toBe(19000);
    expect((await f.flights.getBooking(owner, id)).status).toBe('CANCELLED');
    await expect(f.flights.document(owner, id, 'ticket')).rejects.toMatchObject({
      code: 'FLIGHT_DOCUMENT_PENDING',
    });
  });
  it('pauses held ticketing, fences a lost ReleasePNR result and requires verified settlement to refund', async () => {
    const f = setup();
    const id = await f.paid();
    const held = { status: 'held' as const, pnr: 'ABCDEF', bookingId: '123' };
    f.lookup.mockResolvedValue(held);
    await f.fulfillment.fulfill(id);
    expect((await f.flights.getBooking(owner, id)).status).toBe('HELD');
    await f.cancellations.request(owner, id, {});
    await f.fulfillment.fulfill(id);
    expect(f.dispatch).toHaveBeenCalledTimes(1);
    await f.cancellations.quote(other, id, {
      penaltyAmount: 0,
      currency: 'GBP',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      supplierReference: 'supplier-hold-quote',
    });
    const c = (await f.flights.getBooking(owner, id)).cancellation!;
    await f.cancellations.request(owner, id, { quoteId: c.quoteId!, acceptedPenaltyAmount: 0 });
    f.releaseHold.mockRejectedValueOnce(new Error('lost response'));
    await expect(f.cancellations.release(id)).rejects.toThrow('lost response');
    await f.cancellations.release(id);
    await expect(f.cancellations.reconcileRelease(id)).rejects.toMatchObject({
      code: 'FLIGHT_RELEASE_UNKNOWN',
    });
    expect(f.releaseHold).toHaveBeenCalledTimes(1);
    await expect(f.cancellations.claim(other, id)).rejects.toMatchObject({
      code: 'FLIGHT_CANCELLATION_CONFLICT',
    });
    f.lookup.mockResolvedValueOnce({ ...held, status: 'released' });
    await f.cancellations.reconcileRelease(id);
    expect(await db.refund.count({ where: { flightBookingId: id } })).toBe(0);
    await f.cancellations.claim(other, id);
    await f.cancellations.confirm(other, id, {
      quoteId: c.quoteId!,
      pnr: 'ABCDEF',
      currency: 'GBP',
      penaltyAmount: 0,
      supplierReference: 'final-zero-penalty',
    });
    expect((await db.refund.findFirstOrThrow({ where: { flightBookingId: id } })).amount).toBe(
      24000,
    );
  });
  it('requires the supplier to echo the selected passenger and service on the repriced quote', async () => {
    const f = setup();
    const { offer } = await f.quoteRequest();
    const optionId = 'a'.repeat(64);
    const selections = [{ passengerIndex: 0, optionId }];
    await expect(
      f.flights.review(owner, offer.offerId, [{ passengerIndex: 2, optionId }]),
    ).rejects.toMatchObject({ code: 'INVALID_FLIGHT_SERVICE' });
    await expect(f.flights.review(owner, offer.offerId, selections)).rejects.toMatchObject({
      code: 'FLIGHT_SERVICE_UNAVAILABLE',
    });
    f.reviewed.services = [
      {
        category: 'meal',
        description: 'Meal',
        id: optionId,
        selectedPassengers: [0],
        amount: 500,
        currency: 'GBP',
      },
    ];
    f.reviewed.price.feeAmount += 500;
    const q = await f.flights.review(owner, offer.offerId, selections);
    expect(q.price.totalAmount).toBe(24500);
    expect(q.services[0]?.selectedPassengers).toEqual([0]);
  });
  it('fences full-ticket supplier refunds, holds gateway funds on a queue receipt and re-quotes changes before any dispatch', async () => {
    async function accepted() {
      const f = setup(true);
      const id = await f.paid();
      await f.fulfillment.fulfill(id);
      await f.cancellations.request(owner, id, {});
      const vendor = await f.cancellations.supplierRefundQuote(other, id);
      expect(vendor).toEqual({ id: expect.any(String), currency: 'GBP', creditAmount: 19000 });
      await f.cancellations.quote(other, id, {
        penaltyAmount: 5000,
        currency: 'GBP',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        supplierReference: 'vendor-verified-fee',
        supplierRefundQuoteId: vendor.id,
      });
      const c = (await f.flights.getBooking(owner, id)).cancellation!;
      await f.cancellations.request(owner, id, {
        quoteId: c.quoteId!,
        acceptedPenaltyAmount: 5000,
      });
      return { ...f, id, c };
    }
    const first = await accepted();
    await expect(first.cancellations.claim(other, first.id)).rejects.toMatchObject({
      code: 'FLIGHT_CANCELLATION_CONFLICT',
    });
    await Promise.all([
      first.cancellations.submitRefund(first.id),
      first.cancellations.submitRefund(first.id),
    ]);
    expect(first.submitTicketRefund).toHaveBeenCalledTimes(1);
    expect(await db.refund.count({ where: { flightBookingId: first.id } })).toBe(0);
    await first.cancellations.claim(other, first.id);
    const input = {
      quoteId: first.c.quoteId!,
      pnr: 'ABCDEF',
      penaltyAmount: 5000,
      currency: 'GBP' as const,
      supplierReference: 'positively-confirmed-final-settlement',
    };
    await expect(first.cancellations.confirm(other, first.id, input)).rejects.toMatchObject({
      code: 'FLIGHT_CANCELLATION_CONFLICT',
    });
    await first.cancellations.confirm(other, first.id, { ...input, supplierCreditAmount: 19000 });
    expect(await db.refund.count({ where: { flightBookingId: first.id } })).toBe(1);
    const discrepancy = await accepted();
    discrepancy.submitTicketRefund.mockResolvedValueOnce({
      status: 'mismatch',
      currency: 'GBP',
      creditAmount: 17000,
      creditNote: 'fixture-note',
    });
    await discrepancy.cancellations.submitRefund(discrepancy.id);
    await discrepancy.cancellations.claim(other, discrepancy.id);
    await expect(
      discrepancy.cancellations.confirm(other, discrepancy.id, {
        ...input,
        quoteId: discrepancy.c.quoteId!,
        supplierCreditAmount: 19000,
      }),
    ).rejects.toMatchObject({ code: 'FLIGHT_CANCELLATION_CONFLICT' });
    expect(await db.refund.count({ where: { flightBookingId: discrepancy.id } })).toBe(0);
    const changed = await accepted();
    changed.refundQuote.creditAmount = 17000;
    await changed.cancellations.submitRefund(changed.id);
    expect(changed.submitTicketRefund).not.toHaveBeenCalled();
    expect((await changed.flights.getBooking(owner, changed.id)).cancellation).toEqual({
      status: 'requested',
      quoteId: undefined,
      expiresAt: undefined,
      penaltyAmount: undefined,
      refundAmount: undefined,
    });
  });
  it('binds ancillary passenger indices to the quoted adult, child and infant groups', async () => {
    const f = setup();
    const { request } = await f.quoteRequest();
    const [adult] = request.travellers;
    const child = { ...adult!, type: 'child' as const, dateOfBirth: '2025-01-01' };
    const infant = { ...adult!, type: 'infant' as const, dateOfBirth: '2034-02-01' };
    // Use dates relative to today so each fixture was born before booking.
    const start = new Date();
    start.setUTCDate(start.getUTCDate() + 30);
    const day = start.toISOString().slice(0, 10);
    f.reviewed.segments[0]![0]!.departure = day + 'T10:00:00';
    f.reviewed.segments[0]![0]!.arrival = day + 'T18:00:00';
    const live = await f.flights.search(
      { ...criteria, departureDate: day, adults: 2, children: 1, infants: 1 },
      '192.0.2.1',
    );
    const mixed = await f.flights.review(owner, live.offers[0]!.offerId);
    child.dateOfBirth = String(start.getUTCFullYear() - 6) + day.slice(4);
    infant.dateOfBirth = String(start.getUTCFullYear() - 1) + day.slice(4);
    const party = {
      ...request,
      quoteId: mixed.quoteId,
      travellers: [adult!, infant, adult!, child],
    };
    await expect(f.flights.createBooking(owner, party)).rejects.toMatchObject({
      code: 'FLIGHT_PARTY_MISMATCH',
    });
  });
  it('matches cabins across sectors, requires a verified class at sale and preserves included baggage after payment', async () => {
    const f = setup();
    expect(
      (await f.flights.search({ ...criteria, cabinClass: 'business' }, '192.0.2.1')).offers,
    ).toEqual([]);
    delete f.reviewed.segments[0]![0]!.cabinClass;
    const unknown = await f.quoteRequest();
    expect(unknown.quote.bookingAvailable).toBe(false);
    f.reviewed.segments[0]![0]!.cabinClass = 'economy';
    const verified = await f.flights.review(owner, unknown.offer.offerId);
    expect(verified.bookingAvailable).toBe(true);
    const id = await f.paid();
    f.reviewed.segments[0]![0]!.checkedBaggage = '0 kg';
    await f.fulfillment.fulfill(id);
    expect(f.dispatch).not.toHaveBeenCalled();
    expect((await f.flights.getBooking(owner, id)).paymentStatus).toBe('REFUND_PENDING');
  });
  it('resolves local dispatch prerequisites before the mutation fence and refunds a provably unsent first request', async () => {
    const f = setup();
    const id = await f.paid();
    f.prepareDispatch.mockRejectedValueOnce(
      new Error('Cached fare snapshot expired before dispatch'),
    );
    await f.fulfillment.fulfill(id);
    expect(f.dispatch).not.toHaveBeenCalled();
    const row = await db.flightBooking.findUniqueOrThrow({ where: { id } });
    expect(row.bookAttemptedAt).toBeNull();
    expect(row.paymentStatus).toBe('REFUND_PENDING');
    expect(
      await db.outboxEvent.count({ where: { aggregateId: id, kind: 'FLIGHT_STATUS_CHECK' } }),
    ).toBe(0);
  });
});
