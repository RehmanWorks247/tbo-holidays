import { randomUUID } from 'node:crypto';

import { type HolidayPlan, holidayPlanSchema } from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import { HolidayEnquiriesService } from '../src/modules/users/holiday-enquiries.service';
import { SavedHolidaysService } from '../src/modules/users/saved-holidays.service';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.toLowerCase().includes('test'))
  throw new Error('Use a dedicated test database.');
const db = new DatabaseService(new ConfigService<Environment, true>({ DATABASE_URL: url }));
const enquiries = new HolidayEnquiriesService(db);
const shortlist = new SavedHolidaysService(db);
const plan: HolidayPlan = {
  airport: 'MAN',
  additionalAirports: ['EDI'],
  departure: new Date(Date.now() + 86400000 * 30).toISOString().slice(0, 10),
  flexibility: 3,
  stops: [
    {
      city: 'Makkah',
      nights: 4,
      destinationId: '4200',
      hotelId: '12345',
      hotelName: 'Sample courtyard hotel',
    },
    { city: 'Madinah', nights: 3 },
  ],
  rooms: [{ adults: 2, childrenAges: [8] }],
  direct: true,
  transfers: true,
  board: 'Breakfast',
};
describe('package enquiries', () => {
  const ids: string[] = [];
  beforeAll(async () => {
    for (const role of ['USER', 'USER', 'ADMIN'] as const) {
      const user = await db.user.create({
        data: { clerkId: 'enquiry-test-' + randomUUID(), role },
      });
      ids.push(user.id);
    }
  });
  afterAll(async () => {
    const rows = await db.holidayEnquiry.findMany({
      where: { userId: { in: ids } },
      select: { id: true },
    });
    await db.outboxEvent.deleteMany({ where: { aggregateId: { in: rows.map((row) => row.id) } } });
    await db.auditLog.deleteMany({ where: { userId: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  it('keeps concurrent enquiries unique, scoped to their owner, and preserves a single audited reply', async () => {
    const [owner, other, advisor] = ids as [string, string, string];
    const [a, b] = await Promise.all([
      enquiries.submit(owner, plan),
      enquiries.submit(owner, plan),
    ]);
    expect(a.id).toBe(b.id);
    expect((await enquiries.forCustomer(other, 1)).items).toEqual([]);
    expect((await enquiries.awaitingReply(1)).items.some((item) => item.id === a.id)).toBe(true);
    const response = 'Please confirm whether you prefer central hotels for both stops.';
    const replies = await Promise.all([
      enquiries.answer(advisor, a.id, response),
      enquiries.answer(advisor, a.id, response),
    ]);
    expect(replies[0]).toEqual(replies[1]);
    const events = await db.outboxEvent.findMany({ where: { aggregateId: a.id } });
    expect(events.map((event) => event.kind).sort()).toEqual([
      'ENQUIRY_ANSWERED_EMAIL',
      'ENQUIRY_RECEIVED_EMAIL',
    ]);
    await expect(enquiries.answer(advisor, a.id, 'A different offer')).rejects.toMatchObject({
      code: 'ENQUIRY_ANSWERED',
    });
    expect((await enquiries.forCustomer(owner, 1)).items).toEqual([
      expect.objectContaining({ reply: response, plan }),
    ]);
    expect((await enquiries.awaitingReply(1)).items.some((item) => item.id === a.id)).toBe(false);
    expect(
      await db.auditLog.count({ where: { userId: advisor, action: 'HOLIDAY_ENQUIRY_ANSWERED' } }),
    ).toBe(1);
    expect(await db.booking.count({ where: { userId: owner } })).toBe(0);
  });
  it('rejects a past departure, duplicate cities and client-supplied price or status', async () => {
    await expect(
      enquiries.submit(ids[0]!, { ...plan, departure: '2020-01-01' }),
    ).rejects.toMatchObject({ code: 'DEPARTURE_PASSED' });
    for (const patch of [
      { stops: [plan.stops[0], plan.stops[0]] },
      { additionalAirports: ['MAN'] },
      { additionalAirports: ['ANY'] },
      { stops: [{ city: 'Dubai', nights: 3, hotelId: '12345' }] },
      { price: 1 },
      { reply: 'Approved' },
    ])
      expect(holidayPlanSchema.safeParse({ ...plan, ...patch }).success).toBe(false);
  });
  it('saves an itinerary privately once across concurrent sessions and scopes each read and removal to its owner', async () => {
    const [owner, other] = ids;
    const enquiriesBefore = await enquiries.forCustomer(owner!, 1);
    const [first, second] = await Promise.all([
      shortlist.save(owner!, plan),
      shortlist.save(owner!, plan),
    ]);
    expect(second).toEqual(first);
    const otherCopy = await shortlist.save(other!, plan);
    expect(otherCopy.id).not.toBe(first.id);
    expect(await shortlist.get(owner!, first.id)).toEqual(first);
    await expect(shortlist.get(other!, first.id)).rejects.toMatchObject({
      code: 'SAVED_HOLIDAY_NOT_FOUND',
    });
    expect((await shortlist.list(owner!, { page: 1, pageSize: 20 })).items).toEqual([first]);
    expect(await shortlist.remove(other!, first.id)).toEqual({ removed: false });
    expect((await shortlist.list(other!, { page: 1, pageSize: 20 })).items).toEqual([otherCopy]);
    expect(await shortlist.remove(owner!, first.id)).toEqual({ removed: true });
    expect(await shortlist.remove(owner!, first.id)).toEqual({ removed: false });
    expect(await enquiries.forCustomer(owner!, 1)).toEqual(enquiriesBefore);
  });
  it('persists a named property preference and its region without inventing a supplier ID', async () => {
    const requested = holidayPlanSchema.parse({
      ...plan,
      stops: [
        {
          city: 'Dubai',
          region: 'Dubai',
          countryCode: 'AE',
          nights: 3,
          hotelName: 'Jumeirah Burj Al Arab',
        },
      ],
    });
    const saved = await enquiries.submit(ids[1]!, requested);
    const reloaded = await enquiries.forCustomer(ids[1]!, 1);
    expect(reloaded.items.find((item) => item.id === saved.id)?.plan).toEqual(requested);
  });
  it('preserves the requested room, board and both flight directions for the customer and the travel team', async () => {
    const requested = holidayPlanSchema.parse({
      ...plan,
      stops: [
        {
          ...plan.stops[0],
          requestedRoom: { names: ['Double room', 'Twin room'], board: 'Breakfast' },
        },
      ],
      requestedFlights: [
        {
          origin: 'MAN',
          destination: 'JED',
          departure: plan.departure + 'T09:00:00',
          arrival: plan.departure + 'T18:00:00',
          services: ['Example Air EX01'],
        },
        {
          origin: 'JED',
          destination: 'MAN',
          departure: plan.departure + 'T11:00:00',
          arrival: plan.departure + 'T17:00:00',
          services: ['Example Air EX02'],
        },
      ],
    });
    const saved = await enquiries.submit(ids[1]!, requested);
    for (const page of [
      await enquiries.forCustomer(ids[1]!, 1),
      await enquiries.awaitingReply(1),
    ]) {
      expect(page.items.find((item) => item.id === saved.id)?.plan).toEqual(requested);
    }
    expect(
      (await enquiries.forCustomer(ids[0]!, 1)).items.some((item) => item.id === saved.id),
    ).toBe(false);
    expect(
      holidayPlanSchema.safeParse({
        ...requested,
        stops: [{ ...requested.stops[0], requestedRoom: { names: ['Double'], price: 1000 } }],
      }).success,
    ).toBe(false);
  });
});
