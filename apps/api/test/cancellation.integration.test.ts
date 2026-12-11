import { randomUUID } from 'node:crypto';

import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { DomainError } from '../src/common/errors/domain-error';
import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import { BookingCancellationService } from '../src/modules/bookings/booking-cancellation.service';
import type { HotelSupplier } from '../src/modules/hotels/hotel-supplier';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.toLowerCase().includes('test'))
  throw new Error('Cancellation integration tests require a dedicated TEST_DATABASE_URL.');
const database = new DatabaseService(new ConfigService<Environment, true>({ DATABASE_URL: url }));
const userId = randomUUID();
const adminId = randomUUID();
const otherId = randomUUID();
const money = {
  currency: 'USD',
  baseAmount: 10000,
  taxAmount: 1000,
  feeAmount: 0,
  markupAmount: 1000,
  discountAmount: 0,
  totalAmount: 12000,
};

function supplier(): HotelSupplier {
  return {
    name: 'test-cancellation',
    searchHotels: vi.fn(),
    getHotelDetails: vi.fn(),
    getAvailability: vi.fn(),
    recheckPrice: vi.fn(),
    createBooking: vi.fn(),
    getBooking: vi.fn().mockResolvedValue({ status: 'cancelled' }),
    cancelBooking: vi.fn().mockResolvedValue({ status: 'cancelled' }),
  };
}

async function fixture() {
  const occupancy = { nationality: 'GB', rooms: [{ adults: 1, childrenAges: [] }] };
  const quote = await database.priceQuote.create({
    data: {
      userId,
      supplier: 'test-cancellation',
      supplierRateId: 'synthetic-rate',
      hotelId: 'test-hotel',
      hotelName: 'Cancellation fixture',
      roomId: 'test-room',
      roomName: 'Standard',
      checkIn: new Date('2030-01-01'),
      checkOut: new Date('2030-01-03'),
      occupancy,
      ...money,
      pricingSnapshot: money,
      policySnapshot: { refundable: true, cancellationPolicies: [] },
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: new Date(),
    },
  });
  const booking = await database.booking.create({
    data: {
      userId,
      quoteId: quote.id,
      idempotencyKey: randomUUID(),
      requestHash: 'test-hash',
      supplier: 'test-cancellation',
      supplierBookingId: `synthetic-${randomUUID()}`,
      supplierReferenceId: randomUUID(),
      hotelCode: 'test-hotel',
      hotelName: 'Cancellation fixture',
      checkIn: quote.checkIn,
      checkOut: quote.checkOut,
      ...money,
      pricingSnapshot: money,
      policySnapshot: { refundable: true, cancellationPolicies: [] },
      occupancySnapshot: occupancy,
      customerSnapshot: { email: 'guest@example.test', phone: '+44123456789' },
      bookingStatus: 'BOOKING_CONFIRMED',
      paymentStatus: 'PAYMENT_SUCCEEDED',
      confirmedAt: new Date(),
    },
  });
  const payment = await database.payment.create({
    data: {
      bookingId: booking.id,
      provider: 'test-only',
      providerPaymentId: `synthetic-${randomUUID()}`,
      idempotencyKey: randomUUID(),
      requestHash: 'test-hash',
      currency: money.currency,
      amount: money.totalAmount,
      status: 'PAYMENT_SUCCEEDED',
    },
  });
  const adapter = supplier();
  const service = new BookingCancellationService(database, adapter);
  return { booking, payment, adapter, service };
}

async function accepted(penaltyAmount = 3000) {
  const value = await fixture();
  await value.service.request(userId, value.booking.id, {});
  await value.service.quote(adminId, value.booking.id, {
    penaltyAmount,
    currency: 'USD',
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    supplierReference: 'verified-sandbox-charge',
  });
  await value.service.request(userId, value.booking.id, { acceptedPenaltyAmount: penaltyAmount });
  return value;
}

