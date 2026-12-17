import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';

import {
  bookingRequestListSchema,
  type BookingRequestProduct,
  bookingRequestSchema,
  bookingResponseSchema,
  checkoutResponseSchema,
  flightBookingResponseSchema,
  flightQuoteResponseSchema,
  flightSearchResponseSchema,
  holidayReviewSchema,
  hotelSearchResponseSchema,
  packageOfferSchema,
  packagePaymentStatusSchema,
  quoteResponseSchema,
} from '@hotel/contracts';
import type { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { LoggerModule, PinoLogger } from 'nestjs-pino';
import Stripe from 'stripe';
import request from 'supertest';
import { Webhook } from 'svix';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ApiExceptionFilter } from '../src/common/filters/api-exception.filter';
import { ApiResponseInterceptor } from '../src/common/interceptors/api-response.interceptor';
import { validateEnvironment } from '../src/config/environment';
import { loggingOptions } from '../src/config/logging';
import { DatabaseModule } from '../src/database/database.module';
import { DatabaseService } from '../src/database/database.service';
import { RedisModule } from '../src/infrastructure/redis/redis.module';
import { AuthModule } from '../src/modules/auth/auth.module';
import { BookingCancellationService } from '../src/modules/bookings/booking-cancellation.service';
import { BookingFulfillmentService } from '../src/modules/bookings/booking-fulfillment.service';
import { BookingsModule } from '../src/modules/bookings/bookings.module';
import { FlightCancellationsService } from '../src/modules/flights/flight-cancellations.service';
import { FlightFulfillmentService } from '../src/modules/flights/flight-fulfillment.service';
import { FlightsModule } from '../src/modules/flights/flights.module';
import { HotelsModule } from '../src/modules/hotels/hotels.module';
import { NotificationsModule } from '../src/modules/notifications/notifications.module';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { emailPayloadSchema } from '../src/modules/notifications/resend-email.provider';
import { PaymentsModule } from '../src/modules/payments/payments.module';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { StripePaymentProvider } from '../src/modules/payments/providers/stripe-payment.provider';
import { TboCatalogService } from '../src/modules/tbo/tbo-catalog.service';

const tboUrl = process.env.TBO_SIMULATION_URL;
const airUrl = process.env.TBO_AIR_SIMULATION_URL;
const directPaypal = process.env.TEST_CHECKOUT_GATEWAY === 'paypal';
const paypalUrl = process.env.PAYPAL_SIMULATION_URL;
const stripePort = Number(process.env.STRIPE_SIMULATION_PORT);
const emailPort = Number(process.env.EMAIL_SIMULATION_PORT);
const mailSecret = 'whsec_' + Buffer.from('synthetic-local-mail-webhook').toString('base64');
const webOrigin = 'https://customer.example.test';
const syntheticStripeKey = 'sk_test_synthetic_test_only';
const webhookSecret = 'whsec_synthetic_test_only';
const clerkId = `user_${randomUUID()}`;
const operatorId = `user_${randomUUID()}`;

