import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  adminPackageOfferSchema,
  bookingRequestSchema,
  type HolidayPlan,
  packageDocumentMaxBytes,
  packageDocumentSchema,
  packageOfferListSchema,
  packageOfferSchema,
} from '@hotel/contracts';
import { type INestApplication, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { PinoLogger } from 'nestjs-pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter';
import type { Environment } from '../src/config/environment';
import { DatabaseService } from '../src/database/database.service';
import { AuthGuard } from '../src/modules/auth/auth.guard';
import { ClerkTokenService } from '../src/modules/auth/clerk-token.service';
import * as clerkContact from '../src/modules/auth/verified-clerk-email';
import {
  AdminBookingRequestsController,
  BookingRequestsController,
} from '../src/modules/bookings/booking-requests.controller';
import { BookingRequestsService } from '../src/modules/bookings/booking-requests.service';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { ResendEmailProvider } from '../src/modules/notifications/resend-email.provider';
import {
  AdminPackageDocumentsController,
  CustomerPackageDocumentsController,
} from '../src/modules/users/package-documents.controller';
import { PackageDocumentsService } from '../src/modules/users/package-documents.service';
import {
  AdminPackageOffersController,
  CustomerPackageOffersController,
} from '../src/modules/users/package-offers.controller';
import { PackageOffersService } from '../src/modules/users/package-offers.service';
import { UsersService } from '../src/modules/users/users.service';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.toLowerCase().includes('test'))
  throw new Error('Use a dedicated test database.');
