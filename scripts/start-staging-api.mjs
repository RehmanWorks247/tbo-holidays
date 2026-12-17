// Run from the repository root after building @hotel/contracts and @hotel/api.
import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import environment from '../apps/api/dist/config/environment.js';
import { createStagingGateway } from './staging-gateway.mjs';

const apiDirectory = new URL('../apps/api/dist/', import.meta.url);
const stagingHotel = /^https:\/\/api\.tbotechnology\.in\/(?:HotelAPI|TBOHolidays_HotelAPI)\/?$/i;

function localStore(raw, protocols, queryNames) {
  const url = URL.parse(raw);
  return (
    url &&
    protocols.includes(url.protocol) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    [...url.searchParams.keys()].every((name) => queryNames.includes(name))
  );
}

export function stagingEnvironment(input) {
  if (
    input.NODE_ENV === 'production' ||
    input.VERCEL_ENV === 'production' ||
    input.TBO_SUPPLIER_ENVIRONMENT !== 'staging' ||
    input.TBO_AIR_ENVIRONMENT !== 'staging' ||
    input.TBO_READS_ENABLED !== 'true' ||
    input.TBO_AIR_READS_ENABLED !== 'true' ||
    !stagingHotel.test(input.TBO_BASE_URL) ||
    (input.TBO_CATALOG_BASE_URL && !stagingHotel.test(input.TBO_CATALOG_BASE_URL)) ||
    input.TBO_AIR_AUTH_URL ||
    input.TBO_AIR_INVENTORY_BASE_URL ||
    input.TBO_AIR_BOOKING_BASE_URL ||
    input.TBO_AIR_REFUND_URL
  )
    throw new Error('Use explicit staging profiles, staging endpoints and verified read access.');
  if (
    !localStore(
      input.DATABASE_URL,
      ['postgres:', 'postgresql:'],
      ['schema', 'connection_limit', 'pool_timeout'],
    ) ||
    !localStore(input.REDIS_URL, ['redis:', 'rediss:'], [])
  )
    throw new Error('Use loopback PostgreSQL and Redis for this preview.');

  // Do not inherit the shell, gateway key, auth, payment, email or worker secrets.
  const env = {
    HOST: '127.0.0.1',
    PORT: '4126',
    // The loopback gateway rebuilds the forwarding header for Air search only.
    TRUSTED_PROXY_HOPS: '1',
    LOG_LEVEL: 'silent',
    NODE_ENV: 'development',
    HOTEL_DATA_MODE: 'live',
    TBO_SUPPLIER_ENVIRONMENT: 'staging',
    TBO_AIR_ENVIRONMENT: 'staging',
    TBO_READS_ENABLED: 'true',
    TBO_AIR_READS_ENABLED: 'true',
    TBO_BOOKINGS_ENABLED: 'false',
    TBO_CANCELLATIONS_ENABLED: 'false',
    TBO_AIR_BOOKINGS_ENABLED: 'false',
    TBO_AIR_RELEASES_ENABLED: 'false',
    TBO_AIR_REFUNDS_ENABLED: 'false',
    TBO_PACKAGE_PAYMENTS_ENABLED: 'false',
    TBO_CATALOG_SYNC_ENABLED: 'false',
    TBO_CATALOG_SYNC_DETAILS_ENABLED: 'false',
    JOBS_ENABLED: 'false',
    PAYMENT_PROVIDER: 'disabled',
    EMAIL_PROVIDER: 'disabled',
  };
  for (const name of [
    'DATABASE_URL',
    'REDIS_URL',
    'TBO_BASE_URL',
    'TBO_CATALOG_BASE_URL',
    'TBO_USERNAME',
    'TBO_PASSWORD',
    'TBO_AIR_USERNAME',
    'TBO_AIR_PASSWORD',
    'TBO_AIR_SERVER_IP',
    'TBO_AIR_TIMEOUT_MS',
    'TBO_TIMEOUT_MS',
    'TBO_SEARCH_TIMEOUT_MS',
    'TBO_MAX_RETRIES',
    'TBO_CATALOG_COUNTRIES',
    'TBO_CATALOG_TTL_SECONDS',
    'MARKUP_BASIS_POINTS',
    'MAX_STAY_NIGHTS',
    'QUOTE_TTL_SECONDS',
  ]) {
    if (input[name]) env[name] = input[name];
  }
  try {
    environment.validateEnvironment(env);
  } catch {
    throw new Error('Check the staging API configuration and required supplier read credentials.');
  }
  return env;
}

async function runChild() {
  // Nest also checks these paths relative to cwd. Refuse any implicit dotenv fallback.
  if (
    !process.send ||
    existsSync('.env') ||
    existsSync('../../.env') ||
    Object.entries(stagingEnvironment(process.env)).some(
      ([name, value]) => process.env[name] !== value,
    )
  )
    throw new Error('Unexpected runtime environment.');
  process.once('disconnect', () => process.kill(process.pid, 'SIGTERM'));
  const { bootstrap } = await import('../apps/api/dist/main.js');
  await bootstrap();
  process.send('listening');
}

export function supervise(child, gateway, runtime = process) {
  let stopping = false;
  const startup = setTimeout(() => stop(true), 45_000);
  function stop(failed) {
    if (stopping) return;
    stopping = true;
    clearTimeout(startup);
    if (failed) {
      runtime.exitCode = 1;
      runtime.stderr.write(
        'Staging stopped. Check the build, local services and ports 4126 and 4127.\n',
      );
    }
    gateway.close();
    gateway.closeAllConnections();
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), 8_000);
      force.unref();
      child.once('exit', () => clearTimeout(force));
    }
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) runtime.on(signal, () => stop(false));
  child.once('error', () => stop(true));
  child.once('exit', () => stop(true));
  gateway.once('error', () => stop(true));
  gateway.once('close', () => stop(true));
  // An HTTP probe could succeed against a different API already using this port.
  child.once('message', (message) => {
    if (stopping || message !== 'listening') return;
    gateway.listen(4127, '127.0.0.1', () => {
      clearTimeout(startup);
      if (stopping) return gateway.close();
      runtime.stdout.write('Staging gateway ready on http://127.0.0.1:4127\n');
    });
  });
}

if (import.meta.main) {
  if (process.argv[2] === '--api-child') {
    runChild().catch(() => process.exit(1));
  } else {
    try {
      const env = stagingEnvironment(process.env);
      const gateway = createStagingGateway(process.env.STAGING_GATEWAY_KEY);
      const child = fork(import.meta.filename, ['--api-child'], {
        cwd: fileURLToPath(apiDirectory),
        env,
        execArgv: [],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });
      supervise(child, gateway);
    } catch {
      process.stderr.write(
        'Staging start refused. Check the required inputs in docs/staging-api.md.\n',
      );
      process.exitCode = 1;
    }
  }
}
