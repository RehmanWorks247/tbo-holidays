import { randomUUID } from 'node:crypto';

import { emailDealSchema } from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import * as directory from '../src/modules/auth/verified-clerk-email';
import { EmailPreferencesService } from '../src/modules/notifications/email-preferences.service';
import { scheduleReminder } from '../src/modules/notifications/email-schedule';
import { LifecycleEmailService } from '../src/modules/notifications/lifecycle-email.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { ResendEmailProvider } from '../src/modules/notifications/resend-email.provider';

const url = process.env.TEST_DATABASE_URL;
if (
  !url ||
  !new URL(url).pathname.toLowerCase().includes('test') ||
  url === process.env.DATABASE_URL
)
  throw new Error('Use a dedicated test database.');
const cfg = new ConfigService<Environment, true>({
  DATABASE_URL: url,
  WEB_ORIGIN: 'https://example.test',
  EMAIL_FROM: 'updates@example.test',
  EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 're_fixture',
  JOBS_ENABLED: true,
});
const db = new DatabaseService(cfg);
const provider = new ResendEmailProvider(cfg);
const notifications = new NotificationsService(db, cfg, provider);
const mail = new LifecycleEmailService(db, cfg, notifications, provider);
const prefs = new EmailPreferencesService(db, cfg, provider);
const ids: string[] = [];
const campaigns: string[] = [];
const hour = 3600000;
const owner = { id: randomUUID(), clerkId: randomUUID(), role: 'USER' as const };
const admin = { id: randomUUID(), clerkId: randomUUID(), role: 'ADMIN' as const };
const optIn = { deals: true, checkout: true, reminders: true };
const address = owner.id + '@example.test';
const send = vi.spyOn(provider, 'send').mockImplementation(async () => randomUUID());
const verified = vi.spyOn(directory, 'verifiedClerkEmail').mockResolvedValue(address);

async function deal() {
  const input = emailDealSchema.parse({
    id: randomUUID(),
    subject: 'Sun & sea',
    message: 'Explore <beach> escapes',
    collection: 'beach-stays',
    expiresAt: new Date(Date.now() + hour).toISOString(),
  });
  campaigns.push(input.id);
  const results = await Promise.all([
    prefs.queueDeal(admin.id, input),
    prefs.queueDeal(admin.id, input),
  ]);
  expect(results[0]).toEqual(results[1]);
  expect(results[0]?.queued).toBeGreaterThan(0);
  return db.outboxEvent.findUniqueOrThrow({
    where: { dedupeKey: 'deal:' + input.id + ':' + owner.id },
  });
}

async function room(hours: number) {
  const createdAt = new Date(Date.now() - hours * hour);
  const q = await db.priceQuote.create({
    data: {
      userId: owner.id,
      supplier: 'TBO',
      supplierRateId: randomUUID(),
      hotelId: '12345',
      hotelName: 'Example',
      roomId: 'room',
      roomName: 'Double',
      checkIn: new Date('2035-01-01'),
      checkOut: new Date('2035-01-03'),
      occupancy: {},
      currency: 'GBP',
      baseAmount: 1000,
      feeAmount: 0,
      taxAmount: 0,
      discountAmount: 0,
      markupAmount: 0,
      totalAmount: 1000,
      pricingSnapshot: {},
      policySnapshot: {},
      expiresAt: new Date(createdAt.getTime() + 300000),
      createdAt,
    },
  });
  ids.push(q.id);
  return q;
}