const config = new ConfigService<Environment, true>({
  DATABASE_URL: url,
  TBO_SUPPLIER_ENVIRONMENT: 'staging',
  TBO_PACKAGE_AGENCY_ID: 'issuing-agency-test',
  WEB_ORIGIN: 'http://localhost:3999',
  EMAIL_FROM: 'travel@example.test',
  EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 'synthetic-only',
});
const db = new DatabaseService(config);
const plan: HolidayPlan = {
  airport: 'MAN',
  departure: '2035-05-10',
  flexibility: 0,
  stops: [{ city: 'Dubai', nights: 3 }],
  rooms: [{ adults: 2, childrenAges: [] }],
  direct: false,
  transfers: false,
  board: 'Breakfast',
};
const tokens = { owner: randomUUID(), other: randomUUID(), advisor: randomUUID() };
const userIds: string[] = [];
let enquiryId: string;
let app: INestApplication;
const quote = {
  expectedVersion: 0,
  supplierReference: 'PORTAL-QUOTE-TEST',
  netAmount: 10000,
  markupAmount: 1700,
  currency: 'GBP',
  includesFlights: false,
  inclusions: 'One double room, 10–13 May 2035, breakfast for two adults.',
  exclusions: 'Flights and transfers.',
  cancellationTerms: '£20 charge after acceptance.',
  expiresAt: new Date(Date.now() + 86400000).toISOString(),
  verified: true,
};
const staff = '/admin/package-offers';
const own = '/users/me/package-offers';
const token = (role: keyof typeof tokens) => 'Bearer ' + tokens[role];
describe('agent-quoted TBO packages over authenticated routes', () => {
  beforeAll(async () => {
    for (const [name, identity] of Object.entries(tokens)) {
      const user = await db.user.create({
        data: { clerkId: identity, role: name === 'advisor' ? 'ADMIN' : 'USER' },
      });
      userIds.push(user.id);
    }
    const enquiry = await db.holidayEnquiry.create({
      data: {
        userId: userIds[0]!,
        planKey: randomUUID(),
        plan,
        reply: 'A travel advisor reviewed the itinerary.',
        answeredAt: new Date(),
      },
    });
    enquiryId = enquiry.id;
    const module = await Test.createTestingModule({
      controllers: [
        AdminPackageOffersController,
        CustomerPackageOffersController,
        AdminPackageDocumentsController,
        CustomerPackageDocumentsController,
        BookingRequestsController,
        AdminBookingRequestsController,
      ],
      providers: [
        PackageOffersService,
        PackageDocumentsService,
        BookingRequestsService,
        UsersService,
        { provide: ConfigService, useValue: config },
        { provide: DatabaseService, useValue: db },
        {
          provide: ClerkTokenService,
          useValue: {
            verifySessionToken: (bearer: string) => {
              if (!Object.values(tokens).some((value) => value === bearer))
                throw new UnauthorizedException();
              return bearer;
            },
          },
        },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalFilters(new ApiExceptionFilter({ error: vi.fn() } as unknown as PinoLogger));
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    const offers = await db.tboPackageOffer.findMany({
      where: { enquiry: { userId: { in: userIds } } },
      select: { id: true },
    });
    const ids = offers.map((row) => row.id);
    const docs = await db.packageDocument.findMany({
      where: { packageOfferId: { in: ids } },
      select: { id: true },
    });
    const requests = await db.bookingRequest.findMany({
      where: { packageOfferId: { in: ids } },
      select: { id: true },
    });
    await db.outboxEvent.deleteMany({
      where: {
        aggregateId: {
          in: [...ids, ...docs.map((row) => row.id), ...requests.map((row) => row.id)],
        },
      },
    });
    await db.packageDocument.deleteMany({ where: { packageOfferId: { in: ids } } });
    await db.notificationDelivery.deleteMany({ where: { packageOfferId: { in: ids } } });
    vi.restoreAllMocks();
    await db.tboPackageOffer.deleteMany({ where: { enquiry: { userId: { in: userIds } } } });
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  });

  it('keeps immutable quotes private, serializes acceptance and records only a verified portal outcome', async () => {
    const api = request(app.getHttpServer());
    const publish = (input: object) =>
      api
        .put(staff + '/' + enquiryId + '/quote')
        .set('Authorization', token('advisor'))
        .send(input);
    await api.get(own).expect(401);
    await api.get(staff).set('Authorization', token('owner')).expect(403);
    await api
      .put(staff + '/' + enquiryId + '/quote')
      .set('Authorization', token('owner'))
      .send(quote)
      .expect(403);
    await publish({ ...quote, netAmount: 2000000000, markupAmount: 1 }).expect(422);
    await publish({ ...quote, totalAmount: 1 }).expect(400);
    await publish({ ...quote, verified: false }).expect(400);
    const [first, repeated] = await Promise.all([
      publish(quote).expect(200),
      publish(quote).expect(200),
    ]);
    const v1 = adminPackageOfferSchema.parse(first.body);
    expect(repeated.body).toEqual(first.body);
    expect(v1).toMatchObject({
      version: 1,
      totalAmount: 11700,
      status: 'offered',
      supplierReference: quote.supplierReference,
    });
    await publish({ ...quote, inclusions: 'Different stay' }).expect(409);

    const v2 = adminPackageOfferSchema.parse(
      (await publish({ ...quote, expectedVersion: 1, netAmount: 10500 }).expect(200)).body,
    );
    const accept = (id: string, version: number, identity: keyof typeof tokens = 'owner') =>
      api
        .put(own + '/' + id + '/request')
        .set('Authorization', token(identity))
        .send({ acceptTerms: true, version, contactEmail: 'traveller@example.test' });
    await accept(v1.id, 1).expect(409);
    config.set('TBO_PACKAGE_AGENCY_ID', 'different-test-agency');
    try {
      await accept(v2.id, 2).expect(409);
    } finally {
      config.set('TBO_PACKAGE_AGENCY_ID', 'issuing-agency-test');
    }
    const getContact = (who: keyof typeof tokens) =>
      api.get(staff + '/' + v2.id + '/contact').set('Authorization', token(who));
    await getContact('advisor').expect(404);
    await getContact('owner').expect(403);
    const provider = new ResendEmailProvider(config);
    const sent = vi.spyOn(provider, 'send').mockImplementation(async () => randomUUID());
    const lookup = vi
      .spyOn(clerkContact, 'verifiedClerkEmail')
      .mockResolvedValue('verified@example.test');
    const mail = new NotificationsService(db, config, provider);
    await mail.sendPackageUpdate(v1.id, 'offer');
    expect(lookup).not.toHaveBeenCalled();
    await mail.sendPackageUpdate(v2.id, 'offer');
    await mail.sendPackageUpdate(v2.id, 'offer');
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]?.[0]).toMatchObject({
      to: ['verified@example.test'],
      subject: 'Staging · Your package quote is ready',
    });
    await accept(v2.id, 2, 'other').expect(404);
    await api
      .get(own + '/' + v2.id)
      .set('Authorization', token('other'))
      .expect(404);
    const body = (await api.get(own).set('Authorization', token('owner')).expect(200)).body;
    const visible = packageOfferListSchema.parse(body);
    expect(visible.items).toHaveLength(1);
    expect(visible.items[0]?.offer).toMatchObject({
      id: v2.id,
      totalAmount: 12200,
      includesFlights: false,
    });
    for (const key of [
      'netAmount',
      'markupAmount',
      'supplierReference',
      'quoteHash',
      'contactEmail',
      'confirmationReference',
      'supplierAccountId',
    ])
      expect(body.items[0].offer).not.toHaveProperty(key);
    const outcome = {
      status: 'confirmed',
      verified: true,
      confirmationReference: 'PRIVATE-PORTAL-REF',
      customerReference: 'TRAVELLER-VOUCHER',
    };
    const finish = (value: object) =>
      api
        .put(staff + '/' + v2.id + '/outcome')
        .set('Authorization', token('advisor'))
        .send(value);
    await finish(outcome).expect(409);
    const acceptances = await Promise.all([
      accept(v2.id, 2).expect(200),
      accept(v2.id, 2).expect(200),
    ]);
    expect(acceptances[0]!.body).toEqual(acceptances[1]!.body);
    expect(acceptances[0]!.body.status).toBe('requested');
    await mail.sendPackageUpdate(v2.id, 'request');
    await mail.sendPackageUpdate(v2.id, 'request');
    expect(sent).toHaveBeenCalledTimes(2);
    expect(sent.mock.calls[1]?.[0]).toMatchObject({
      to: ['traveller@example.test'],
      subject: 'Staging · We received your package booking request',
      text: expect.stringContaining('/account/packages/' + v2.id),
    });
    const revealed = await getContact('advisor')
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
    expect(revealed.body).toEqual({ contactEmail: 'traveller@example.test' });
    await publish({ ...quote, expectedVersion: 2 }).expect(409);
    const queue = (
      await api
        .get(staff + '?view=requested')
        .set('Authorization', token('advisor'))
        .expect(200)
    ).body;
    expect(queue.items.some((entry: { offer: { id: string } }) => entry.offer.id === v2.id)).toBe(
      true,
    );
    const finishes = await Promise.all([finish(outcome).expect(200), finish(outcome).expect(200)]);
    expect(finishes[0]!.body).toEqual(finishes[1]!.body);
    const final = (
      await api
        .get(own + '/' + v2.id)
        .set('Authorization', token('owner'))
        .expect(200)
    ).body.offer;
    expect(packageOfferSchema.parse(final)).toMatchObject({
      status: 'confirmed',
      customerReference: 'TRAVELLER-VOUCHER',
    });
    expect(JSON.stringify(final)).not.toContain('PRIVATE-PORTAL-REF');
    await finish({ ...outcome, confirmationReference: 'OTHER' }).expect(409);
    await finish({ status: 'unavailable', reason: 'Other outcome' }).expect(409);
    await publish({ ...quote, expectedVersion: 2 }).expect(409);
    await mail.sendPackageUpdate(v2.id, 'outcome');
    await mail.sendPackageUpdate(v2.id, 'outcome');
    expect(sent).toHaveBeenCalledTimes(3);
    expect(sent.mock.calls[2]?.[0]).toMatchObject({
      to: ['traveller@example.test'],
      text: expect.stringContaining('Booking reference: TRAVELLER-VOUCHER'),
      subject: 'Staging · Your package booking is confirmed',
    });
    expect(JSON.stringify(sent.mock.calls)).not.toContain('PRIVATE-PORTAL-REF');
    const events = await db.outboxEvent.findMany({
      where: { aggregateId: { in: [v1.id, v2.id] } },
    });
    expect(events.map((x) => x.kind).sort()).toEqual([
      'PACKAGE_EXPIRY_EMAIL',
      'PACKAGE_EXPIRY_EMAIL',
      'PACKAGE_OFFER_EMAIL',
      'PACKAGE_OFFER_EMAIL',
      'PACKAGE_OUTCOME_EMAIL',
      'PACKAGE_REMINDER_EMAIL',
      'PACKAGE_REQUEST_EMAIL',
    ]);
    const audits = await db.auditLog.findMany({ where: { userId: { in: userIds } } });
    expect(audits.map((r) => r.action).sort()).toEqual(
      [
        'TBO_PACKAGE_OFFER_VERIFIED',
        'TBO_PACKAGE_OFFER_VERIFIED',
        'TBO_PACKAGE_BOOKING_REQUESTED',
        'TBO_PACKAGE_CONTACT_VIEWED',
        'TBO_PACKAGE_BOOKING_CONFIRMED',
      ].sort(),
    );
    expect(await db.tboPackageOffer.count({ where: { enquiryId } })).toBe(2);
    const second = await db.holidayEnquiry.create({
      data: { userId: userIds[0]!, planKey: randomUUID(), plan },
    });
    const other = adminPackageOfferSchema.parse(
      (
        await api
          .put(staff + '/' + second.id + '/quote')
          .set('Authorization', token('advisor'))
          .send(quote)
          .expect(200)
      ).body,
    );
    await accept(other.id, 1).expect(200);
    const duplicate = await api
      .put(staff + '/' + other.id + '/outcome')
      .set('Authorization', token('advisor'))
      .send(outcome)
      .expect(409);
    expect(duplicate.body.code).toBe('PACKAGE_CONFIRMATION_ALREADY_USED');
  });
  it('requires a new quote after expiry and records an unavailable outcome without a booking reference', async () => {
    const api = request(app.getHttpServer());
    const e = await db.holidayEnquiry.create({
      data: { userId: userIds[1]!, planKey: randomUUID(), plan },
    });
    const publish = (input: object) =>
      api
        .put(staff + '/' + e.id + '/quote')
        .set('Authorization', token('advisor'))
        .send(input);
    await publish({ ...quote, expiresAt: new Date(0).toISOString() }).expect(409);
    const v1 = adminPackageOfferSchema.parse((await publish(quote).expect(200)).body);
    await db.tboPackageOffer.update({
      where: { id: v1.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const accept = (id: string, version: number) =>
      api
        .put(own + '/' + id + '/request')
        .set('Authorization', token('other'))
        .send({ acceptTerms: true, version, contactEmail: 'test@example.test' });
    await accept(v1.id, 1).expect(409);
    const v2 = adminPackageOfferSchema.parse(
      (await publish({ ...quote, expectedVersion: 1 }).expect(200)).body,
    );
    await accept(v2.id, 2).expect(200);
    await api
      .put(staff + '/' + v2.id + '/outcome')
      .set('Authorization', token('advisor'))
      .send({ status: 'unavailable', reason: 'Room sold out.' })
      .expect(200);
    const status = (
      await api
        .get(own + '/' + v2.id)
        .set('Authorization', token('other'))
        .expect(200)
    ).body.offer;
    expect(status).toMatchObject({ status: 'unavailable', unavailableReason: 'Room sold out.' });
    expect(status).not.toHaveProperty('customerReference');
    const provider = new ResendEmailProvider(config);
    const send = vi.spyOn(provider, 'send').mockImplementation(async () => randomUUID());
    const mail = new NotificationsService(db, config, provider);
    await mail.sendPackageUpdate(v2.id, 'request');
    expect(send).not.toHaveBeenCalled();
    await mail.sendPackageUpdate(v2.id, 'outcome');
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      to: ['test@example.test'],
      subject: 'Staging · Your requested package is unavailable',
    });
    expect((await publish({ ...quote, expectedVersion: 2 }).expect(200)).body.status).toBe(
      'offered',
    );
  });

  it('gives the owner only staff-issued documents and suppresses alerts for withdrawn files', async () => {
    const api = request(app.getHttpServer());
    const enquiry = await db.holidayEnquiry.create({
      data: { userId: userIds[0]!, planKey: randomUUID(), plan },
    });
    const issued = adminPackageOfferSchema.parse(
      (
        await api
          .put(staff + '/' + enquiry.id + '/quote')
          .set('Authorization', token('advisor'))
          .send(quote)
          .expect(200)
      ).body,
    );
    const id = issued.id;
    const privatePath = own + '/' + id + '/documents';
    const staffPath = staff + '/' + id + '/documents';
    const supportPath = '/users/me/bookings/package/' + id + '/requests';
    const pdf = readFileSync(resolve('test/fixtures/package-itinerary.pdf'));
    const upload = (
      role: keyof typeof tokens,
      content = pdf,
      kind = 'itinerary',
      title = 'Your itinerary',
      verified = 'true',
      mime = 'application/pdf',
    ) =>
      api
        .post(staffPath)
        .set('Authorization', token(role))
        .field('kind', kind)
        .field('title', title)
        .field('verified', verified)
        .attach('document', content, { filename: 'test-document.pdf', contentType: mime });
    await api.get(privatePath).expect(401);
    await upload('owner').expect(403);
    await upload('advisor').expect(404);
    await api.get(supportPath).set('Authorization', token('owner')).expect(404);
    await api
      .put(own + '/' + id + '/request')
      .set('Authorization', token('owner'))
      .send({ acceptTerms: true, version: 1, contactEmail: 'traveller@example.test' })
      .expect(200);
    await api
      .put(staff + '/' + id + '/outcome')
      .set('Authorization', token('advisor'))
      .send({ status: 'confirmed', verified: true, confirmationReference: randomUUID() })
      .expect(200);
    await upload('advisor', pdf, 'flight-ticket').expect(409);
    await upload('advisor', pdf, 'itinerary', 'Your itinerary', 'false').expect(400);
    await upload('advisor', Buffer.from('invalid file')).expect(422);
    await upload('advisor', pdf, 'itinerary', 'Your itinerary', 'true', 'text/plain').expect(422);
    await upload('advisor', Buffer.alloc(packageDocumentMaxBytes + 1)).expect(413);
    const [first, again] = await Promise.all([
      upload('advisor').expect(201),
      upload('advisor').expect(201),
    ]);
    const document = packageDocumentSchema.parse(first.body);
    expect(first.body).toEqual(document);
    expect(again.body).toEqual(document);
    await upload('advisor', pdf, 'hotel-voucher').expect(409);
    await api.get(staffPath).set('Authorization', token('owner')).expect(403);
    const listed = await api
      .get(privatePath)
      .set('Authorization', token('owner'))
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
    expect(listed.body).toEqual([document]);
    await api.get(privatePath).set('Authorization', token('other')).expect(404);
    const filePath = privatePath + '/' + document.id;
    await api.get(filePath).set('Authorization', token('other')).expect(404);
    await api
      .get(own + '/' + randomUUID() + '/documents/' + document.id)
      .set('Authorization', token('owner'))
      .expect(404);
    const bytes = await api
      .get(filePath)
      .set('Authorization', token('owner'))
      .expect('Content-Type', /application\/pdf/)
      .expect(
        'Content-Disposition',
        'attachment; filename="travel-document-' + document.id + '.pdf"',
      )
      .expect('Cache-Control', 'private, no-store')
      .expect('X-Content-Type-Options', 'nosniff')
      .expect(200);
    expect(bytes.body).toEqual(pdf);
    const provider = new ResendEmailProvider(config);
    const send = vi.spyOn(provider, 'send').mockImplementation(async () => randomUUID());
    const mail = new NotificationsService(db, config, provider);
    await mail.sendPackageDocument(document.id);
    await mail.sendPackageDocument(document.id);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      to: ['traveller@example.test'],
      subject: 'Staging · Your package travel document is ready',
    });
    expect(send.mock.calls[0]?.[0].text).toContain('/account/packages/' + id);
    const replaced = Buffer.from(pdf.toString('ascii').replace('%PDF-1.4', '%PDF-1.5'), 'ascii');
    const other = packageDocumentSchema.parse(
      (await upload('advisor', replaced, 'hotel-voucher', 'Hotel voucher').expect(201)).body,
    );
    const remove = (doc: string, role: keyof typeof tokens) =>
      api.delete(staffPath + '/' + doc).set('Authorization', token(role));
    await remove(document.id, 'owner').expect(403);
    await remove(document.id, 'advisor').expect(200);
    await remove(document.id, 'advisor').expect(200);
    await remove(other.id, 'advisor').expect(200);
    await mail.sendPackageDocument(other.id);
    expect(send).toHaveBeenCalledTimes(1);
    await upload('advisor').expect(409);
    await api.get(filePath).set('Authorization', token('owner')).expect(404);
    expect(
      (await api.get(privatePath).set('Authorization', token('owner')).expect(200)).body,
    ).toEqual([]);
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: { in: [other.id, document.id] }, kind: 'PACKAGE_DOCUMENT_EMAIL' },
      }),
    ).toBe(2);
    expect(
      await db.auditLog.count({
        where: {
          userId: userIds[2],
          action: 'PACKAGE_DOCUMENT_WITHDRAWN',
          metadata: { path: ['offerId'], equals: id },
        },
      }),
    ).toBe(2);

    const message = {
      category: 'assistance',
      message: 'Can you confirm where we meet for hotel check-in?',
    };
    const submit = (role: keyof typeof tokens) =>
      api.put(supportPath).set('Authorization', token(role)).send(message);
    await submit('other').expect(404);
    const [opened, repeated] = await Promise.all([
      submit('owner').expect(200),
      submit('owner').expect(200),
    ]);
    const support = bookingRequestSchema.parse(opened.body);
    expect(repeated.body).toEqual(support);
    expect(support).toMatchObject({ product: 'package', bookingId: id, reply: null });
    const reply = (
      role: keyof typeof tokens,
      response = 'Your meeting point is listed on the voucher.',
    ) =>
      api
        .put('/admin/booking-requests/' + support.id + '/reply')
        .set('Authorization', token(role))
        .send({ reply: response });
    await reply('owner').expect(403);
    const [answered, replay] = await Promise.all([
      reply('advisor').expect(200),
      reply('advisor').expect(200),
    ]);
    expect(answered.body).toEqual(replay.body);
    await reply('advisor', 'Another message').expect(409);
    await api.get(supportPath).set('Authorization', token('other')).expect(404);
    const history = await api
      .get(supportPath)
      .set('Authorization', token('owner'))
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
    expect(history.body.items).toEqual([answered.body]);
    expect(
      await db.outboxEvent.count({
        where: { aggregateId: support.id, kind: 'BOOKING_REQUEST_REPLY_EMAIL' },
      }),
    ).toBe(1);
    await mail.sendBookingRequestReply(support.id);
    await mail.sendBookingRequestReply(support.id);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0].text).toContain('/account/packages/' + id);
    await mail.sendPackageUpdate(id, 'outcome');
    expect(send.mock.calls[2]?.[0].text).toContain('Booking reference: ' + id);
  });
});