describe('durable cancellation workflow with PostgreSQL', () => {
  beforeAll(async () => {
    await database.$connect();
    await database.user.createMany({
      data: [
        { id: userId, clerkId: `cancel-${userId}` },
        { id: adminId, clerkId: `cancel-${adminId}`, role: 'ADMIN' },
        { id: otherId, clerkId: `cancel-${otherId}` },
      ],
    });
  });
  afterAll(async () => {
    const bookings = await database.booking.findMany({ where: { userId }, select: { id: true } });
    const ids = bookings.map(({ id }) => id);
    const refunds = await database.refund.findMany({
      where: { bookingId: { in: ids } },
      select: { id: true },
    });
    await database.outboxEvent.deleteMany({
      where: { aggregateId: { in: [...ids, ...refunds.map(({ id }) => id)] } },
    });
    await database.bookingCancellation.deleteMany({ where: { bookingId: { in: ids } } });
    await database.refund.deleteMany({ where: { bookingId: { in: ids } } });
    await database.payment.deleteMany({ where: { bookingId: { in: ids } } });
    await database.auditLog.deleteMany({ where: { bookingId: { in: ids } } });
    await database.booking.deleteMany({ where: { id: { in: ids } } });
    await database.priceQuote.deleteMany({ where: { userId } });
    await database.user.deleteMany({ where: { id: { in: [userId, adminId, otherId] } } });
    await database.$disconnect();
  });

  it('enforces ownership and requests review without cancelling or refunding', async () => {
    const value = await fixture();
    await expect(value.service.request(otherId, value.booking.id, {})).rejects.toMatchObject({
      code: 'BOOKING_NOT_FOUND',
    });
    expect(
      await database.bookingCancellation.count({ where: { bookingId: value.booking.id } }),
    ).toBe(0);
    await Promise.all([
      value.service.request(userId, value.booking.id, {}),
      value.service.request(userId, value.booking.id, {}),
    ]);
    expect(
      await database.bookingCancellation.count({ where: { bookingId: value.booking.id } }),
    ).toBe(1);
    expect(
      await database.bookingCancellation.findUniqueOrThrow({
        where: { bookingId: value.booking.id },
      }),
    ).toMatchObject({ status: 'requested', attemptedAt: null });
    await expect(value.service.process(value.booking.id)).rejects.toMatchObject({
      code: 'CANCELLATION_REVIEW_REQUIRED',
    });
    expect(value.adapter.cancelBooking).not.toHaveBeenCalled();
    expect(await database.refund.count({ where: { bookingId: value.booking.id } })).toBe(0);
  });

  it.each([null, new Date(Date.now() - 300_000)])(
    'blocks cancellation and lookup on a different TBO account before any supplier call',
    async (attemptedAt) => {
      // Prepare the dedicated fixture as an already accepted, staging-origin TBO cancellation.
      const value = await accepted();
      await database.priceQuote.update({
        where: { id: value.booking.quoteId },
        data: { supplier: 'TBO', supplierMetadata: { supplierEnvironment: 'staging' } },
      });
      await database.booking.update({ where: { id: value.booking.id }, data: { supplier: 'TBO' } });
      await database.bookingCancellation.update({
        where: { bookingId: value.booking.id },
        data: { attemptedAt },
      });
      const adapter = { ...value.adapter, name: 'TBO' };
      const service = new BookingCancellationService(
        database,
        adapter,
        new ConfigService<Environment, true>({ TBO_SUPPLIER_ENVIRONMENT: 'production' }),
      );
      await expect(service.process(value.booking.id)).rejects.toMatchObject({
        code: 'SUPPLIER_ENVIRONMENT_MISMATCH',
      });
      expect(adapter.cancelBooking).not.toHaveBeenCalled();
      expect(adapter.getBooking).not.toHaveBeenCalled();
      expect(await database.refund.count({ where: { bookingId: value.booking.id } })).toBe(0);
    },
  );

  it('rejects unverified, mismatched, and expired penalty acceptance', async () => {
    const value = await fixture();
    await expect(
      value.service.request(userId, value.booking.id, { acceptedPenaltyAmount: 0 }),
    ).rejects.toMatchObject({ code: 'CANCELLATION_QUOTE_EXPIRED' });
    await value.service.request(userId, value.booking.id, {});
    await value.service.quote(adminId, value.booking.id, {
      penaltyAmount: 3000,
      currency: 'USD',
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      supplierReference: 'verified',
    });
    await expect(
      value.service.request(userId, value.booking.id, { acceptedPenaltyAmount: 1 }),
    ).rejects.toMatchObject({ code: 'CANCELLATION_QUOTE_EXPIRED' });
    await database.bookingCancellation.update({
      where: { bookingId: value.booking.id },
      data: { penaltyExpiresAt: new Date(Date.now() - 1) },
    });
    await expect(
      value.service.request(userId, value.booking.id, { acceptedPenaltyAmount: 3000 }),
    ).rejects.toMatchObject({ code: 'CANCELLATION_QUOTE_EXPIRED' });
    expect(
      await database.outboxEvent.count({ where: { dedupeKey: `cancel:${value.booking.id}` } }),
    ).toBe(0);
    expect(value.adapter.cancelBooking).not.toHaveBeenCalled();
  });

  it.each([
    { currency: 'EUR', penaltyAmount: 100, offset: 60_000 },
    { currency: 'USD', penaltyAmount: 12001, offset: 60_000 },
    { currency: 'USD', penaltyAmount: 100, offset: -1000 },
    { currency: 'USD', penaltyAmount: 100, offset: 16 * 60_000 },
  ])('rejects a quote outside the accepted money/time boundaries: %j', async (input) => {
    const value = await fixture();
    await value.service.request(userId, value.booking.id, {});
    await expect(
      value.service.quote(adminId, value.booking.id, {
        currency: input.currency,
        penaltyAmount: input.penaltyAmount,
        expiresAt: new Date(Date.now() + input.offset).toISOString(),
        supplierReference: 'verified',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CANCELLATION_QUOTE' });
    expect(
      (
        await database.bookingCancellation.findUniqueOrThrow({
          where: { bookingId: value.booking.id },
        })
      ).status,
    ).toBe('requested');
  });

  it('deduplicates concurrent acceptance and dispatch, persisting one partial refund and notifications', async () => {
    const value = await accepted();
    await Promise.all([
      value.service.request(userId, value.booking.id, { acceptedPenaltyAmount: 3000 }),
      value.service.request(userId, value.booking.id, { acceptedPenaltyAmount: 3000 }),
    ]);
    expect(
      await database.outboxEvent.count({ where: { dedupeKey: `cancel:${value.booking.id}` } }),
    ).toBe(1);
    await Promise.allSettled([
      value.service.process(value.booking.id),
      value.service.process(value.booking.id),
    ]);
    await value.service.process(value.booking.id);
    expect(value.adapter.cancelBooking).toHaveBeenCalledTimes(1);
    const booking = await database.booking.findUniqueOrThrow({ where: { id: value.booking.id } });
    expect(booking).toMatchObject({
      bookingStatus: 'BOOKING_CANCELLED',
      paymentStatus: 'REFUND_PENDING',
      totalAmount: 12000,
    });
    const refunds = await database.refund.findMany({ where: { bookingId: value.booking.id } });
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amount: 9000,
      currency: 'USD',
      status: 'PENDING',
      idempotencyKey: `cancelled:${value.booking.id}`,
    });
    expect(
      await database.outboxEvent.count({ where: { dedupeKey: `refund:${refunds[0]!.id}` } }),
    ).toBe(1);
    expect(
      await database.outboxEvent.count({
        where: { dedupeKey: `cancelled-email:${value.booking.id}` },
      }),
    ).toBe(1);
    expect(
      await database.bookingCancellation.findUniqueOrThrow({
        where: { bookingId: value.booking.id },
      }),
    ).toMatchObject({ status: 'cancelled', acceptedPenaltyAmount: 3000, refundAmount: 9000 });
    await expect(
      value.service.quote(adminId, value.booking.id, {
        penaltyAmount: 0,
        currency: 'USD',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        supplierReference: 'changed',
      }),
    ).rejects.toMatchObject({ code: 'CANCELLATION_NOT_REQUESTED' });
  });

  it('preserves an undispatched cancellation while the supplier is disabled and resumes after configuration', async () => {
    const value = await accepted();
    const readiness = vi.fn<() => void>().mockImplementationOnce(() => {
      throw new DomainError('SUPPLIER_INTEGRATION_REQUIRED', 'Cancellation unavailable.', 503);
    });
    value.adapter.assertCancellationAvailable = readiness;
    await expect(value.service.process(value.booking.id)).rejects.toMatchObject({
      code: 'SUPPLIER_INTEGRATION_REQUIRED',
    });
    expect(
      await database.bookingCancellation.findUniqueOrThrow({
        where: { bookingId: value.booking.id },
      }),
    ).toMatchObject({ status: 'processing', attemptedAt: null });
    expect(value.adapter.cancelBooking).not.toHaveBeenCalled();
    await value.service.process(value.booking.id);
    expect(value.adapter.cancelBooking).toHaveBeenCalledTimes(1);
    expect(
      await database.bookingCancellation.findUniqueOrThrow({
        where: { bookingId: value.booking.id },
      }),
    ).toMatchObject({ status: 'cancelled' });
  });

  it('cancels a fully penalized booking without inventing a zero-value refund', async () => {
    const value = await accepted(12000);
    await value.service.process(value.booking.id);
    expect(await database.refund.count({ where: { bookingId: value.booking.id } })).toBe(0);
    expect(
      await database.booking.findUniqueOrThrow({ where: { id: value.booking.id } }),
    ).toMatchObject({ bookingStatus: 'BOOKING_CANCELLED', paymentStatus: 'PAYMENT_SUCCEEDED' });
  });

  it('returns an expired undispatched acceptance to review without supplier effects', async () => {
    const value = await accepted();
    await database.bookingCancellation.update({
      where: { bookingId: value.booking.id },
      data: { penaltyExpiresAt: new Date(Date.now() - 1) },
    });
    await expect(value.service.process(value.booking.id)).rejects.toMatchObject({
      code: 'CANCELLATION_QUOTE_EXPIRED',
    });
    expect(value.adapter.cancelBooking).not.toHaveBeenCalled();
    expect(
      await database.bookingCancellation.findUniqueOrThrow({
        where: { bookingId: value.booking.id },
      }),
    ).toMatchObject({ status: 'requested', acceptedPenaltyAmount: null, attemptedAt: null });
  });

  it('does not reset a competing dispatch when its snapshot says the quote expired', async () => {
    const value = await accepted();
    const stale = await database.booking.findUniqueOrThrow({
      where: { id: value.booking.id },
      include: { cancellation: true, payments: true },
    });
    stale.cancellation!.penaltyExpiresAt = new Date(Date.now() - 1);
    const attemptedAt = new Date();
    await database.bookingCancellation.update({
      where: { bookingId: value.booking.id },
      data: { attemptedAt },
    });
    const read = vi.spyOn(database.booking, 'findUniqueOrThrow').mockResolvedValueOnce(stale);
    try {
      await expect(value.service.process(value.booking.id)).rejects.toMatchObject({
        code: 'CANCELLATION_QUOTE_EXPIRED',
      });
    } finally {
      read.mockRestore();
    }
    expect(
      await database.bookingCancellation.findUniqueOrThrow({
        where: { bookingId: value.booking.id },
      }),
    ).toMatchObject({ status: 'processing', attemptedAt, acceptedPenaltyAmount: 3000 });
    expect(value.adapter.cancelBooking).not.toHaveBeenCalled();
  });

  it('reconciles unknown cancellation without replay or refund before definite cancellation', async () => {
    const value = await accepted();
    vi.mocked(value.adapter.cancelBooking).mockRejectedValueOnce(
      new Error('Timeout after dispatch'),
    );
    await expect(value.service.process(value.booking.id)).rejects.toThrow('Timeout after dispatch');
    await expect(value.service.process(value.booking.id)).rejects.toMatchObject({
      code: 'CANCELLATION_PENDING',
    });
    expect(await database.refund.count({ where: { bookingId: value.booking.id } })).toBe(0);
    await database.bookingCancellation.update({
      where: { bookingId: value.booking.id },
      data: { attemptedAt: new Date(Date.now() - 121_000) },
    });
    vi.mocked(value.adapter.getBooking).mockResolvedValueOnce({ status: 'pending' });
    await expect(value.service.process(value.booking.id)).rejects.toMatchObject({
      code: 'CANCELLATION_PENDING',
    });
    expect(await database.refund.count({ where: { bookingId: value.booking.id } })).toBe(0);
    await value.service.process(value.booking.id);
    expect(value.adapter.cancelBooking).toHaveBeenCalledTimes(1);
    expect(value.adapter.getBooking).toHaveBeenCalledWith({
      clientReference: value.booking.id,
      bookingReference: value.booking.supplierReferenceId,
      supplierBookingId: value.booking.supplierBookingId,
    });
    expect(await database.refund.count({ where: { bookingId: value.booking.id } })).toBe(1);
  });

  it('rolls back local cancellation and refund publication when payment evidence is missing', async () => {
    const value = await accepted();
    await database.payment.delete({ where: { id: value.payment.id } });
    await expect(value.service.process(value.booking.id)).rejects.toMatchObject({
      code: 'PAYMENT_REVIEW_REQUIRED',
    });
    expect(
      await database.booking.findUniqueOrThrow({ where: { id: value.booking.id } }),
    ).toMatchObject({ bookingStatus: 'BOOKING_CONFIRMED', paymentStatus: 'PAYMENT_SUCCEEDED' });
    expect(
      await database.bookingCancellation.findUniqueOrThrow({
        where: { bookingId: value.booking.id },
      }),
    ).toMatchObject({ status: 'processing', completedAt: null });
    expect(await database.refund.count({ where: { bookingId: value.booking.id } })).toBe(0);
    expect(
      await database.outboxEvent.count({
        where: { dedupeKey: `cancelled-email:${value.booking.id}` },
      }),
    ).toBe(0);
    expect(value.adapter.cancelBooking).toHaveBeenCalledTimes(1);
  });
});
