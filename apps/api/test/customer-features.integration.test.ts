import { randomUUID } from 'node:crypto';

import { updateProfileRequestSchema } from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import { BookingsService } from '../src/modules/bookings/bookings.service';
import { CustomersService } from '../src/modules/customers/customers.service';
import { CurrencyService } from '../src/modules/pricing/currency.service';
import { MarkupService } from '../src/modules/pricing/markup.service';
import { PricingService } from '../src/modules/pricing/pricing.service';
import type { TboCatalogService } from '../src/modules/tbo/tbo-catalog.service';
import { FavoritesService } from '../src/modules/users/favorites.service';
import { UsersService } from '../src/modules/users/users.service';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.toLowerCase().includes('test'))
  throw new Error('Customer integration tests require a dedicated TEST_DATABASE_URL.');
const database = new DatabaseService(new ConfigService<Environment, true>({ DATABASE_URL: url }));
const users = new UsersService(database);
const userIds: string[] = [];
const bookings = new BookingsService(database, new CustomersService());
const config = new ConfigService<Environment, true>({
  MARKUP_BASIS_POINTS: 1000,
  QUOTE_TTL_SECONDS: 600,
});
const pricing = new PricingService(
  database,
  config,
  new CurrencyService(),
  new MarkupService(config),
);
const hotel = (id: string) => ({
  id,
  name: `Hotel ${id}`,
  images: [],
  facilities: [],
  source: 'live' as const,
});
const favorites = new FavoritesService(database, {
  getHotelDetails: async (id: string) => hotel(id),
} as unknown as TboCatalogService);

async function user() {
  const result = await users.resolveClerkUser(`customer-test-${randomUUID()}`);
  userIds.push(result.id);
  return result;
}

