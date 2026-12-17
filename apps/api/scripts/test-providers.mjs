import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const api = fileURLToPath(new URL('..', import.meta.url));
const root = join(api, '../..');
const manifest = createRequire(import.meta.url).resolve('vitest/package.json');
const vitest = join(dirname(manifest), 'vitest.mjs');
const children = new Set();
const stop = () => {
  for (const child of children) child.kill('SIGTERM');
};
process.once('SIGINT', () => {
  process.exitCode = 130;
  stop();
});
process.once('SIGTERM', () => {
  process.exitCode = 143;
  stop();
});

function start(name, args, options) {
  const child = spawn(name, args, options);
  children.add(child);
  child.once('close', () => children.delete(child));
  return child;
}

function simulation(name) {
  return new Promise((resolve, reject) => {
    const child = start(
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
      { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    const timeout = setTimeout(
      () => reject(new Error(`Timed out starting the ${name} simulation.`)),
      30000,
    );
    child.once('error', () =>
      reject(new Error('Install the Postman CLI with simulation support to run these tests.')),
    );
    child.once('close', () => {
      clearTimeout(timeout);
      reject(new Error(`The ${name} simulation stopped before it was ready.`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event.event === 'listening' && Number.isInteger(event.port)) {
        clearTimeout(timeout);
        resolve(event.port);
      }
    });
  });
}

function suite(args, env) {
  return new Promise((resolve, reject) => {
    const child = start(process.execPath, [vitest, 'run', ...args], {
      cwd: api,
      env,
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('close', (code) =>
      code === 0 ? resolve() : reject(new Error('Provider checks failed.')),
    );
  });
}

try {
  let local = {};
  try {
    local = parseEnv(readFileSync(join(root, '.env'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const [tbo, stripe, email, air, paypal] = await Promise.all(
    ['tbo-booking', 'stripe-checkout', 'resend', 'tbo-air', 'paypal-checkout'].map(simulation),
  );
  const env = {
    ...process.env,
    TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? local.TEST_DATABASE_URL ?? '',
    REDIS_URL: process.env.REDIS_URL ?? local.REDIS_URL ?? '',
    TBO_AIR_SIMULATION_URL: `http://127.0.0.1:${air}/air`,
    TBO_SIMULATION_URL: `http://127.0.0.1:${tbo}/tbo`,
    PAYPAL_SIMULATION_URL: `http://127.0.0.1:${paypal}`,
    STRIPE_SIMULATION_PORT: String(stripe),
    EMAIL_SIMULATION_PORT: String(email),
  };
  await suite(
    [
      'src/modules/tbo/tbo-booking.test.ts',
      'src/modules/tbo/tbo-hotel-settlement.test.ts',
      'src/modules/payments/providers/stripe-payment.provider.test.ts',
      'src/modules/notifications/notifications.test.ts',
      'src/config/environment.test.ts',
    ],
    env,
  );
  await suite(
    [
      '--config',
      'vitest.integration.config.ts',
      'test/supplier-checkout.integration.test.ts',
      'test/booking-workflow.integration.test.ts',
    ],
    env,
  );
  await suite(
    [
      '--config',
      'vitest.integration.config.ts',
      'test/supplier-checkout.integration.test.ts',
      '-t',
      'shops, pays, holds|books a verified payment',
    ],
    { ...env, TEST_CHECKOUT_GATEWAY: 'paypal' },
  );
} catch (error) {
  console.error(error.message);
  process.exitCode ||= 1;
} finally {
  stop();
}
