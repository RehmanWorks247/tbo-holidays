// Test-only composition. Nothing in the production applications imports this module.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { checkoutInbox } from './checkout-inbox.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const apiDir = join(root, 'apps/api');
const webDir = join(root, 'apps/web');
const apiRequire = createRequire(join(apiDir, 'package.json'));
const load = (path) => apiRequire('./dist/' + path);
const subprocessEnvironment = Object.fromEntries(
  [
    'PATH',
    'HOME',
    'USERPROFILE',
    'SystemRoot',
    'TMP',
    'TEMP',
    'TMPDIR',
    'LANG',
    'XDG_CONFIG_HOME',
    'DOCKER_HOST',
    'DOCKER_CONTEXT',
    'DOCKER_CONFIG',
    'DOCKER_CERT_PATH',
    'DOCKER_TLS_VERIFY',
  ].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
);
const docker = (args, options = {}) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    env: subprocessEnvironment,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();

async function waitFor(check, description, milliseconds = 45_000) {
  const until = Date.now() + milliseconds;
  do {
    if (await check()) return;
    await sleep(300);
  } while (Date.now() < until);
  throw new Error(description);
}

async function availablePort(port, host) {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once('error', reject).listen(port, host, resolve));
  const bound = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  return bound;
}

function startChild(cleanups, command, args, options) {
  const child = spawn(command, args, options);
  const closed = new Promise((resolve) => {
    child.once('error', resolve);
    child.once('close', resolve);
  });
  cleanups.push(async () => {
    if (child.exitCode !== null || child.signalCode || !child.pid) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    try {
      await closed;
    } finally {
      clearTimeout(timer);
    }
  });
  return child;
}

async function simulate(cleanups, name) {
  const child = startChild(
    cleanups,
    'postman',
    [
      'simulation',
      'run',
      `postman/simulations/${name}.sim.yaml`,
      '--port',
      'auto',
      '--output',
      'ndjson',
      '--no-history',
    ],
    { cwd: root, env: subprocessEnvironment, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Provider simulation did not start')), 30000);
    const fail = () => {
      clearTimeout(timer);
      reject(new Error('Provider simulation exited'));
    };
    child.once('error', fail);
    child.once('close', fail);
    createInterface({ input: child.stdout }).on('line', (line) => {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        return;
      }
      if (entry.event === 'listening' && Number.isInteger(entry.port) && entry.port > 0) {
        clearTimeout(timer);
        resolve(entry.port);
      }
    });
  });
}

