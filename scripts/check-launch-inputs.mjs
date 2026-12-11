// Read-only inventory. Report names of missing settings, never their values.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

function settings(path) {
  let local = {};
  try {
    local = parseEnv(readFileSync(new URL(path, import.meta.url), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not read the environment file.');
  }
  return { ...local, ...process.env };
}

const api = settings('../.env');
const web = settings('../apps/web/.env.local');
const includeFlights = process.argv.includes('--all');
let pending = 0;
function check(label, missing) {
  if (missing.length) pending++;
  console.log(
    missing.length ? 'NEEDS INPUT  ' + label + ' — ' + missing.join(', ') : 'PRESENT      ' + label,
  );
}
function missing(env, keys) {
  return keys.filter((key) => !env[key]?.trim());
}
function https(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

console.log(
  includeFlights
    ? 'Best Holidays · hotel, flight and TBO package launch inputs'
    : 'Best Holidays · hotel launch inputs',
);
check('Production TBO agency access', [
  ...(api.TBO_SUPPLIER_ENVIRONMENT !== 'production'
    ? ['TBO production account and environment']
    : []),
  ...(!https(api.TBO_BASE_URL) ? ['assigned HTTPS TBO_BASE_URL'] : []),
  ...missing(api, ['TBO_USERNAME', 'TBO_PASSWORD']),
]);

if (includeFlights) {
  check('Approved TBO Packages agency and collection account', [
    ...missing(api, ['TBO_PACKAGE_AGENCY_ID', 'TBO_PACKAGE_STRIPE_ACCOUNT_ID']),
  ]);
  const airUrls = ['TBO_AIR_AUTH_URL', 'TBO_AIR_INVENTORY_BASE_URL', 'TBO_AIR_BOOKING_BASE_URL'];
  if (api.TBO_AIR_REFUNDS_ENABLED === 'true') airUrls.push('TBO_AIR_REFUND_URL');
  check('Production TBO Air agency access', [
    ...(api.TBO_AIR_ENVIRONMENT === 'production' ? [] : ['TBO production Air profile']),
    ...missing(api, ['TBO_AIR_USERNAME', 'TBO_AIR_PASSWORD', 'TBO_AIR_SERVER_IP']),
    ...airUrls.filter((key) => {
      if (!https(api[key])) return true;
      const u = new URL(api[key]);
      return (
        u.search ||
        u.hash ||
        ['api-stage.tboair.com', 'tboairdemo.techmaster.in'].includes(u.hostname)
      );
    }),
  ]);
}
check('Production account sign-in', [
  ...(!web.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith('pk_live_')
    ? ['live web publishable key']
    : []),
  ...(!web.CLERK_SECRET_KEY?.startsWith('sk_live_') ? ['live web secret'] : []),
  ...(!api.CLERK_JWT_KEY && !api.CLERK_SECRET_KEY?.startsWith('sk_live_')
    ? ['live API verification key']
    : []),
]);
if (api.PAYMENT_PROVIDER === 'paypal') {
  check('PayPal Business merchant access', [
    ...(api.PAYPAL_ENVIRONMENT === 'live' ? [] : ['live PayPal environment']),
    ...missing(api, [
      'PAYPAL_CLIENT_ID',
      'PAYPAL_CLIENT_SECRET',
      'PAYPAL_MERCHANT_ID',
      'PAYPAL_WEBHOOK_ID',
    ]),
  ]);
} else
  check('Stripe merchant access', [
    ...(!api.STRIPE_SECRET_KEY?.startsWith('sk_live_') &&
    !api.STRIPE_SECRET_KEY?.startsWith('rk_live_')
      ? ['live merchant key']
      : []),
    ...missing(api, ['STRIPE_WEBHOOK_SECRET']),
  ]);
check(
  'Transactional mail',
  missing(api, ['RESEND_API_KEY', 'EMAIL_FROM', 'RESEND_WEBHOOK_SECRET']),
);
check(
  'Customer contact and published policies',
  missing(web, ['CUSTOMER_SUPPORT_EMAIL', 'CUSTOMER_TERMS_URL', 'CUSTOMER_PRIVACY_URL']),
);
check('Public HTTPS origins', [
  ...(!https(web.NEXT_PUBLIC_SITE_URL) ? ['NEXT_PUBLIC_SITE_URL'] : []),
  ...(!https(web.NEXT_PUBLIC_API_URL) ? ['NEXT_PUBLIC_API_URL'] : []),
  ...(!https(api.WEB_ORIGIN) ? ['WEB_ORIGIN'] : []),
  ...(!api.CLERK_AUTHORIZED_PARTIES?.split(',')
    .map((value) => value.trim())
    .includes(web.NEXT_PUBLIC_SITE_URL)
    ? ['matching CLERK_AUTHORIZED_PARTIES']
    : []),
]);
console.log('\nConfigured execution modes');
for (const key of [
  'TBO_READS_ENABLED',
  'TBO_CATALOG_SYNC_ENABLED',
  'TBO_BOOKINGS_ENABLED',
  'TBO_CANCELLATIONS_ENABLED',
  'JOBS_ENABLED',
  ...(includeFlights
    ? [
        'TBO_PACKAGE_PAYMENTS_ENABLED',
        'TBO_AIR_READS_ENABLED',
        'TBO_AIR_BOOKINGS_ENABLED',
        'TBO_AIR_RELEASES_ENABLED',
        'TBO_AIR_REFUNDS_ENABLED',
      ]
    : []),
])
  console.log('  ' + key + ' ' + (api[key] === 'true' ? 'on' : 'off'));
console.log(
  '  Hosted payments ' +
    (['stripe', 'paypal'].includes(api.PAYMENT_PROVIDER) ? api.PAYMENT_PROVIDER : 'off'),
);
console.log('  Transactional mail ' + (api.EMAIL_PROVIDER === 'resend' ? 'on' : 'off'));
console.log(
  '\n' +
    pending +
    ' configuration groups need input. See docs/launch-handover.md for account verification, flight supply and hosting.',
);
if (includeFlights)
  console.log(
    'Combined hotel and flight searches support comparison and enquiries. A whole TBO portal package can enter checkout after staff verify the complete reservation and package collection is enabled.',
  );
if (process.argv.includes('--require-inputs') && pending) process.exitCode = 1;