function day(offset: number) {
  const value = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

async function booking(userId: string, checkIn: string, checkOut: string) {
  const quote = await pricing.createQuote({
    userId,
    supplier: 'test-only',
    rateId: randomUUID(),
    hotel: hotel('100'),
    rate: {
      hotelId: '100',
      supplierRateId: 'private-supplier-token',
      roomName: 'Room',
      refundable: true,
      cancellationPolicies: [],
      price: { currency: 'USD', baseAmount: 10000, taxAmount: 1000, feeAmount: 0 },
    },
    criteria: {
      destination: '100',
      checkIn,
      checkOut,
      nationality: 'PK',
      rooms: [{ adults: 1, childrenAges: [] }],
      currency: 'USD',
    },
  });
  return bookings.createIntent(userId, { quoteId: quote.id, idempotencyKey: randomUUID() });
}

describe('customer accounts, favorites and booking history persistence', () => {
  beforeAll(() => database.$connect());
  afterAll(async () => {
    await database.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await database.booking.deleteMany({ where: { userId: { in: userIds } } });
    await database.priceQuote.deleteMany({ where: { userId: { in: userIds } } });
    await database.user.deleteMany({ where: { id: { in: userIds } } });
    await database.$disconnect();
  });

  it('resolves concurrent first requests from a new Clerk identity to one account', async () => {
    const clerkId = 'customer-test-' + randomUUID();
    try {
      const accounts = await Promise.all(
        Array.from({ length: 12 }, () => users.resolveClerkUser(clerkId)),
      );
      expect(new Set(accounts.map((account) => account.id)).size).toBe(1);
      expect(accounts.every((account) => account.role === 'USER')).toBe(true);
    } finally {
      await database.user.deleteMany({ where: { clerkId } });
    }
  });

  it('persists the authenticated profile without accepting role or owner changes', async () => {
    const owner = await user();
    const other = await user();
    const profile = { firstName: 'Amina', lastName: 'Khan' };
    expect(updateProfileRequestSchema.safeParse({ ...profile, nationality: 'PK' }).success).toBe(
      false,
    );
    await users.updateProfile(owner, profile);
    await database.customerProfile.update({
      where: { userId: owner.id },
      data: { nationality: 'PK' },
    });
    expect((await users.getProfile(owner)).profile).toEqual(profile);
    expect(await users.getProfile(owner)).toMatchObject({
      role: 'USER',
      profile: { firstName: 'Amina', lastName: 'Khan' },
    });
    expect((await users.getProfile(other)).profile).toBeNull();
    expect(() =>
      updateProfileRequestSchema.parse({
        firstName: 'Amina',
        lastName: 'Khan',
        role: 'ADMIN',
        userId: other.id,
      }),
    ).toThrow();
    expect((await database.user.findUniqueOrThrow({ where: { id: owner.id } })).role).toBe('USER');
  });

  it('deduplicates concurrent saves and isolates listing/removal by owner', async () => {
    const owner = await user();
    const other = await user();
    const [first, duplicate] = await Promise.all([
      favorites.save(owner.id, '100'),
      favorites.save(owner.id, '100'),
    ]);
    expect(first.id).toBe(duplicate.id);
    expect(await favorites.ids(owner.id)).toEqual({ hotelIds: ['100'] });
    expect(await favorites.ids(other.id)).toEqual({ hotelIds: [] });
    expect(await favorites.remove(other.id, '100')).toEqual({ removed: false });
    expect((await favorites.list(owner.id, { page: 1, pageSize: 20 })).total).toBe(1);
    expect(await favorites.remove(owner.id, '100')).toEqual({ removed: true });
    expect(await favorites.remove(owner.id, '100')).toEqual({ removed: false });
  });

  it('enforces the favorite limit atomically when two different hotels are saved at once', async () => {
    const owner = await user();
    await database.hotelFavorite.createMany({
      data: Array.from({ length: 999 }, (_, index) => ({
        userId: owner.id,
        supplier: 'TBO',
        hotelCode: String(index + 1000),
        hotelName: `Hotel ${index}`,
        hotelSnapshot: hotel(String(index + 1000)),
      })),
    });
    const results = await Promise.allSettled([
      favorites.save(owner.id, '100'),
      favorites.save(owner.id, '101'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { code: 'FAVORITES_LIMIT' },
    });
    expect(await database.hotelFavorite.count({ where: { userId: owner.id } })).toBe(1000);
    expect((await favorites.list(owner.id, { page: 20, pageSize: 50 })).items).toHaveLength(50);
  });

  it('returns paginated upcoming/current/past/cancelled histories and protects detail ownership', async () => {
    const owner = await user();
    const other = await user();
    const upcoming = await booking(owner.id, day(5), day(7));
    const current = await booking(owner.id, day(-1), day(1));
    const past = await booking(owner.id, day(-5), day(-3));
    const cancelled = await booking(owner.id, day(10), day(12));
    const pending = await booking(owner.id, day(20), day(22));
    await database.booking.updateMany({
      where: { id: { in: [upcoming.id, current.id, past.id] } },
      data: {
        bookingStatus: 'BOOKING_CONFIRMED',
        paymentStatus: 'PAYMENT_SUCCEEDED',
        confirmationNumber: 'confirmation-fixture',
      },
    });
    await database.booking.update({
      where: { id: cancelled.id },
      data: { bookingStatus: 'BOOKING_CANCELLED' },
    });
    await booking(other.id, day(5), day(7));
    for (const [view, expected] of [
      ['upcoming', upcoming],
      ['current', current],
      ['past', past],
      ['cancelled', cancelled],
    ] as const) {
      const result = await bookings.list(owner.id, { view, page: 1, pageSize: 20 });
      expect(result.total).toBe(1);
      expect(result.items.map((item) => item.id)).toEqual([expected.id]);
    }
    const page = await bookings.list(owner.id, { view: 'all', page: 2, pageSize: 2 });
    expect(page.total).toBe(5);
    expect(page.items).toHaveLength(2);
    await expect(bookings.get(other.id, pending.id)).rejects.toMatchObject({
      code: 'BOOKING_NOT_FOUND',
    });
    const response = await bookings.get(owner.id, upcoming.id);
    expect(response.confirmationReference).toBe('confirmation-fixture');
    expect(JSON.stringify(response)).not.toContain('private-supplier-token');
    expect(response).not.toHaveProperty('supplierReferenceId');
  });
});