async function startData(cleanups) {
  const suffix = randomBytes(7).toString('hex');
  const password = randomBytes(24).toString('hex');
  function start(name, port, args, env) {
    const id = docker(
      [
        'run',
        '--rm',
        '-d',
        '--name',
        `omra-checkout-${suffix}-${name}`,
        '-p',
        `127.0.0.1::${port}`,
        ...args,
      ],
      { env },
    );
    assert.match(id, /^[a-f0-9]{64}$/);
    cleanups.push(() => docker(['stop', '-t', '1', id]));
    const bound = docker(['port', id, `${port}/tcp`]);
    assert.match(bound, /^127\.0\.0\.1:\d+$/);
    return { id, bound };
  }
  const pg = start(
    'postgres',
    5432,
    ['-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=hotel_checkout_test', 'postgres:17-alpine'],
    { ...subprocessEnvironment, POSTGRES_PASSWORD: password },
  );
  const redis = start('redis', 6379, ['redis:7-alpine'], subprocessEnvironment);
  const mailbox = start(
    'mailpit',
    8025,
    ['-p', '127.0.0.1::1025', 'axllent/mailpit:v1.27.9'],
    subprocessEnvironment,
  );
  const smtp = docker(['port', mailbox.id, '1025/tcp']);
  await waitFor(() => {
    try {
      docker(['exec', pg.id, 'pg_isready', '-U', 'postgres']);
      return true;
    } catch {
      return false;
    }
  }, 'Disposable PostgreSQL did not become ready');
  const dbUrl = `postgresql://postgres:${password}@${pg.bound}/hotel_checkout_test`;
  execFileSync(
    process.execPath,
    [join(apiDir, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
    {
      cwd: apiDir,
      env: { ...subprocessEnvironment, DATABASE_URL: dbUrl },
      stdio: 'ignore',
      timeout: 60000,
    },
  );
  return {
    dbUrl,
    redisUrl: `redis://${redis.bound}`,
    inbox: { smtp, http: 'http://' + mailbox.bound },
  };
}

async function startWeb(cleanups, webPort, apiUrl) {
  const output = join(root, 'test-results');
  await mkdir(output, { recursive: true });
  const project = await mkdtemp(join(output, 'checkout-app-'));
  cleanups.push(() => rm(project, { recursive: true, force: true }));
  for (const name of [
    'src',
    'public',
    'next.config.ts',
    'tsconfig.json',
    'postcss.config.mjs',
    'package.json',
  ]) {
    await cp(join(webDir, name), join(project, name), { recursive: true });
  }
  // This build is always deleted. Avoid writing hundreds of MB of single-use webpack cache.
  await appendFile(
    join(project, 'next.config.ts'),
    '\nconfig.webpack = (options) => ({ ...options, cache: false });\n',
  );
  await symlink(join(webDir, 'node_modules'), join(project, 'node_modules'), 'dir');
  const web = `http://localhost:${webPort}`;
  const nextCli = join(webDir, 'node_modules/next/dist/bin/next');
  const options = {
    cwd: project,
    env: {
      ...subprocessEnvironment,
      CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
      NEXT_PUBLIC_CLERK_SIGN_IN_URL: '/sign-in',
      NEXT_PUBLIC_CLERK_SIGN_UP_URL: '/sign-up',
      NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT: 'staging',
      NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT: 'true',
      CUSTOMER_SUPPORT_EMAIL: 'travel-team@example.test',
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
      NEXT_OUTPUT_STANDALONE: 'false',
      CLERK_TELEMETRY_DISABLED: '1',
      API_INTERNAL_URL: apiUrl,
      NEXT_PUBLIC_API_URL: apiUrl,
      NEXT_PUBLIC_SITE_URL: web,
    },
    stdio: 'ignore',
  };
  const build = startChild(cleanups, process.execPath, [nextCli, 'build', project, '--webpack'], {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const stream of [build.stdout, build.stderr]) {
    createInterface({ input: stream }).on('line', (line) => {
      if (process.env.CHECKOUT_ACCEPTANCE_DIAGNOSTICS !== 'true') return;
      const issue = line.match(
        /ENOSPC|EACCES|Failed to compile|Type error|(?:src|app)\/[a-zA-Z0-9./_()-]+\.tsx?:[0-9]+|Compiled successfully|Generating static pages|Finished TypeScript/,
      );
      if (issue) console.log('Build: ' + issue[0]);
    });
  }
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => build.kill('SIGTERM'), 240000);
    build.once('error', () => {
      clearTimeout(timeout);
      reject(new Error('Next.js build failed to launch'));
    });
    build.once('exit', (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error('Isolated production build failed'));
    });
  });
  const next = startChild(
    cleanups,
    process.execPath,
    [nextCli, 'start', project, '-H', 'localhost', '-p', String(webPort)],
    options,
  );
  await waitFor(
    async () => {
      if (next.exitCode !== null) throw new Error('Isolated Next.js server exited');
      try {
        return (await fetch(web + '/robots.txt', { signal: AbortSignal.timeout(5000) })).ok;
      } catch {
        return false;
      }
    },
    'Isolated Next.js server did not become ready',
    90000,
  );
}

