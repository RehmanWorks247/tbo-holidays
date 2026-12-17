import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { stagingEnvironment, supervise } from './start-staging-api.mjs';

const input = {
  DATABASE_URL: 'postgresql://127.0.0.1:54329/hotel_platform?schema=public',
  REDIS_URL: 'redis://localhost:63799',
  TBO_SUPPLIER_ENVIRONMENT: 'staging',
  TBO_AIR_ENVIRONMENT: 'staging',
  TBO_READS_ENABLED: 'true',
  TBO_AIR_READS_ENABLED: 'true',
  TBO_BASE_URL: 'https://api.tbotechnology.in/HotelAPI/',
  TBO_CATALOG_BASE_URL: 'https://api.tbotechnology.in/TBOHolidays_HotelAPI',
  TBO_USERNAME: 'fixture',
  TBO_PASSWORD: 'fixture',
  TBO_AIR_USERNAME: 'fixture',
  TBO_AIR_PASSWORD: 'fixture',
  TBO_AIR_SERVER_IP: '192.0.2.1',
};

test('only passes staging read settings to the API child', () => {
  const disabled = [
    'TBO_BOOKINGS_ENABLED',
    'TBO_CANCELLATIONS_ENABLED',
    'TBO_AIR_BOOKINGS_ENABLED',
    'TBO_AIR_RELEASES_ENABLED',
    'TBO_AIR_REFUNDS_ENABLED',
    'TBO_PACKAGE_PAYMENTS_ENABLED',
    'TBO_CATALOG_SYNC_ENABLED',
    'TBO_CATALOG_SYNC_DETAILS_ENABLED',
    'JOBS_ENABLED',
  ];
  const env = stagingEnvironment({
    ...input,
    ...Object.fromEntries(disabled.map((name) => [name, 'true'])),
    HOST: '0.0.0.0',
    PORT: '4000',
    TRUSTED_PROXY_HOPS: '5',
    LOG_LEVEL: 'trace',
    PAYMENT_PROVIDER: 'stripe',
    EMAIL_PROVIDER: 'resend',
    STAGING_GATEWAY_KEY: 'omit',
    RESEND_API_KEY: 'omit',
    STRIPE_SECRET_KEY: 'omit',
    CLERK_SECRET_KEY: 'omit',
    NODE_OPTIONS: 'omit',
  });
  for (const name of disabled) assert.equal(env[name], 'false');
  assert.equal(env.PAYMENT_PROVIDER, 'disabled');
  assert.equal(env.EMAIL_PROVIDER, 'disabled');
  assert.equal(env.LOG_LEVEL, 'silent');
  assert.equal(env.HOST, '127.0.0.1');
  assert.equal(env.PORT, '4126');
  assert.equal(env.TRUSTED_PROXY_HOPS, '1');
  assert.ok(!Object.values(env).includes('omit'));
  assert.deepEqual(stagingEnvironment(env), env);
});

test('rejects non-staging inputs, missing opt-ins, untrusted endpoints and nonlocal storage', () => {
  for (const overrides of [
    { NODE_ENV: 'production' },
    { VERCEL_ENV: 'production' },
    { TBO_SUPPLIER_ENVIRONMENT: 'production' },
    { TBO_AIR_ENVIRONMENT: 'production' },
    { TBO_SUPPLIER_ENVIRONMENT: '' },
    { TBO_AIR_ENVIRONMENT: undefined },
    { TBO_READS_ENABLED: 'false' },
    { TBO_AIR_READS_ENABLED: undefined },
    { TBO_BASE_URL: 'https://api.tbotechnology.in.example.invalid/HotelAPI' },
    { TBO_CATALOG_BASE_URL: 'https://api.tbotechnology.in/HotelAPI?debug=1' },
    { TBO_AIR_AUTH_URL: 'https://example.invalid' },
    { TBO_AIR_SERVER_IP: 'invalid' },
    { TBO_PASSWORD: undefined },
    { TBO_AIR_USERNAME: undefined },
    { DATABASE_URL: 'postgres://db.example.invalid/staging' },
    { DATABASE_URL: 'postgres://localhost/staging?host=db.example.invalid' },
    { REDIS_URL: 'redis://localhost@cache.example.invalid' },
  ]) {
    assert.throws(
      () => stagingEnvironment({ ...input, ...overrides }),
      (error) => !error.message.includes('fixture') && !error.message.includes('example.invalid'),
    );
  }
});

function supervisor() {
  const events = [];
  const output = { write: () => {} };
  const runtime = Object.assign(new EventEmitter(), { stdout: output, stderr: output });
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    kill: (signal) => events.push(signal),
  });
  const gateway = Object.assign(new EventEmitter(), {
    listen(port, host, ready) {
      events.push([port, host]);
      ready();
    },
    close: () => events.push('close'),
    closeAllConnections: () => events.push('disconnect'),
  });
  supervise(child, gateway, runtime);
  return { child, gateway, runtime, events };
}

test('binds only after the owned child is ready and shuts down once on signals', () => {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    const { child, runtime, events } = supervisor();
    assert.deepEqual(events, []);
    child.emit('message', 'listening');
    assert.deepEqual(events, [[4127, '127.0.0.1']]);
    runtime.emit(signal);
    runtime.emit(signal);
    child.emit('exit');
    assert.deepEqual(events, [[4127, '127.0.0.1'], 'close', 'disconnect', 'SIGTERM']);
    assert.equal(runtime.exitCode, undefined);
  }
});

test('never attaches to an occupied API port and stops its API if the gateway fails', () => {
  const apiFailure = supervisor();
  apiFailure.child.exitCode = 1;
  apiFailure.child.emit('exit');
  apiFailure.child.emit('message', 'listening');
  assert.deepEqual(apiFailure.events, ['close', 'disconnect']);
  assert.equal(apiFailure.runtime.exitCode, 1);
  const { child, gateway, runtime, events } = supervisor();
  child.emit('message', 'listening');
  gateway.emit('error', new Error('simulated error'));
  child.emit('exit');
  assert.deepEqual(events, [[4127, '127.0.0.1'], 'close', 'disconnect', 'SIGTERM']);
  assert.equal(runtime.exitCode, 1);
});