describe.skipIf(!tboUrl || !stripePort || !emailPort)(
  'authenticated checkout over simulated supplier and gateway HTTP',
  () => {
    let app: INestApplication;
    let db: DatabaseService;
    let stripe: Stripe;
    let authorization: string;
    let operator: string;
    let notifications: NotificationsService;
    const issuerReads: string[][] = [];
    let rejectExpansion = false;
    let hotelDispatches = 0;

    async function manageBookingRequest(product: BookingRequestProduct, bookingId: string) {
      const api = request(app.getHttpServer());
      const userPath = `/api/v1/users/me/bookings/${product}/${bookingId}/requests`;
      const queuePath = '/api/v1/admin/booking-requests';
      const input = {
        category: 'assistance',
        message: 'Can you confirm the baggage arrangements?',
      };
      await api.get(userPath).expect(401);
      await api.put(userPath).set('Authorization', operator).send(input).expect(404);
      await api.get(userPath).set('Authorization', operator).expect(404);
      const send = () =>
        api.put(userPath).set('Authorization', authorization).send(input).expect(200);
      const [one, two] = await Promise.all([send(), send()]);
      const created = bookingRequestSchema.parse(one.body.data);
      expect(bookingRequestSchema.parse(two.body.data)).toEqual(created);
      expect(created).toMatchObject({ product, bookingId, ...input, reply: null });
      const reply = { reply: 'Our travel team is reviewing your request.' };
      const mailKey = 'booking-request-reply:' + created.id;
      expect(await db.outboxEvent.count({ where: { dedupeKey: mailKey } })).toBe(0);
      await api.get(queuePath).set('Authorization', authorization).expect(403);
      const replyPath = queuePath + '/' + created.id + '/reply';
      await api.put(replyPath).set('Authorization', authorization).send(reply).expect(403);
      const pending = await api.get(queuePath).set('Authorization', operator).expect(200);
      expect(bookingRequestListSchema.parse(pending.body.data).items).toContainEqual(created);
      const answer = () =>
        api.put(replyPath).set('Authorization', operator).send(reply).expect(200);
      const [answered, repeated] = await Promise.all([answer(), answer()]);
      expect(repeated.body.data).toEqual(answered.body.data);
      await api
        .put(replyPath)
        .set('Authorization', operator)
        .send({ reply: 'A conflicting answer.' })
        .expect(409);
      const history = await api.get(userPath).set('Authorization', authorization).expect(200);
      expect(bookingRequestListSchema.parse(history.body.data)).toMatchObject({
        total: 1,
        items: [{ ...created, ...reply, answeredAt: expect.any(String) }],
      });
      expect(
        await db.auditLog.count({
          where: {
            action: 'BOOKING_REQUEST_ANSWERED',
            metadata: { path: ['requestId'], equals: created.id },
          },
        }),
      ).toBe(1);
      expect(await db.outboxEvent.findMany({ where: { aggregateId: created.id } })).toEqual([
        expect.objectContaining({ kind: 'BOOKING_REQUEST_REPLY_EMAIL', dedupeKey: mailKey }),
      ]);
      const bookingUrl =
        webOrigin + (product === 'hotel' ? '/booking/' : '/account/flights/') + bookingId;
      await deliverEmail(
        () => notifications.sendBookingRequestReply(created.id),
        mailKey,
        product === 'hotel' ? 'guest@example.test' : 'flight@example.test',
        'Staging · You have a reply about your booking',
        bookingUrl,
      );
      const notification = await db.notificationDelivery.findUniqueOrThrow({
        where: { dedupeKey: mailKey },
      });
      expect(notification).toMatchObject(
        product === 'hotel'
          ? { bookingId, flightBookingId: null }
          : { flightBookingId: bookingId, bookingId: null },
      );
      const payload = emailPayloadSchema.parse(notification.payload);
      for (const excluded of [input.message, reply.reply, 'Test Traveller']) {
        expect(payload.text).not.toContain(excluded);
        expect(payload.html).not.toContain(excluded);
      }
    }

    async function deliverEmail(
      send: () => Promise<void>,
      dedupeKey: string,
      recipient: string,
      subject: string,
      expectedText: string,
    ) {
      await send();
      await send();
      const delivery = await db.notificationDelivery.findUniqueOrThrow({ where: { dedupeKey } });
      expect(delivery.status).toBe('sent');
      expect(delivery.providerMessageId).toBeTruthy();
      const message = emailPayloadSchema.parse(delivery.payload);
      expect(message).toMatchObject({ to: [recipient], subject });
      expect(message.text).toContain(expectedText);
      const now = new Date();
      const eventId = 'msg_' + randomUUID();
      const body = JSON.stringify({
        type: 'email.delivered',
        created_at: now.toISOString(),
        data: { email_id: delivery.providerMessageId },
      });
      const signature = new Webhook(mailSecret).sign(eventId, now, body);
      const webhook = (signatureValue: string) =>
        request(app.getHttpServer())
          .post('/api/v1/notifications/webhooks/resend')
          .set('Content-Type', 'application/json')
          .set('svix-id', eventId)
          .set('svix-timestamp', String(Math.floor(now.getTime() / 1000)))
          .set('svix-signature', signatureValue)
          .send(body);
      await webhook('invalid').expect(401);
      expect(
        await db.notificationDelivery.findUniqueOrThrow({ where: { dedupeKey } }),
      ).toMatchObject({ status: 'sent', deliveredAt: null });
      await webhook(signature).expect(200);
      await webhook(signature).expect(200);
      expect(
        await db.notificationDelivery.findUniqueOrThrow({ where: { dedupeKey } }),
      ).toMatchObject({
        status: 'delivered',
        deliveredAt: now,
        lastEventId: eventId,
        providerMessageId: delivery.providerMessageId,
      });
    }

    async function settleIndividualOrder(providerPaymentId: string) {
      const api = request(app.getHttpServer());
      if (directPaypal) {
        const approval = await fetch(paypalUrl + '/__test/approve/' + providerPaymentId, {
          method: 'POST',
          headers: { 'x-mock-slug': 'paypal' },
        });
        expect(approval.status).toBe(200);
        const eventId = 'WH-' + randomUUID();
        const notify = () =>
          api
            .post('/api/v1/payments/webhooks/paypal')
            .set({
              'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/fixture',
              'paypal-auth-algo': 'SHA256withRSA',
              'paypal-transmission-id': randomUUID(),
              'paypal-transmission-time': new Date().toISOString(),
              'paypal-transmission-sig': 'fixture-signature',
            })
            .send({
              id: eventId,
              event_type: 'CHECKOUT.ORDER.APPROVED',
              resource: { id: providerPaymentId },
            })
            .expect(200);
        const received = await Promise.all([notify(), notify()]);
        expect(received.map((r) => r.body.data.duplicate).sort()).toEqual([false, true]);
        const work = await db.outboxEvent.findUniqueOrThrow({
          where: { dedupeKey: 'payment-notification:paypal:' + eventId },
        });
        await app.get(PaymentsService).reconcile(work.aggregateId, true);
        return;
      }
      const session = await stripe.checkout.sessions.retrieve(providerPaymentId);
      const payload = JSON.stringify({
        id: 'evt_' + randomUUID(),
        object: 'event',
        livemode: false,
        type: 'checkout.session.completed',
        data: { object: session },
      });
      const signature = stripe.webhooks.generateTestHeaderString({
        payload,
        secret: webhookSecret,
      });
      const webhook = () =>
        api
          .post('/api/v1/payments/webhooks/stripe')
          .set('Content-Type', 'application/json')
          .set('stripe-signature', signature)
          .send(payload)
          .expect(200);
      const results = await Promise.all([webhook(), webhook()]);
      expect(results.map((result) => result.body.data.duplicate).sort()).toEqual([false, true]);
    }

    beforeAll(async () => {
      const testDatabase = process.env.TEST_DATABASE_URL;
      const redisUrl = process.env.REDIS_URL;
      const loopback = (url: string) =>
        ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
      if (!testDatabase || !/test/i.test(new URL(testDatabase).pathname) || !loopback(testDatabase))
        throw new Error('Use a dedicated local TEST_DATABASE_URL for the simulated checkout.');
      if (!redisUrl || !loopback(redisUrl) || !loopback(tboUrl!))
        throw new Error('Use loopback Redis and TBO simulation addresses.');
      if (directPaypal && (!paypalUrl || !loopback(paypalUrl)))
        throw new Error('Use a loopback PayPal simulation.');
      if (airUrl && !loopback(airUrl)) throw new Error('Use a loopback Air simulation.');
      {
        const realFetch = globalThis.fetch;
        vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
          const url = new URL(input instanceof Request ? input.url : input);
          if (directPaypal && url.origin === 'https://api-m.sandbox.paypal.com') {
            const headers = new Headers(init?.headers);
            headers.set('x-mock-slug', 'paypal');
            return realFetch(paypalUrl + url.pathname, { ...init, headers });
          }
          if (
            url.origin === 'https://api.stripe.com' &&
            url.pathname === '/v1/issuing/cards/ic_fixture'
          ) {
            const fields = url.searchParams.getAll('expand[]');
            if (new Headers(init?.headers).get('authorization') !== 'Bearer rk_test_issuer')
              throw new Error('Unexpected issuer identity');
            issuerReads.push(fields);
            if (fields.length && rejectExpansion)
              return Promise.resolve(new Response(null, { status: 403 }));
            return Promise.resolve(
              Response.json({
                id: 'ic_fixture',
                object: 'issuing.card',
                currency: 'gbp',
                type: 'virtual',
                status: 'active',
                livemode: false,
                exp_year: 2099,
                exp_month: 7,
                cardholder: {
                  status: 'active',
                  individual: { first_name: 'Fixture', last_name: 'Agency' },
                  billing: {
                    address: {
                      line1: 'Synthetic',
                      line2: null,
                      city: 'London',
                      postal_code: 'Demo',
                      country: 'GB',
                    },
                  },
                },
                ...(fields.includes('cvc') ? { cvc: '0'.repeat(3) } : {}),
                ...(fields.includes('number') ? { number: '42'.repeat(8) } : {}),
              }),
            );
          }
          if (url.href === tboUrl + '/Book') hotelDispatches++;
          if (loopback(url.href)) return realFetch(input, init);
          if (url.href === 'https://api.resend.com/emails')
            return realFetch(`http://127.0.0.1:${emailPort}/emails`, {
              ...init,
              headers: { ...init?.headers, 'x-mock-slug': 'resend' },
            });
          if (
            !airUrl ||
            ![
              'xmloutapi.tboair.com',
              'api-stage.tboair.com',
              'xmloutbookingapi.tboair.com',
              'tboairdemo.techmaster.in',
            ].includes(url.hostname)
          )
            throw new Error('External hosts are unavailable in the provider simulation.');
          return realFetch(airUrl + url.pathname, init);
        });
      }
      const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      function session(subject: string) {
        const token =
          encode({ alg: 'RS256', typ: 'JWT', kid: 'synthetic' }) +
          '.' +
          encode({
            sub: subject,
            sid: 'sess_synthetic',
            iss: 'https://sessions.example.test',
            azp: webOrigin,
            iat: now,
            nbf: now - 5,
            exp: now + 300,
          });
        return (
          'Bearer ' +
          token +
          '.' +
          sign('RSA-SHA256', Buffer.from(token), privateKey).toString('base64url')
        );
      }
      authorization = session(clerkId);
      operator = session(operatorId);
      const env = validateEnvironment({
        NODE_ENV: 'test',
        DATABASE_URL: testDatabase,
        REDIS_URL: redisUrl,
        WEB_ORIGIN: webOrigin,
        CLERK_JWT_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
        CLERK_AUTHORIZED_PARTIES: webOrigin,
        TBO_READS_ENABLED: 'true',
        TBO_BOOKINGS_ENABLED: 'true',
        TBO_AIR_READS_ENABLED: String(Boolean(airUrl)),
        TBO_AIR_BOOKINGS_ENABLED: String(Boolean(airUrl)),
        TBO_AIR_REFUNDS_ENABLED: String(Boolean(airUrl)),
        TBO_AIR_SERVER_IP: '192.0.2.1',
        TBO_AIR_PASSWORD: 'synthetic',
        TBO_AIR_USERNAME: randomUUID(),
        TBO_CANCELLATIONS_ENABLED: 'true',
        JOBS_ENABLED: 'true',
        TBO_BASE_URL: 'https://supplier.example.test',
        TBO_SUPPLIER_ENVIRONMENT: 'staging',
        TBO_USERNAME: randomUUID(),
        TBO_PASSWORD: 'synthetic',
        TBO_CATALOG_COUNTRIES: 'AE',
        TBO_PACKAGE_PAYMENTS_ENABLED: String(!directPaypal),
        TBO_PACKAGE_AGENCY_ID: 'test-agency',
        TBO_PACKAGE_STRIPE_ACCOUNT_ID: 'acct_syntheticAgency',
        PAYMENT_PROVIDER: directPaypal ? 'paypal' : 'stripe',
        PAYPAL_ENVIRONMENT: 'sandbox',
        PAYPAL_CLIENT_ID: 'fixture-id',
        PAYPAL_CLIENT_SECRET: 'fixture-secret',
        PAYPAL_MERCHANT_ID: 'fixture-merchant',
        PAYPAL_WEBHOOK_ID: 'fixture-webhook',
        STRIPE_SECRET_KEY: syntheticStripeKey,
        STRIPE_WEBHOOK_SECRET: webhookSecret,
        EMAIL_PROVIDER: 'resend',
        EMAIL_FROM: 'booking@example.test',
        RESEND_API_KEY: 're_synthetic_test_only',
        RESEND_WEBHOOK_SECRET: mailSecret,
      });
      // Supply test endpoints only to these in-process adapters. Production has no transport override.
      const testing = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            ignoreEnvFile: true,
            skipProcessEnv: true,
            load: [() => ({ ...env, TBO_BASE_URL: tboUrl })],
          }),
          LoggerModule.forRoot({ pinoHttp: loggingOptions('silent') }),
          DatabaseModule,
          RedisModule,
          AuthModule,
          HotelsModule,
          FlightsModule,
          NotificationsModule,
          BookingsModule,
          PaymentsModule,
        ],
      }).compile();
      app = testing.createNestApplication({ logger: false, rawBody: true });
      app.setGlobalPrefix('api/v1');
      app.useGlobalFilters(new ApiExceptionFilter(await app.resolve(PinoLogger)));
      app.useGlobalInterceptors(new ApiResponseInterceptor());
      stripe = new Stripe(syntheticStripeKey, {
        host: '127.0.0.1',
        port: stripePort,
        protocol: 'http',
        maxNetworkRetries: 0,
        httpClient: Stripe.createFetchHttpClient((url, init) =>
          fetch(url, {
            ...init,
            headers: { ...init?.headers, 'x-mock-slug': 'stripe' },
          }),
        ),
      });
      Object.defineProperty(app.get(StripePaymentProvider), 'client', { value: stripe });
      db = app.get(DatabaseService);
      notifications = app.get(NotificationsService);
      await app.init();
      await db.user.create({ data: { clerkId: operatorId, role: 'ADMIN' } });
    });

    afterAll(async () => {
      if (!app) return;
      try {
        const scope = app.get(TboCatalogService).scope;
        const user = await db.user.findUnique({ where: { clerkId } });
        if (user) {
          const packages = await db.tboPackageOffer.findMany({
            where: { enquiry: { userId: user.id } },
            include: { payment: true, refunds: true },
          });
          const packageIds = packages.map((p) => p.id);
          const payments = packages.flatMap((p) => (p.payment ? [p.payment.id] : []));
          const refunds = packages.flatMap((p) => p.refunds.map((r) => r.id));
          await db.$transaction([
            db.outboxEvent.deleteMany({
              where: { aggregateId: { in: [...packageIds, ...payments, ...refunds] } },
            }),
            ...packageIds.map((id) =>
              db.auditLog.deleteMany({
                where: { metadata: { path: ['packageOfferId'], equals: id } },
              }),
            ),
            db.paymentEvent.deleteMany({ where: { paymentId: { in: payments } } }),
            db.notificationDelivery.deleteMany({ where: { packageOfferId: { in: packageIds } } }),
            db.refund.deleteMany({ where: { id: { in: refunds } } }),
            db.payment.deleteMany({ where: { id: { in: payments } } }),
            db.tboPackageOffer.deleteMany({ where: { id: { in: packageIds } } }),
          ]);
          const flights = await db.flightBooking.findMany({
            where: { userId: user.id },
            select: { id: true },
          });
          const flightIds = flights.map((f) => f.id);
          const flightPayments = await db.payment.findMany({
            where: { flightBookingId: { in: flightIds } },
            select: { id: true },
          });
          const flightPaymentIds = flightPayments.map((p) => p.id);
          const flightRefunds = await db.refund.findMany({
            where: { flightBookingId: { in: flightIds } },
            select: { id: true },
          });
          const supportRequests = await db.bookingRequest.findMany({
            where: {
              OR: [{ hotel: { userId: user.id } }, { flight: { userId: user.id } }],
            },
            select: { id: true },
          });
          const aggregates = [
            ...flightIds,
            ...flightPaymentIds,
            ...flightRefunds.map((r) => r.id),
            ...supportRequests.map((r) => r.id),
          ];
          await db.$transaction([
            db.outboxEvent.deleteMany({
              where: { aggregateId: { in: aggregates } },
            }),
            ...flightIds.map((id) =>
              db.auditLog.deleteMany({
                where: { metadata: { path: ['flightBookingId'], equals: id } },
              }),
            ),
            db.paymentEvent.deleteMany({ where: { paymentId: { in: flightPaymentIds } } }),
            db.notificationDelivery.deleteMany({ where: { flightBookingId: { in: flightIds } } }),
            db.flightCancellation.deleteMany({ where: { bookingId: { in: flightIds } } }),
            db.refund.deleteMany({ where: { flightBookingId: { in: flightIds } } }),
            db.payment.deleteMany({ where: { id: { in: flightPaymentIds } } }),
            db.flightBooking.deleteMany({ where: { userId: user.id } }),
            db.flightQuote.deleteMany({ where: { userId: user.id } }),
          ]);
          const ids = (
            await db.booking.findMany({ where: { userId: user.id }, select: { id: true } })
          ).map((row) => row.id);
          const paymentIds = (
            await db.payment.findMany({ where: { bookingId: { in: ids } }, select: { id: true } })
          ).map((row) => row.id);
          const refundIds = (
            await db.refund.findMany({ where: { bookingId: { in: ids } }, select: { id: true } })
          ).map((row) => row.id);
          await db.$transaction([
            db.outboxEvent.deleteMany({
              where: { aggregateId: { in: [...ids, ...paymentIds, ...refundIds] } },
            }),
            db.auditLog.deleteMany({
              where: { OR: [{ userId: user.id }, { bookingId: { in: ids } }] },
            }),
            db.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } }),
            db.notificationDelivery.deleteMany({ where: { bookingId: { in: ids } } }),
            db.refund.deleteMany({ where: { bookingId: { in: ids } } }),
            db.bookingCancellation.deleteMany({ where: { bookingId: { in: ids } } }),
            db.payment.deleteMany({ where: { bookingId: { in: ids } } }),
            db.booking.deleteMany({ where: { userId: user.id } }),
            db.priceQuote.deleteMany({ where: { userId: user.id } }),
            db.user.delete({ where: { id: user.id } }),
          ]);
        }
        await db.$transaction([
          db.auditLog.deleteMany({
            where: { user: { clerkId: operatorId }, action: 'BOOKING_REQUEST_ANSWERED' },
          }),
          db.user.deleteMany({ where: { clerkId: operatorId } }),
          db.tboHotel.deleteMany({ where: { scope } }),
          db.tboDestination.deleteMany({ where: { scope } }),
          db.tboCountry.deleteMany({ where: { scope } }),
        ]);
      } finally {
        await app.close();
        vi.restoreAllMocks();
      }
    });

    it.each([
      ['partial', 90000],
      ['full', 110000],
    ] as const)(
      'collects a single confirmed package price and refunds a verified %s settlement',
      async (settlement, refundAmount) => {
        const api = request(app.getHttpServer());
        const packagePath = '/api/v1/payments/packages';
        const adminPath = '/api/v1/admin/package-offers';
        const config = app.get(ConfigService);
        const enquiry = await api
          .put('/api/v1/users/me/holiday-enquiries')
          .set('Authorization', authorization)
          .send({
            airport: 'MAN',
            departure: new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10),
            flexibility: 0,
            stops: [{ city: 'Dubai', nights: settlement === 'partial' ? 7 : 8 }],
            rooms: [{ adults: 2, childrenAges: [] }],
            board: 'Breakfast',
            direct: true,
            transfers: false,
          })
          .expect(200);
        const issued = await api
          .put(adminPath + '/' + enquiry.body.data.id + '/quote')
          .set('Authorization', operator)
          .send({
            supplierReference: 'agency-quote-' + randomUUID(),
            netAmount: 100000,
            markupAmount: 10000,
            currency: 'GBP',
            includesFlights: true,
            inclusions: 'Return flight and seven hotel nights.',
            exclusions: 'Transfers.',
            cancellationTerms: 'Refund subject to supplier settlement.',
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            expectedVersion: 0,
            verified: true,
          })
          .expect(200);
        const offer = packageOfferSchema.parse(issued.body.data);
        const id = offer.id;
        const requestKey = { bookingId: id, idempotencyKey: randomUUID() };
        const checkout = (who = authorization, input: object = requestKey) =>
          api
            .post(packagePath + '/checkout')
            .set('Authorization', who)
            .send(input);
        const status = () =>
          api
            .get(packagePath + '/' + id + '/status')
            .set('Authorization', authorization)
            .expect(200);
        await api.get(packagePath + '/' + id + '/status').expect(401);
        await api
          .get(packagePath + '/' + id + '/status')
          .set('Authorization', operator)
          .expect(404);
        await checkout().expect(409);
        const contactEmail = 'package@example.test';
        await api
          .put('/api/v1/users/me/package-offers/' + id + '/request')
          .set('Authorization', authorization)
          .send({ version: offer.version, acceptTerms: true, contactEmail })
          .expect(200);
        await checkout().expect(409);
        const confirmationReference = 'synthetic-confirmed-' + id;
        await api
          .put(adminPath + '/' + id + '/outcome')
          .set('Authorization', operator)
          .send({ status: 'confirmed', confirmationReference, verified: true })
          .expect(200);
        await checkout(operator).expect(404);
        await checkout(authorization, { ...requestKey, amount: 1 }).expect(400);
        const methods = await api
          .get(packagePath + '/methods/' + id)
          .set('Authorization', authorization)
          .expect(200);
        expect(methods.body.data.checkoutAvailable).toBe(true);
        for (const [setting, wrong, original, expected] of [
          ['TBO_PACKAGE_PAYMENTS_ENABLED', false, true, 503],
          ['TBO_PACKAGE_AGENCY_ID', 'other-agency', 'test-agency', 409],
          ['TBO_SUPPLIER_ENVIRONMENT', 'production', 'staging', 409],
          ['TBO_PACKAGE_STRIPE_ACCOUNT_ID', 'acct_other', 'acct_syntheticAgency', 409],
        ] as const) {
          config.set(setting, wrong);
          try {
            await checkout().expect(expected);
          } finally {
            config.set(setting, original);
          }
        }
        expect(await db.payment.count({ where: { packageOfferId: id } })).toBe(0);
        const [first, replay] = await Promise.all([checkout().expect(201), checkout().expect(201)]);
        const { paymentId } = checkoutResponseSchema.parse(first.body.data);
        expect(checkoutResponseSchema.parse(replay.body.data).paymentId).toBe(paymentId);
        await checkout(authorization, { ...requestKey, idempotencyKey: randomUUID() }).expect(409);
        const payment = await db.payment.findUniqueOrThrow({ where: { packageOfferId: id } });
        expect(payment).toMatchObject({
          id: paymentId,
          merchantAccountId: 'acct_syntheticAgency',
          amount: 110000,
          currency: 'GBP',
        });
        const session = await stripe.checkout.sessions.retrieve(payment.providerPaymentId!);
        const url = webOrigin + '/account/packages/' + id;
        expect(session).toMatchObject({
          amount_total: 110000,
          currency: 'gbp',
          cancel_url: url,
          success_url: url,
          livemode: false,
        });
        const webhook = (object: unknown) => {
          const payload = JSON.stringify({
            id: 'evt_' + paymentId,
            type: 'checkout.session.completed',
            object: 'event',
            livemode: false,
            data: { object },
          });
          return api
            .post('/api/v1/payments/webhooks/stripe')
            .set('Content-Type', 'application/json')
            .set(
              'stripe-signature',
              stripe.webhooks.generateTestHeaderString({ payload, secret: webhookSecret }),
            )
            .send(payload);
        };
        const setGatewayState = async (state: 'open' | 'expired' | 'paid') => {
          const control = await fetch(
            'http://127.0.0.1:' + stripePort + '/__test/sessions/' + session.id + '/' + state,
            {
              method: 'POST',
              headers: { 'x-mock-slug': 'stripe' },
            },
          );
          expect(control.status).toBe(200);
        };
        if (settlement === 'partial') {
          await setGatewayState('open');
          // Lost create response after Stripe accepted the mutation. The customer may return on another device.
          await db.payment.update({
            where: { id: paymentId },
            data: {
              providerPaymentId: null,
              checkoutUrl: null,
              checkoutExpiresAt: null,
              requiresReconciliation: true,
            },
          });
          expect(
            packagePaymentStatusSchema.parse((await status()).body.data).paymentReviewRequired,
          ).toBe(true);
          await webhook(session).expect(409);
          await expect(app.get(PaymentsService).reconcile(paymentId)).rejects.toMatchObject({
            code: 'PAYMENT_PENDING',
          });
          const resumed = checkoutResponseSchema.parse((await checkout().expect(201)).body.data);
          expect(resumed).toMatchObject({ paymentId, redirectUrl: session.url });
          expect(
            (await db.payment.findUniqueOrThrow({ where: { id: paymentId } }))
              .requiresReconciliation,
          ).toBe(false);
          await setGatewayState('paid');
        } else {
          await setGatewayState('expired');
          await app.get(PaymentsService).reconcile(paymentId);
          expect(packagePaymentStatusSchema.parse((await status()).body.data)).toMatchObject({
            paymentStatus: 'PAYMENT_FAILED',
            paidAmount: 0,
          });
          await setGatewayState('paid');
        }
        await webhook({ ...session, amount_total: 10 }).expect(409);
        await webhook({ ...session, metadata: { bookingId: id, paymentId } }).expect(409);
        await api
          .post('/api/v1/payments/webhooks/stripe')
          .set('Content-Type', 'application/json')
          .send({ data: { object: session } })
          .expect(401);
        await webhook({
          ...session,
          metadata: { ...session.metadata, merchantAccountId: 'acct_other' },
        }).expect(409);
        expect(packagePaymentStatusSchema.parse((await status()).body.data).paidAmount).toBe(0);
        config.set('TBO_PACKAGE_PAYMENTS_ENABLED', false);
        try {
          await checkout().expect(503);
          if (settlement === 'partial') {
            await app.get(PaymentsService).reconcile(paymentId);
            expect((await webhook(session).expect(200)).body.data.duplicate).toBe(false);
            expect((await webhook(session).expect(200)).body.data.duplicate).toBe(true);
          } else {
            // The signed, independently verified success may arrive after an earlier failure.
            await webhook(session).expect(200);
            await app.get(PaymentsService).reconcile(paymentId);
          }
        } finally {
          config.set('TBO_PACKAGE_PAYMENTS_ENABLED', true);
        }
        expect(packagePaymentStatusSchema.parse((await status()).body.data)).toEqual({
          paymentStatus: 'PAYMENT_SUCCEEDED',
          checkoutStarted: true,
          paymentReviewRequired: false,
          paidAmount: 110000,
          refundedAmount: 0,
          currency: 'GBP',
          refundReviewRequired: false,
        });
        expect(
          await db.outboxEvent.count({ where: { aggregateId: id, kind: 'PACKAGE_PAYMENT_EMAIL' } }),
        ).toBe(1);
        expect(
          await db.outboxEvent.count({
            where: { aggregateId: id, kind: { in: ['BOOKING_FULFILLMENT', 'FLIGHT_FULFILLMENT'] } },
          }),
        ).toBe(0);
        await deliverEmail(
          () => notifications.sendPackage(id),
          'package-payment-email:' + paymentId,
          contactEmail,
          'Staging · Your package holiday payment receipt',
          url,
        );
        const approval = {
          confirmationReference,
          supplierSettlementReference: 'agency-settlement-' + id,
          currency: 'GBP',
          amount: refundAmount,
          verifiedSupplierSettlement: true,
        };
        const refund = (who = operator, body: object = approval) =>
          api
            .put(adminPath + '/' + id + '/refund')
            .set('Authorization', who)
            .send(body);
        await refund(authorization).expect(403);
        await refund(operator, { ...approval, confirmationReference: 'different' }).expect(409);
        await refund(operator, { ...approval, verifiedSupplierSettlement: false }).expect(400);
        await refund(operator, { ...approval, amount: 110001 }).expect(409);
        await Promise.all([refund().expect(200), refund().expect(200)]);
        await refund(operator, { ...approval, supplierSettlementReference: 'different' }).expect(
          409,
        );
        const rows = await db.refund.findMany({ where: { packageOfferId: id } });
        expect(rows).toHaveLength(1);
        const refundId = rows[0]!.id;
        expect(
          await db.outboxEvent.count({
            where: { aggregateId: refundId, kind: 'REFUND_PROCESSING' },
          }),
        ).toBe(1);
        await app.get(PaymentsService).processRefund(refundId);
        await app.get(PaymentsService).processRefund(refundId);
        expect(packagePaymentStatusSchema.parse((await status()).body.data)).toMatchObject({
          paymentStatus: 'REFUNDED',
          paidAmount: 110000,
          refundedAmount: refundAmount,
          refundReviewRequired: false,
        });
        await deliverEmail(
          () => notifications.sendPackage(id, refundId),
          'package-refund-email:' + refundId,
          contactEmail,
          'Staging · Your package holiday refund has completed',
          url,
        );
      },
    );

    it.skipIf(!airUrl)(
      'shops, pays, holds and tickets a flight through the API and simulated HTTP providers',
      async () => {
        const api = request(app.getHttpServer());
        const criteria = {
          origin: 'LHR',
          destination: 'EDI',
          departureDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
          adults: 1,
          children: 0,
          infants: 0,
          cabinClass: 'economy',
          currency: 'GBP',
        };
        const search = await api.post('/api/v1/flights/search').send(criteria).expect(200);
        const [offer] = flightSearchResponseSchema.parse(search.body.data).offers;
        expect(offer?.segments[0]?.[0]).toMatchObject({ origin: 'LHR', destination: 'EDI' });
        expect(offer?.price.totalAmount).toBe(13000);
        expect(search.text).not.toMatch(/TraceId|ResultIndex|TokenId|OfferedFare/i);
        await api.post('/api/v1/flights/recheck').send({ offerId: offer!.offerId }).expect(401);
        const review = await api
          .post('/api/v1/flights/recheck')
          .set('Authorization', authorization)
          .send({ offerId: offer!.offerId })
          .expect(201);
        const quote = flightQuoteResponseSchema.parse(review.body.data);
        expect(quote.bookingAvailable).toBe(true);
        expect(quote.fareRules.join(' ')).toContain('non-refundable');
        expect(quote.services[0]).toMatchObject({ description: 'Vegetarian meal' });
        const selected = await api
          .post('/api/v1/flights/recheck')
          .set('Authorization', authorization)
          .send({
            offerId: offer!.offerId,
            selections: [{ optionId: quote.services[0]!.id, passengerIndex: 0 }],
          })
          .expect(201);
        const accepted = flightQuoteResponseSchema.parse(selected.body.data);
        expect(accepted.services[0]?.selectedPassengers).toEqual([0]);
        const intent = {
          quoteId: accepted.quoteId,
          idempotencyKey: randomUUID(),
          acceptedTerms: true,
          travellers: [
            {
              type: 'adult',
              firstName: 'Test',
              lastName: 'Traveller',
              gender: 'female',
              nationality: 'GB',
              dateOfBirth: '1992-10-10',
              title: 'Ms',
            },
          ],
          contact: {
            email: 'flight@example.test',
            phone: '7700900000',
            dialCode: '+44',
            address: '1 Test Way',
            city: 'London',
            countryCode: 'GB',
            countryName: 'United Kingdom',
          },
        };
        await api
          .post('/api/v1/flights/bookings')
          .set('Authorization', operator)
          .send(intent)
          .expect(404);
        const created = await api
          .post('/api/v1/flights/bookings')
          .set('Authorization', authorization)
          .send(intent)
          .expect(201);
        const { id } = flightBookingResponseSchema.parse(created.body.data);
        const checkoutRequest = { bookingId: id, idempotencyKey: randomUUID() };
        const postCheckout = () =>
          api
            .post('/api/v1/payments/flights/checkout')
            .set('Authorization', authorization)
            .send(checkoutRequest)
            .expect(201);
        const [first, replay] = await Promise.all([postCheckout(), postCheckout()]);
        const { paymentId } = checkoutResponseSchema.parse(first.body.data);
        expect(checkoutResponseSchema.parse(replay.body.data).paymentId).toBe(paymentId);
        const payment = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
        const quoteDeadline = new Date(accepted.expiresAt);
        expect(payment).toMatchObject({
          bookingId: null,
          flightBookingId: id,
          amount: 13000,
          checkoutExpiresAt: quoteDeadline,
        });
        expect(
          await db.outboxEvent.findFirstOrThrow({
            where: { kind: 'FLIGHT_CHECKOUT_EXPIRY', aggregateId: paymentId },
          }),
        ).toMatchObject({ availableAt: quoteDeadline });
        await expect(
          app.get(PaymentsService).expireFlightCheckout(paymentId),
        ).rejects.toMatchObject({
          code: 'QUOTE_STILL_VALID',
        });
        await settleIndividualOrder(payment.providerPaymentId!);
        await deliverEmail(
          () => notifications.sendFlight(id, 'receipt'),
          'flight-receipt:' + id,
          'flight@example.test',
          'Staging · Your flight payment receipt',
          'We received your payment.',
        );
        const fulfillment = app.get(FlightFulfillmentService);
        await Promise.all([fulfillment.fulfill(id), fulfillment.fulfill(id)]);
        expect(await db.flightBooking.findUniqueOrThrow({ where: { id } })).toMatchObject({
          status: 'HELD',
        });
        await fulfillment.fulfill(id);
        await fulfillment.fulfill(id);
        const trip = await api
          .get('/api/v1/flights/bookings/' + id)
          .set('Authorization', authorization)
          .expect(200);
        expect(flightBookingResponseSchema.parse(trip.body.data)).toMatchObject({
          status: 'TICKETED',
          paymentStatus: 'PAYMENT_SUCCEEDED',
        });
        await api
          .get('/api/v1/flights/bookings/' + id)
          .set('Authorization', operator)
          .expect(404);
        expect(
          await db.outboxEvent.count({ where: { aggregateId: id, kind: 'FLIGHT_TICKET_EMAIL' } }),
        ).toBe(1);
        const base = '/api/v1/flights/bookings/' + id;
        const admin = '/api/v1/admin/flights/' + id;
        const ticket = await api
          .get(base + '/document?type=ticket')
          .set('Authorization', authorization)
          .expect(200);
        expect(ticket.headers['cache-control']).toBe('private, no-store');
        expect(ticket.text).toContain('0011234567890');
        await manageBookingRequest('flight', id);
        await deliverEmail(
          () => notifications.sendFlight(id, 'ticket'),
          'flight-ticket:' + id,
          'flight@example.test',
          'Staging · Your flight is ticketed',
          'Reservation code: ' + trip.body.data.pnr,
        );
        await api
          .get(base + '/document?type=ticket')
          .set('Authorization', operator)
          .expect(404);
        await api
          .post(base + '/cancel')
          .set('Authorization', authorization)
          .send({})
          .expect(201);
        await api
          .post(admin + '/supplier-refund-quote')
          .set('Authorization', authorization)
          .expect(403);
        const credit = await api
          .post(admin + '/supplier-refund-quote')
          .set('Authorization', operator)
          .expect(201);
        expect(credit.body.data).toMatchObject({ creditAmount: 10000, currency: 'GBP' });
        const fee = 3000;
        await api
          .post(admin + '/cancellation-quote')
          .set('Authorization', operator)
          .send({
            penaltyAmount: fee,
            currency: 'GBP',
            supplierRefundQuoteId: credit.body.data.id,
            supplierReference: 'fixture-case',
            expiresAt: new Date(Date.now() + 600000).toISOString(),
          })
          .expect(201);
        const cancellation = await db.flightCancellation.findUniqueOrThrow({
          where: { bookingId: id },
        });
        await api
          .post(base + '/cancel')
          .set('Authorization', authorization)
          .send({ quoteId: cancellation.quoteId, acceptedPenaltyAmount: fee })
          .expect(201);
        await Promise.all([
          app.get(FlightCancellationsService).submitRefund(id),
          app.get(FlightCancellationsService).submitRefund(id),
        ]);
        expect(await db.refund.count({ where: { flightBookingId: id } })).toBe(0);
        await api
          .post(admin + '/cancellation-claim')
          .set('Authorization', operator)
          .expect(201);
        await api
          .post(admin + '/cancellation-confirm')
          .set('Authorization', operator)
          .send({
            quoteId: cancellation.quoteId,
            pnr: trip.body.data.pnr,
            currency: 'GBP',
            penaltyAmount: fee,
            supplierReference: 'fixture-final-credit',
            supplierCreditAmount: 10000,
          })
          .expect(201);
        const refund = await db.refund.findFirstOrThrow({ where: { flightBookingId: id } });
        await deliverEmail(
          () => notifications.sendFlight(id, 'cancellation'),
          'flight-cancellation:' + id,
          'flight@example.test',
          'Staging · Your flight booking has been cancelled',
          'Cancellation charge:',
        );
        await app.get(PaymentsService).processRefund(refund.id);
        await deliverEmail(
          () => notifications.sendFlight(id, 'refund', refund.id),
          'flight-refund:' + refund.id,
          'flight@example.test',
          'Staging · Your flight refund has completed',
          '100.00',
        );
        const final = await api.get(base).set('Authorization', authorization).expect(200);
        expect(flightBookingResponseSchema.parse(final.body.data)).toMatchObject({
          status: 'CANCELLED',
          paymentStatus: 'REFUNDED',
          refundedAmount: 10000,
          ticketAvailable: false,
        });
        await api
          .get(base + '/document?type=ticket')
          .set('Authorization', authorization)
          .expect(409);
      },
    );

    it.skipIf(!airUrl)(
      'rechecks the selected Dubai room and return itinerary together for the signed-in traveller',
      async () => {
        const api = request(app.getHttpServer());
        const day = (offset: number) =>
          new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
        const checkIn = day(40),
          checkOut = day(42);
        const hotel = await api
          .get('/api/v1/hotels/search')
          .query({
            destination: 'Dubai',
            hotelId: '100',
            checkIn,
            checkOut,
            nationality: 'GB',
            rooms: JSON.stringify([{ adults: 1, childrenAges: [] }]),
            currency: 'GBP',
          })
          .expect(200);
        const rate = hotelSearchResponseSchema.parse(hotel.body.data).hotels[0]!.rates[0]!;
        async function flightOffer(returnDate: string) {
          const flights = await api
            .post('/api/v1/flights/search')
            .send({
              origin: 'LHR',
              destination: 'DXB',
              departureDate: checkIn,
              returnDate,
              adults: 1,
              children: 0,
              infants: 0,
              cabinClass: 'economy',
              currency: 'GBP',
            })
            .expect(200);
          return flightSearchResponseSchema.parse(flights.body.data).offers[0]!;
        }
        const offer = await flightOffer(checkOut);
        const inputs = { rateId: rate.rateId, offerId: offer.offerId };
        const endpoint = '/api/v1/holidays/review';
        await api.post(endpoint).send(inputs).expect(401);
        const reviewed = await api
          .post(endpoint)
          .set('Authorization', authorization)
          .send(inputs)
          .expect(200);
        const combined = holidayReviewSchema.parse(reviewed.body.data);
        expect(combined.hotel.price).toEqual(rate.price);
        expect(combined.flight.price).toEqual(offer.price);
        expect(combined).toMatchObject({ currency: 'GBP', totalAmount: 25000 });
        expect(combined.totalAmount).toBe(rate.price.totalAmount + offer.price.totalAmount);
        expect(reviewed.headers['cache-control']).toBe('private, no-store');
        expect(reviewed.text).not.toMatch(/BookingCode|ResultIndex|TokenId|TraceId/i);
        const customer = await db.user.findUniqueOrThrow({ where: { clerkId } });
        expect(
          await db.priceQuote.findUniqueOrThrow({ where: { id: combined.hotel.id } }),
        ).toMatchObject({ userId: customer.id, consumedAt: null });
        expect(
          await db.flightQuote.findUniqueOrThrow({ where: { id: combined.flight.quoteId } }),
        ).toMatchObject({ userId: customer.id, consumedAt: null });
        const wrongDate = await flightOffer(day(43));
        const bag = combined.flight.services.find(
          (extra) => extra.category === 'baggage' && extra.origin === 'LHR',
        );
        expect(bag).toMatchObject({ description: '5 kg baggage', amount: 750, currency: 'GBP' });
        const selections = [{ optionId: bag!.id!, passengerIndex: 0 }];
        const withBag = await api
          .post(endpoint)
          .set('Authorization', authorization)
          .send({ ...inputs, selections })
          .expect(200);
        const repriced = holidayReviewSchema.parse(withBag.body.data);
        expect(repriced.hotel.id).not.toBe(combined.hotel.id);
        expect(repriced.flight.quoteId).not.toBe(combined.flight.quoteId);
        expect(repriced.flight.services).toContainEqual({ ...bag, selectedPassengers: [0] });
        expect(repriced.totalAmount).toBe(combined.totalAmount + 750);
        const stale = await api
          .post(endpoint)
          .set('Authorization', authorization)
          .send({ ...inputs, offerId: wrongDate.offerId, selections })
          .expect(409);
        expect(stale.body.code).toBe('FLIGHT_SERVICE_UNAVAILABLE');
        await api
          .post(endpoint)
          .set('Authorization', authorization)
          .send({ ...inputs, selections: [...selections, ...selections] })
          .expect(400);
        const rejected = await api
          .post(endpoint)
          .set('Authorization', authorization)
          .send({
            ...inputs,
            offerId: wrongDate.offerId,
          })
          .expect(409);
        expect(rejected.body.code).toBe('HOLIDAY_ITINERARY_MISMATCH');
      },
    );

    const journeys = directPaypal
      ? [{ mode: 'Limit', scenario: 'standard', offset: 30 }]
      : [
          { mode: 'Limit', scenario: 'standard', offset: 30 },
          { mode: 'NewCard', scenario: 'standard', offset: 35 },
          { mode: 'SavedCard', scenario: 'standard', offset: 40 },
          { mode: 'NewCard', scenario: 'agency card rejected', offset: 45 },
          { mode: 'SavedCard', scenario: 'lost Book response', offset: 50 },
        ];
    it.each(journeys)(
      'hotel $mode books a verified payment or refunds a known failure ($scenario)',
      async ({ mode, scenario, offset }) => {
        const reject = scenario === 'agency card rejected';
        const lost = scenario === 'lost Book response';
        const config = app.get(ConfigService);
        config.set('TBO_HOTEL_PAYMENT_MODE', mode);
        config.set('TBO_ISSUING_CARD_ID', 'ic_fixture');
        config.set('TBO_ISSUING_SECRET_KEY', 'rk_test_issuer');
        config.set('TBO_SAVED_CARD_VERIFIED', mode === 'SavedCard');
        rejectExpansion = reject;
        hotelDispatches = 0;
        issuerReads.length = 0;
        const api = request(app.getHttpServer());
        const date = (days: number) =>
          new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
        const search = await api
          .get('/api/v1/hotels/search')
          .query({
            destination: 'Dubai',
            hotelId: lost ? '102' : '100',
            checkIn: date(offset),
            checkOut: date(offset + 2),
            nationality: 'GB',
            rooms: JSON.stringify([{ adults: 1, childrenAges: [] }]),
            currency: 'GBP',
          })
          .expect(200);
        const [rate] = hotelSearchResponseSchema.parse(search.body.data).hotels[0]!.rates;
        expect(rate?.price.totalAmount).toBe(12000);
        expect(search.text).not.toContain('BookingCode');
        await api.post('/api/v1/hotels/recheck').send({ rateId: rate!.rateId }).expect(401);
        const recheck = await api
          .post('/api/v1/hotels/recheck')
          .set('Authorization', authorization)
          .send({ rateId: rate!.rateId })
          .expect(201);
        const quote = quoteResponseSchema.parse(recheck.body.data);
        expect(recheck.text).not.toMatch(/funding|sourceScope|ic_fixture|PaymentInfo/);
        const stored = await db.priceQuote.findUniqueOrThrow({ where: { id: quote.id } });
        expect(stored.supplierMetadata).toMatchObject({
          funding: {
            method:
              mode === 'Limit' ? 'credit' : mode === 'NewCard' ? 'virtual-card' : 'stored-card',
            currency: 'GBP',
            amount: 11000,
            feeAmount: 0,
          },
        });
        expect(JSON.stringify(stored.supplierMetadata)).not.toMatch(
          /ic_fixture|rk_test_|address|cvc|cardholder/i,
        );
        expect(issuerReads).toEqual(mode === 'Limit' ? [] : [[]]);
        const intent = await api
          .post('/api/v1/bookings')
          .set('Authorization', authorization)
          .send({ quoteId: quote.id, idempotencyKey: randomUUID() })
          .expect(201);
        const { id } = bookingResponseSchema.parse(intent.body.data);
        await api
          .patch(`/api/v1/bookings/${id}/guests`)
          .set('Authorization', authorization)
          .send({
            specialRequest: 'Quiet room',
            contactEmail: 'guest@example.test',
            contactPhone: '+441234567890',
            guests: [
              {
                title: 'Ms',
                firstName: 'Test',
                lastName: 'Traveller',
                type: 'ADULT',
                leadGuest: true,
                roomIndex: 0,
              },
            ],
          })
          .expect(200);
        const idempotencyKey = randomUUID();
        const checkoutRequest = (extra = {}) =>
          api
            .post('/api/v1/payments/checkout')
            .set('Authorization', authorization)
            .send({ bookingId: id, idempotencyKey, ...extra });
        await checkoutRequest({
          PaymentMode: 'NewCard',
          PaymentInfo: { CardNumber: 'forbidden' },
        }).expect(400);
        if (directPaypal) {
          const methods = await api
            .get('/api/v1/payments/methods/' + id)
            .set('Authorization', authorization)
            .expect(200);
          expect(methods.body.data).toMatchObject({ checkoutAvailable: false, methods: [] });
          await checkoutRequest().expect(503);
          expect(await db.payment.count({ where: { bookingId: id } })).toBe(0);
          return;
        }
        config.set('TBO_HOTEL_PAYMENT_MODE', mode === 'Limit' ? 'NewCard' : 'Limit');
        const changed = await checkoutRequest().expect(409);
        expect(changed.body.code).toBe('SUPPLIER_ENVIRONMENT_MISMATCH');
        expect(await db.payment.count({ where: { bookingId: id } })).toBe(0);
        config.set('TBO_HOTEL_PAYMENT_MODE', mode);
        const checkout = await checkoutRequest().expect(201);
        const { paymentId } = checkoutResponseSchema.parse(checkout.body.data);
        const payment = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
        if (mode === 'Limit') {
          const gatewayState = async (state: 'open' | 'paid') => {
            const control = await fetch(
              'http://127.0.0.1:' +
                stripePort +
                '/__test/sessions/' +
                payment.providerPaymentId +
                '/' +
                state,
              { method: 'POST', headers: { 'x-mock-slug': 'stripe' } },
            );
            expect(control.status).toBe(200);
          };
          // Simulate Stripe accepting a session when the response never reached our database.
          await gatewayState('open');
          await db.payment.update({
            where: { id: paymentId },
            data: {
              providerPaymentId: null,
              checkoutUrl: null,
              checkoutExpiresAt: null,
              requiresReconciliation: true,
            },
          });
          await expect(app.get(PaymentsService).reconcile(paymentId)).rejects.toMatchObject({
            code: 'PAYMENT_PENDING',
          });
          const resumed = checkoutResponseSchema.parse(
            (await checkoutRequest().expect(201)).body.data,
          );
          expect(resumed).toMatchObject({ paymentId, redirectUrl: checkout.body.data.redirectUrl });
          expect(await db.payment.count({ where: { bookingId: id } })).toBe(1);
          await gatewayState('paid');
        }
        await settleIndividualOrder(payment.providerPaymentId!);
        await deliverEmail(
          () => notifications.sendPaymentReceipt(id),
          'payment-receipt:' + id,
          'guest@example.test',
          'Staging · Your hotel payment receipt',
          'Payment received.',
        );
        const work = await db.outboxEvent.findUniqueOrThrow({
          where: { dedupeKey: `booking-fulfillment:${id}` },
        });
        expect(work.kind).toBe('BOOKING_FULFILLMENT');
        // Consume the durable job deterministically without running background workers on unrelated test rows.
        const fulfill = () => app.get(BookingFulfillmentService).fulfill(work.aggregateId);
        await Promise.all([fulfill(), fulfill()]);
        expect(issuerReads).toEqual(
          mode === 'Limit' ? [] : [[], [], mode === 'SavedCard' ? ['cvc'] : ['number', 'cvc']],
        );
        config.set('TBO_HOTEL_PAYMENT_MODE', 'Limit');
        expect(hotelDispatches).toBe(reject ? 0 : 1);
        if (reject) {
          expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
            bookingStatus: 'BOOKING_FAILED',
            paymentStatus: 'REFUND_PENDING',
            failureCode: 'SUPPLIER_FUNDING_UNAVAILABLE',
          });
          const refunds = await db.refund.findMany({ where: { bookingId: id } });
          expect(refunds).toMatchObject([{ paymentId, amount: 12000, currency: 'GBP' }]);
          await app.get(PaymentsService).processRefund(refunds[0]!.id);
          expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
            paymentStatus: 'REFUNDED',
          });
          return;
        }
        if (lost) {
          expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({
            bookingStatus: 'RECONCILIATION_REQUIRED',
            paymentStatus: 'PAYMENT_SUCCEEDED',
            failureCode: 'SUPPLIER_OUTCOME_UNKNOWN',
          });
          expect(await db.refund.count({ where: { bookingId: id } })).toBe(0);
          await fulfill();
          await expect(app.get(BookingFulfillmentService).reconcile(id)).rejects.toMatchObject({
            code: 'SUPPLIER_BOOKING_PENDING',
          });
          // Make the persisted dispatch old enough for recovery, after the API switched back to credit.
          await db.booking.update({
            where: { id },
            data: { supplierAttemptedAt: new Date(Date.now() - 6 * 60_000) },
          });
          await app.get(BookingFulfillmentService).reconcile(id);
          expect(hotelDispatches).toBe(1);
          expect(issuerReads).toEqual([[], [], ['cvc']]);
        }
        const trip = await api
          .get(`/api/v1/bookings/${id}`)
          .set('Authorization', authorization)
          .expect(200);
        expect(trip.text).not.toMatch(
          /checkoutUrl|providerPaymentId|PaymentInfo|CvvNumber|CardNumber|ic_fixture|sourceScope/,
        );
        expect(bookingResponseSchema.parse(trip.body.data)).toMatchObject({
          specialRequest: 'Quiet room',
          id,
          bookingStatus: 'BOOKING_CONFIRMED',
          paymentStatus: 'PAYMENT_SUCCEEDED',
          price: { currency: 'GBP', totalAmount: 12000 },
          averagePerTraveller: 12000,
          voucherAvailable: true,
        });
        const voucher = await api
          .get(`/api/v1/bookings/${id}/document?type=voucher`)
          .set('Authorization', authorization)
          .expect(200);
        expect(voucher.text).toContain(lost ? 'Fixture Harbour' : 'Fixture Courtyard');
        await manageBookingRequest('hotel', id);
        await deliverEmail(
          () => notifications.sendBookingConfirmation(id),
          'confirmation:' + id,
          'guest@example.test',
          'Staging · Your hotel booking is confirmed',
          'Confirmation number: TBO-',
        );
        expect(voucher.text).toContain('Best Holidays');
        expect(voucher.text).toContain('TBO-');
        expect(voucher.headers['cache-control']).toBe('private, no-store');
        await api
          .get(`/api/v1/bookings/${id}/document?type=voucher`)
          .set('Authorization', operator)
          .expect(404);

        await api
          .post(`/api/v1/bookings/${id}/cancel`)
          .set('Authorization', authorization)
          .send({})
          .expect(201);
        const quoteCancellation = (session: string) =>
          api
            .post(`/api/v1/admin/bookings/${id}/cancellation-quote`)
            .set('Authorization', session)
            .send({
              currency: 'GBP',
              penaltyAmount: 2000,
              expiresAt: new Date(Date.now() + 600000).toISOString(),
              supplierReference: 'fixture-penalty',
            });
        await quoteCancellation(authorization).expect(403);
        await quoteCancellation(operator).expect(201);
        await api
          .post(`/api/v1/bookings/${id}/cancel`)
          .set('Authorization', authorization)
          .send({ acceptedPenaltyAmount: 2000 })
          .expect(201);
        const cancellation = await db.outboxEvent.findUniqueOrThrow({
          where: { dedupeKey: `cancel:${id}` },
        });
        await app.get(BookingCancellationService).process(cancellation.aggregateId);
        await deliverEmail(
          () => notifications.sendCancellation(id),
          'cancellation:' + id,
          'guest@example.test',
          'Staging · Your hotel booking is cancelled',
          'Any refund is processed separately',
        );
        const refund = await db.refund.findFirstOrThrow({ where: { bookingId: id } });
        const refundWork = await db.outboxEvent.findUniqueOrThrow({
          where: { dedupeKey: `refund:${refund.id}` },
        });
        await app.get(PaymentsService).processRefund(refundWork.aggregateId);
        await deliverEmail(
          () => notifications.sendRefundStatus(id, refund.id),
          'refund:' + refund.id,
          'guest@example.test',
          'Staging · Your hotel refund has completed',
          '100.00',
        );
        const cancelled = await api
          .get(`/api/v1/bookings/${id}`)
          .set('Authorization', authorization)
          .expect(200);
        expect(bookingResponseSchema.parse(cancelled.body.data)).toMatchObject({
          paymentStatus: 'REFUNDED',
          bookingStatus: 'BOOKING_CANCELLED',
          refundedAmount: 10000,
          voucherAvailable: false,
          price: { totalAmount: 12000 },
          refunds: [{ amount: 10000, currency: 'GBP', status: 'SUCCEEDED' }],
        });
        await api
          .get(`/api/v1/bookings/${id}/document?type=voucher`)
          .set('Authorization', authorization)
          .expect(409);
        const receipt = await api
          .get(`/api/v1/bookings/${id}/document?type=receipt`)
          .set('Authorization', authorization)
          .expect(200);
        expect(receipt.text).toContain('£100.00');
        expect(receipt.text).toContain('£120.00');
      },
    );
  },
);