export async function checkoutServices(cleanups, onStage, webPort = 0, apiPort = 0) {
  [webPort, apiPort] = await Promise.all([
    availablePort(webPort, 'localhost'),
    availablePort(apiPort, '127.0.0.1'),
  ]);
  const directPaypal = process.env.TEST_CHECKOUT_GATEWAY === 'paypal';
  const web = `http://localhost:${webPort}`;
  const api = `http://localhost:${apiPort}/api/v1`;
  onStage('isolated provider simulations and disposable storage');
  const providers = await Promise.allSettled([
    simulate(cleanups, 'tbo-booking'),
    simulate(cleanups, 'stripe-checkout'),
    startData(cleanups),
    simulate(cleanups, 'tbo-air'),
    simulate(cleanups, 'resend'),
    directPaypal ? simulate(cleanups, 'paypal-checkout') : null,
  ]);
  const [tbo, stripePort, data, airPort, emailPort, paypalPort] = providers.map((result) => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
  onStage('isolated application and queue setup');
  const { Test } = apiRequire('@nestjs/testing');
  const { ConfigModule, ConfigService } = apiRequire('@nestjs/config');
  const { LoggerModule, PinoLogger } = apiRequire('nestjs-pino');
  const { validateEnvironment } = load('config/environment');
  const { loggingOptions } = load('config/logging');
  const Stripe = apiRequire('stripe');
  const secret = 'whsec_' + randomBytes(24).toString('hex');
  const sk = 'sk_test_browser_simulated';
  const merchant = 'acct_syntheticAgency';
  const results = join(root, 'test-results');
  await mkdir(results, { recursive: true });
  const evidenceDirectory = await mkdtemp(join(results, 'checkout-inbox-'));
  const inbox = checkoutInbox({ ...data.inbox, directory: evidenceDirectory });
  cleanups.push(() => inbox.archive());
  const returnUrls = new Map();
  const hotelEvents = [];
  const expansions = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === 'https://api.stripe.com') {
      // Agency card data never leaves this isolated simulation.
      assert.equal(url.pathname, '/v1/issuing/cards/ic_fixture');
      assert.ok(new Headers(init.headers).get('authorization') === 'Bearer rk_test_fixture');
      const fields = url.searchParams.getAll('expand[]');
      expansions.push(fields);
      return Response.json({
        id: 'ic_fixture',
        object: 'issuing.card',
        type: 'virtual',
        status: 'active',
        currency: 'gbp',
        livemode: false,
        exp_year: 2099,
        exp_month: 7,
        cardholder: {
          status: 'active',
          individual: { first_name: 'Fixture', last_name: 'Agency' },
          billing: {
            address: { line1: 'Synthetic', city: 'London', postal_code: 'Demo', country: 'GB' },
          },
        },
        ...(fields.includes('number') ? { number: '42'.repeat(8) } : {}),
        ...(fields.includes('cvc') ? { cvc: '0'.repeat(3) } : {}),
      });
    }
    if (
      url.origin === 'http://127.0.0.1:' + tbo &&
      ['/tbo/Book', '/tbo/BookingDetail', '/tbo/Cancel'].includes(url.pathname)
    ) {
      const body = JSON.parse(init.body);
      hotelEvents.push({
        operation: url.pathname.slice(5),
        mode: body.PaymentMode,
        net: body.TotalFare,
        quietRoom: body.SpecialRequest === 'Quiet room',
        fields: Object.keys(body.PaymentInfo ?? {}).sort(),
      });
    }
    if (url.origin === 'https://api-m.sandbox.paypal.com' && directPaypal) {
      const headers = new Headers(init.headers);
      headers.set('x-mock-slug', 'paypal');
      if (url.pathname === '/v2/checkout/orders' && init.method === 'POST') {
        const order = JSON.parse(init.body);
        const target = new URL(order.payment_source.paypal.experience_context.return_url);
        assert.equal(target.origin, web);
        returnUrls.set(order.purchase_units[0].custom_id, target.href);
      }
      return originalFetch('http://127.0.0.1:' + paypalPort + url.pathname, { ...init, headers });
    }
    if (url.hostname !== 'api.resend.com') return originalFetch(input, init);
    assert.equal(url.href, 'https://api.resend.com/emails');
    assert.equal(init.method, 'POST');
    const headers = new Headers(init.headers);
    headers.set('x-mock-slug', 'resend');
    const accepted = await originalFetch('http://127.0.0.1:' + emailPort + '/emails', {
      ...init,
      headers,
    });
    if (accepted.ok) await inbox.relay((await accepted.clone().json()).id, JSON.parse(init.body));
    return accepted;
  };
  cleanups.push(() => {
    globalThis.fetch = originalFetch;
  });
  const env = validateEnvironment({
    NODE_ENV: 'test',
    DATABASE_URL: data.dbUrl,
    REDIS_URL: data.redisUrl,
    WEB_ORIGIN: web,
    CLERK_AUTHORIZED_PARTIES: web,
    CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
    TBO_BASE_URL: 'https://supplier.example.test',
    TBO_SUPPLIER_ENVIRONMENT: 'staging',
    TBO_USERNAME: randomUUID(),
    TBO_PASSWORD: 'fixture',
    TBO_READS_ENABLED: 'true',
    TBO_AIR_READS_ENABLED: 'true',
    TBO_AIR_BOOKINGS_ENABLED: 'true',
    TBO_AIR_SERVER_IP: '192.0.2.1',
    TBO_AIR_USERNAME: randomUUID(),
    TBO_AIR_PASSWORD: 'synthetic',
    TBO_BOOKINGS_ENABLED: 'true',
    TBO_CANCELLATIONS_ENABLED: 'true',
    TBO_ISSUING_CARD_ID: 'ic_fixture',
    TBO_ISSUING_SECRET_KEY: 'rk_test_fixture',
    TBO_CATALOG_COUNTRIES: 'AE',
    TBO_PACKAGE_AGENCY_ID: 'browser-test-agency',
    TBO_PACKAGE_STRIPE_ACCOUNT_ID: merchant,
    TBO_PACKAGE_PAYMENTS_ENABLED: String(!directPaypal),
    EMAIL_PROVIDER: 'resend',
    EMAIL_FROM: 'travel@example.test',
    RESEND_API_KEY: 'synthetic-browser',
    RESEND_WEBHOOK_SECRET: 'whsec_' + randomBytes(32).toString('base64'),
    JOBS_ENABLED: 'true',
    PAYMENT_PROVIDER: directPaypal ? 'paypal' : 'stripe',
    PAYPAL_ENVIRONMENT: 'sandbox',
    PAYPAL_CLIENT_ID: 'fixture-id',
    PAYPAL_CLIENT_SECRET: 'fixture-secret',
    PAYPAL_MERCHANT_ID: 'fixture-merchant',
    PAYPAL_WEBHOOK_ID: 'fixture-webhook',
    STRIPE_SECRET_KEY: sk,
    STRIPE_WEBHOOK_SECRET: secret,
  });
  const testModule = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        skipProcessEnv: true,
        load: [() => ({ ...env, TBO_BASE_URL: `http://127.0.0.1:${tbo}/tbo` })],
      }),
      LoggerModule.forRoot({ pinoHttp: loggingOptions('silent') }),
      load('database/database.module').DatabaseModule,
      load('infrastructure/redis/redis.module').RedisModule,
      load('modules/auth/auth.module').AuthModule,
      load('modules/admin/admin.module').AdminModule,
      load('modules/users/users.module').UsersModule,
      load('modules/hotels/hotels.module').HotelsModule,
      load('jobs/jobs.module').JobsModule,
    ],
  }).compile();
  const app = testModule.createNestApplication({ logger: false, rawBody: true });
  cleanups.push(() => app.close());
  app.setGlobalPrefix('api/v1');
  app.enableCors({ origin: web, allowedHeaders: ['Content-Type', 'Authorization'] });
  app.useGlobalFilters(
    new (load('common/filters/api-exception.filter').ApiExceptionFilter)(
      await app.resolve(PinoLogger),
    ),
  );
  app.useGlobalInterceptors(
    new (load('common/interceptors/api-response.interceptor').ApiResponseInterceptor)(),
  );
  const stripe = new Stripe(sk, {
    host: '127.0.0.1',
    port: stripePort,
    protocol: 'http',
    maxNetworkRetries: 0,
    httpClient: Stripe.createFetchHttpClient(async (url, init) => {
      const target = new URL(url);
      assert.equal(target.origin, `http://127.0.0.1:${stripePort}`);
      if (target.pathname === '/v1/checkout/sessions' && init.method === 'POST') {
        const form = new URLSearchParams(init.body);
        const redirect = new URL(form.get('success_url'));
        assert.equal(redirect.origin, web);
        const account = form.get('metadata[merchantAccountId]');
        if (account) assert.equal(account, merchant);
        const bookingId = form.get('metadata[bookingId]');
        const paths = account
          ? ['/account/packages/' + bookingId]
          : ['/booking/' + bookingId, '/account/flights/' + bookingId];
        assert.ok(paths.includes(redirect.pathname));
        returnUrls.set(form.get('metadata[paymentId]'), redirect.href);
      }
      return fetch(url, {
        ...init,
        headers: { ...init.headers, 'x-mock-slug': 'stripe', 'x-test-checkout-state': 'open' },
      });
    }),
  });
  Object.defineProperty(
    app.get(load('modules/payments/providers/stripe-payment.provider').StripePaymentProvider),
    'client',
    { value: stripe },
  );
  // Send every Air operation to the isolated HTTP simulation before the API starts.
  const air = app.get(load('modules/tbo/tbo-air.client').TboAirClient);
  for (const [operation, endpoint] of Object.entries(air.endpoints)) {
    if (endpoint)
      air.endpoints[operation] = `http://127.0.0.1:${airPort}/air` + new URL(endpoint).pathname;
  }
  await app.listen(apiPort, '127.0.0.1');
  const webhookPath = '/api/v1/payments/webhooks/paypal';
  let webhookUrl = 'http://127.0.0.1:' + apiPort + webhookPath;
  const proof = randomBytes(32).toString('hex');
  if (directPaypal && process.env.CHECKOUT_CLOUDFLARE === 'true') {
    onStage('restricted Cloudflare test tunnel');
    const tunnel = startChild(
      cleanups,
      process.execPath,
      [join(root, 'scripts/paypal-webhook-tunnel.mjs')],
      {
        env: {
          ...subprocessEnvironment,
          CHECKOUT_TUNNEL_TEST_PORT: String(apiPort),
          CHECKOUT_TUNNEL_TEST_PROOF: proof,
        },
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );
    let origin;
    createInterface({ input: tunnel.stderr }).on('line', (line) => {
      origin ??= line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)?.[0];
    });
    await waitFor(
      async () => {
        if (tunnel.exitCode !== null) throw new Error('Test tunnel exited');
        if (!origin) return false;
        try {
          return (
            (
              await fetch(origin + webhookPath, {
                headers: { 'x-checkout-test-proof': proof },
                signal: AbortSignal.timeout(4000),
              })
            ).status === 405
          );
        } catch {
          return false;
        }
      },
      'Test tunnel did not become reachable',
      90000,
    );
    webhookUrl = origin + webhookPath;
  }
  const catalog = app.get(load('modules/tbo/tbo-catalog.service').TboCatalogService);
  onStage('supplier catalogue sync');
  await catalog.syncDestinations(['AE']);
  await catalog.syncCity('101');
  onStage('isolated Next.js server readiness');
  await startWeb(cleanups, webPort, api);
  const db = app.get(load('database/database.service').DatabaseService);
  async function checkEmail(owner, kind, recipient, url, contains = [], excludes = []) {
    let providerId;
    await waitFor(async () => {
      const records = await db.notificationDelivery.findMany({ where: { ...owner, kind } });
      assert.ok(records.length <= 1);
      providerId = records[0]?.providerMessageId;
      return !!providerId;
    }, 'Booking email did not reach the local mail provider');
    const message = await inbox.read({ providerId, kind, recipient, url, contains, excludes });
    const { Webhook } = apiRequire('svix');
    const now = new Date();
    const eventId = 'msg_' + randomUUID();
    const body = JSON.stringify({
      type: 'email.delivered',
      created_at: now.toISOString(),
      data: { email_id: providerId },
    });
    const delivered = await fetch(api + '/notifications/webhooks/resend', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'svix-id': eventId,
        'svix-timestamp': String(Math.floor(now.getTime() / 1000)),
        'svix-signature': new Webhook(env.RESEND_WEBHOOK_SECRET).sign(eventId, now, body),
      },
      body,
    });
    assert.equal(delivered.status, 200);
    const delivery = await db.notificationDelivery.findUniqueOrThrow({
      where: { providerMessageId: providerId },
    });
    assert.equal(delivery.status, 'delivered');
    assert.equal(delivery.lastEventId, eventId);
    return message;
  }
  async function finishPayment(session, payment) {
    assert.equal(session.livemode, false);
    assert.equal(session.status, 'complete');
    assert.equal(session.payment_status, 'paid');
    assert.equal(session.currency, 'gbp');
    assert.equal(payment.providerPaymentId, session.id);
    assert.equal(payment.id, session.metadata.paymentId);
    assert.equal(payment.amount, session.amount_total);
    const payload = JSON.stringify({
      id: 'evt_' + randomUUID(),
      object: 'event',
      livemode: false,
      type: 'checkout.session.completed',
      data: { object: session },
    });
    const response = await fetch(api + '/payments/webhooks/stripe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': stripe.webhooks.generateTestHeaderString({ payload, secret }),
      },
      body: payload,
    });
    assert.equal(response.status, 200);
    const returnUrl = returnUrls.get(payment.id);
    assert.equal(session.success_url, returnUrl);
    return returnUrl;
  }

  async function pendingPayment(id) {
    if (directPaypal) {
      assert.match(id, /^[a-f0-9-]{36}$/);
      const payment = await db.payment.findUniqueOrThrow({
        where: { provider_providerPaymentId: { provider: 'paypal', providerPaymentId: id } },
        include: {
          booking: { include: { user: true } },
          flightBooking: { include: { user: true } },
        },
      });
      assert.equal(payment.status, 'PAYMENT_PENDING');
      assert.equal(payment.currency, 'GBP');
      return { payment, clerkId: (payment.booking ?? payment.flightBooking).user.clerkId };
    }
    assert.match(id, /^cs_test_[a-z0-9-]+$/);
    const session = await stripe.checkout.sessions.retrieve(id);
    assert.equal(session.livemode, false);
    assert.equal(session.status, 'open');
    assert.equal(session.payment_status, 'unpaid');
    const payment = await db.payment.findUniqueOrThrow({
      where: { id: session.metadata.paymentId },
      include: {
        booking: { select: { user: { select: { clerkId: true } } } },
        flightBooking: { select: { user: { select: { clerkId: true } }, totalAmount: true } },
        packageOffer: {
          select: {
            status: true,
            totalAmount: true,
            enquiry: { select: { user: { select: { clerkId: true } } } },
          },
        },
      },
    });
    assert.equal(payment.providerPaymentId, id);
    assert.equal(payment.status, 'PAYMENT_PENDING');
    assert.equal(payment.amount, session.amount_total);
    assert.equal(payment.currency, 'GBP');
    assert.equal(session.currency, 'gbp');
    const bookingId = payment.bookingId ?? payment.flightBookingId ?? payment.packageOfferId;
    assert.equal(bookingId, session.metadata.bookingId);
    if (payment.packageOffer) {
      assert.equal(payment.packageOffer.status, 'confirmed');
      assert.equal(payment.packageOffer.totalAmount, payment.amount);
      assert.equal(payment.merchantAccountId, merchant);
      assert.equal(session.metadata.merchantAccountId, merchant);
    } else if (payment.flightBooking) {
      assert.equal(payment.flightBooking.totalAmount, payment.amount);
    }
    const owner =
      payment.booking?.user ?? payment.flightBooking?.user ?? payment.packageOffer?.enquiry.user;
    assert.ok(owner);
    return { payment, clerkId: owner.clerkId };
  }

  return {
    web,
    api,
    directPaypal,
    evidenceDirectory,
    async provisionOperator(clerkId) {
      await db.user.update({ where: { clerkId }, data: { role: 'ADMIN' } });
    },
    async unpaidAmount(sessionId, clerkId) {
      const pending = await pendingPayment(sessionId);
      assert.equal(pending.clerkId, clerkId);
      return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(
        pending.payment.amount / 100,
      );
    },
    async submitHostedPayment(sessionId, clerkId) {
      const pending = await pendingPayment(sessionId);
      assert.equal(pending.clerkId, clerkId);
      if (directPaypal) {
        const approved = await fetch(
          'http://127.0.0.1:' + paypalPort + '/__test/approve/' + sessionId,
          {
            method: 'POST',
            headers: { 'x-mock-slug': 'paypal' },
          },
        );
        assert.equal(approved.status, 200);
        const response = await fetch(webhookUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-checkout-test-proof': proof,
            'paypal-auth-algo': 'SHA256withRSA',
            'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/fixture',
            'paypal-transmission-id': randomUUID(),
            'paypal-transmission-time': new Date().toISOString(),
            'paypal-transmission-sig': 'fixture-signature',
          },
          body: JSON.stringify({
            id: 'WH-' + randomUUID(),
            event_type: 'CHECKOUT.ORDER.APPROVED',
            resource: { id: sessionId },
          }),
        });
        assert.equal(response.status, 200);
        return returnUrls.get(pending.payment.id);
      }
      const transitioned = await fetch(
        `http://127.0.0.1:${stripePort}/__test/sessions/${sessionId}/paid`,
        {
          method: 'POST',
          headers: { 'x-mock-slug': 'stripe' },
        },
      );
      assert.equal(transitioned.status, 200);
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      return finishPayment(session, pending.payment);
    },
    selectHotelFunding(mode) {
      assert.ok(['Limit', 'NewCard', 'SavedCard'].includes(mode));
      hotelEvents.length = 0;
      expansions.length = 0;
      const config = app.get(ConfigService);
      config.set('TBO_SAVED_CARD_VERIFIED', mode === 'SavedCard');
      config.set('TBO_HOTEL_PAYMENT_MODE', mode);
    },
    async verifyRefundedHotel(bookingId, contactEmail, mode) {
      const url = web + '/booking/' + bookingId;
      await checkEmail({ bookingId }, 'cancellation', contactEmail, url, [
        'Booking total: GBP 120.00',
        'Any refund is processed separately',
      ]);
      await checkEmail({ bookingId }, 'refund', contactEmail, url, [
        'Refund amount: GBP 100.00',
        'Your payment provider has confirmed this refund.',
      ]);
      const booking = await db.booking.findUniqueOrThrow({
        where: { id: bookingId },
        select: {
          bookingStatus: true,
          paymentStatus: true,
          payments: { select: { amount: true, currency: true, status: true } },
          refunds: { select: { amount: true, currency: true, status: true } },
          cancellation: { select: { status: true, penaltyAmount: true } },
        },
      });
      assert.deepEqual(booking, {
        bookingStatus: 'BOOKING_CANCELLED',
        paymentStatus: 'REFUNDED',
        payments: [{ amount: 12000, currency: 'GBP', status: 'REFUNDED' }],
        refunds: [{ amount: 10000, currency: 'GBP', status: 'SUCCEEDED' }],
        cancellation: { status: 'cancelled', penaltyAmount: 2000 },
      });
      assert.deepEqual(
        hotelEvents.map((e) => e.operation),
        ['Book', 'BookingDetail', 'Cancel'],
      );
      assert.equal(hotelEvents[0].mode, mode);
      assert.equal(hotelEvents[0].net, 110);
      assert.equal(hotelEvents[0].quietRoom, true);
      assert.equal(hotelEvents[1].mode, mode);
      assert.deepEqual(
        hotelEvents[0].fields,
        mode === 'Limit'
          ? []
          : mode === 'SavedCard'
            ? ['CvvNumber']
            : [
                'BillingAmount',
                'BillingCurrency',
                'CardExpirationMonth',
                'CardExpirationYear',
                'CardHolderAddress',
                'CardHolderFirstName',
                'CardHolderLastName',
                'CardNumber',
                'CvvNumber',
              ],
      );
      assert.deepEqual(
        expansions.filter((fields) => fields.length),
        mode === 'Limit' ? [] : mode === 'SavedCard' ? [['cvc']] : [['number', 'cvc']],
      );
    },
    async checkHotelEmails(bookingId, contactEmail) {
      const url = web + '/booking/' + bookingId;
      const { confirmationNumber } = await db.booking.findUniqueOrThrow({
        where: { id: bookingId },
      });
      assert.ok(confirmationNumber);
      await checkEmail({ bookingId }, 'payment-receipt', contactEmail, url, [
        'Booking total: GBP 120.00',
        'A separate hotel confirmation follows',
      ]);
      return checkEmail({ bookingId }, 'confirmation', contactEmail, url, [
        'Fixture Courtyard',
        'Fixture city tax',
        'Confirmation number: ' + confirmationNumber,
      ]);
    },
    async checkFlightEmail(flightBookingId, kind, contactEmail, amount) {
      const url = web + '/account/flights/' + flightBookingId;
      const message = await checkEmail({ flightBookingId }, kind, contactEmail, url, [
        amount,
        kind === 'flight-ticket' ? 'Reservation code:' : 'Ticket confirmation follows',
      ]);
      return message.url;
    },
    checkPackageEmail(offerId, kind, contactEmail, amount, privateReferences, expectedText = []) {
      const contains = amount ? [...expectedText, 'GBP ' + amount] : expectedText;
      return checkEmail(
        { packageOfferId: offerId },
        kind,
        contactEmail,
        web + '/account/packages/' + offerId,
        contains,
        privateReferences,
      );
    },
  };
}