describe('account email lifecycle', () => {
  beforeAll(async () => {
    await db.user.createMany({ data: [owner, admin] });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await db.notificationDelivery.deleteMany({ where: { userId: owner.id } });
    await db.outboxEvent.deleteMany({
      where: {
        OR: [
          { aggregateId: { in: ids } },
          ...campaigns.map((key) => ({ dedupeKey: { startsWith: 'deal:' + key + ':' } })),
        ],
      },
    });
    await db.emailDeal.deleteMany({ where: { id: { in: campaigns } } });
    await db.payment.deleteMany({ where: { booking: { userId: owner.id } } });
    await db.booking.deleteMany({ where: { userId: owner.id } });
    await db.priceQuote.deleteMany({ where: { userId: owner.id } });
    await db.auditLog.deleteMany({ where: { userId: { in: [owner.id, admin.id] } } });
    await db.user.deleteMany({ where: { id: { in: [owner.id, admin.id] } } });
    await db.$disconnect();
  });

  it('requires opt-in, checks address changes, escapes copy, deduplicates and honours one-click opt-out', async () => {
    expect(await prefs.get(owner)).toEqual({ deals: false, checkout: false, reminders: true });
    await prefs.update(owner, optIn);
    const first = await deal();
    verified.mockResolvedValueOnce('changed@example.test');
    expect(await prefs.get(owner)).toEqual({ reminders: true, deals: false, checkout: false });
    verified.mockResolvedValueOnce('changed@example.test');
    await mail.send(first);
    expect(send).not.toHaveBeenCalled();
    await mail.send(first);
    await mail.send(first);
    expect(send).toHaveBeenCalledTimes(1);
    const saved = await db.emailPreferences.findUniqueOrThrow({ where: { userId: owner.id } });
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      to: [address],
      html: expect.stringContaining('&lt;beach&gt;'),
      headers: {
        'List-Unsubscribe':
          '<https://example.test/unsubscribe?token=' + saved.unsubscribeToken + '>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
    const pending = await deal();
    await prefs.unsubscribe(saved.unsubscribeToken);
    await prefs.unsubscribe(saved.unsubscribeToken);
    await mail.send(pending);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await prefs.get(owner)).toEqual({ deals: false, checkout: false, reminders: true });
  });

  it('checks the latest signed-in quote and excludes active payments and cancelled trips', async () => {
    send.mockClear();
    await prefs.update(owner, optIn);
    await db.emailPreferences.update({
      where: { userId: owner.id },
      data: { checkoutSince: new Date(Date.now() - 5 * hour) },
    });
    const old = await room(4);
    const quote = await room(3);
    await Promise.all([mail.scan(), mail.scan()]);
    expect(await db.outboxEvent.count({ where: { aggregateId: old.id } })).toBe(0);
    const event = await db.outboxEvent.findUniqueOrThrow({
      where: { dedupeKey: 'checkout:' + quote.id },
    });
    const booking = await db.booking.create({
      data: {
        userId: owner.id,
        quoteId: quote.id,
        idempotencyKey: randomUUID(),
        requestHash: 'x',
        supplier: 'TBO',
        hotelCode: '12345',
        hotelName: quote.hotelName,
        checkIn: quote.checkIn,
        checkOut: quote.checkOut,
        currency: 'GBP',
        totalAmount: 1000,
        baseAmount: 1000,
        feeAmount: 0,
        taxAmount: 0,
        discountAmount: 0,
        markupAmount: 0,
        pricingSnapshot: {},
        policySnapshot: {},
        occupancySnapshot: {},
        updatedAt: new Date(Date.now() - 2 * hour),
      },
    });
    ids.push(booking.id);
    const payment = await db.payment.create({
      data: {
        bookingId: booking.id,
        provider: 'synthetic',
        idempotencyKey: randomUUID(),
        requestHash: 'x',
        amount: 1000,
        currency: 'GBP',
      },
    });
    await mail.send(event);
    expect(send).not.toHaveBeenCalled();
    const failed = await db.outboxEvent.create({
      data: {
        kind: 'PAYMENT_FAILED_EMAIL',
        aggregateId: payment.id,
        dedupeKey: 'payment-failed-email:' + payment.id,
      },
    });
    ids.push(payment.id);
    await db.payment.update({ where: { id: payment.id }, data: { status: 'PAYMENT_SUCCEEDED' } });
    await mail.send(failed);
    expect(send).not.toHaveBeenCalled();
    await db.payment.delete({ where: { id: payment.id } });
    await mail.send(event);
    expect(send.mock.calls[0]?.[0].text).toContain('/hotels/12345');
    await db.$transaction((tx) =>
      scheduleReminder(tx, 'HOTEL_REMINDER_EMAIL', booking.id, booking.checkIn),
    );
    const reminder = await db.outboxEvent.findFirstOrThrow({
      where: { aggregateId: booking.id, kind: 'HOTEL_REMINDER_EMAIL' },
    });
    expect(reminder.availableAt.getTime()).toBe(booking.checkIn.getTime() - 48 * hour);
    await db.booking.update({
      where: { id: booking.id },
      data: { bookingStatus: 'BOOKING_CANCELLED', paymentStatus: 'PAYMENT_SUCCEEDED' },
    });
    await mail.send(reminder);
    expect(send).toHaveBeenCalledTimes(1);
    await db.booking.update({
      where: { id: booking.id },
      data: { bookingStatus: 'BOOKING_CONFIRMED' },
    });
    await prefs.update(owner, { ...optIn, reminders: false });
    await mail.send(reminder);
    expect(send).toHaveBeenCalledTimes(1);
    await prefs.update(owner, optIn);
    await mail.send(reminder);
    expect(send.mock.calls[1]?.[0].text).toContain('/booking/' + booking.id);
  });

  it('suppresses future sends after an authenticated complaint', async () => {
    send.mockClear();
    await prefs.update(owner, optIn);
    const first = await deal();
    await mail.send(first);
    const sent = await db.notificationDelivery.findUniqueOrThrow({
      where: { dedupeKey: first.dedupeKey },
    });
    vi.spyOn(provider, 'verifyWebhook').mockReturnValue({
      id: randomUUID(),
      created_at: new Date().toISOString(),
      type: 'email.complained',
      data: { email_id: sent.providerMessageId! },
    });
    await notifications.webhook(Buffer.from('fixture'), {});
    const second = await deal();
    await mail.send(second);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await db.notificationDelivery.findUniqueOrThrow({ where: { dedupeKey: second.dedupeKey } }),
    ).toMatchObject({ status: 'suppressed', providerMessageId: null });
  });
});
