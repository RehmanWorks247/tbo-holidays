import { z } from 'zod';

const optionalValue = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z.string().min(1).optional(),
);
const airEndpoint = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .refine((value) => {
      const url = URL.parse(value);
      return Boolean(
        url &&
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        !['api-stage.tboair.com', 'tboairdemo.techmaster.in'].includes(url.hostname),
      );
    }, 'Use the assigned production HTTPS endpoint without credentials, a query or a fragment.')
    .optional(),
);
const booleanValue = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');
// CORS, Clerk's authorized parties and customer return links must agree on the
// browser's canonical origin, even when the operator supplies a trailing slash.
const httpOrigin = z.string().transform((value, context) => {
  const url = URL.parse(value);
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.href !== `${url.origin}/` ||
    url.hostname.includes('*')
  ) {
    context.addIssue({
      code: 'custom',
      message: 'Supply an exact HTTP origin without credentials, a path, query or fragment.',
    });
    return z.NEVER;
  }
  return url.origin;
});
const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().default('0.0.0.0'),
    HOTEL_DATA_MODE: z.enum(['live', 'mock']).default('live'),
    DATABASE_URL: z
      .url()
      .refine((url) => ['postgres:', 'postgresql:'].includes(new URL(url).protocol)),
    REDIS_URL: z.url().refine((url) => ['redis:', 'rediss:'].includes(new URL(url).protocol)),
    WEB_ORIGIN: httpOrigin.default('http://localhost:3000'),
    CLERK_SECRET_KEY: optionalValue,
    CLERK_JWT_KEY: optionalValue,
    CLERK_AUTHORIZED_PARTIES: z
      .string()
      .default('http://localhost:3000')
      .transform((parties) => parties.split(',').map((party) => party.trim()))
      .pipe(z.array(httpOrigin))
      .transform((parties) => parties.join(',')),
    TBO_BASE_URL: optionalValue,
    TBO_CATALOG_BASE_URL: optionalValue,
    TBO_BOOKING_LOOKUP_BASE_URL: optionalValue,
    TBO_SUPPLIER_ENVIRONMENT: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.enum(['staging', 'production']).optional(),
    ),
    TBO_PACKAGE_AGENCY_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().trim().min(1).max(120).optional(),
    ),
    TBO_PACKAGE_PAYMENTS_ENABLED: booleanValue,
    TBO_PACKAGE_STRIPE_ACCOUNT_ID: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z
        .string()
        .regex(/^acct_[a-zA-Z0-9]+$/)
        .max(128)
        .optional(),
    ),
    TBO_USERNAME: optionalValue,
    TBO_PASSWORD: optionalValue,
    TBO_READS_ENABLED: booleanValue,
    TBO_AIR_USERNAME: optionalValue,
    TBO_AIR_ENVIRONMENT: z.enum(['staging', 'production']).default('staging'),
    TBO_AIR_AUTH_URL: airEndpoint,
    TBO_AIR_INVENTORY_BASE_URL: airEndpoint,
    TBO_AIR_BOOKING_BASE_URL: airEndpoint,
    TBO_AIR_REFUND_URL: airEndpoint,
    TBO_AIR_PASSWORD: optionalValue,
    TBO_AIR_SERVER_IP: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.ipv4().optional(),
    ),
    TBO_AIR_READS_ENABLED: booleanValue,
    TBO_AIR_BOOKINGS_ENABLED: booleanValue,
    TBO_AIR_RELEASES_ENABLED: booleanValue,
    TBO_AIR_REFUNDS_ENABLED: booleanValue,
    TBO_AIR_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    TBO_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
    TBO_BOOK_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(120000),
    TBO_MAX_RETRIES: z.coerce.number().int().min(0).max(3).default(2),
    TBO_SEARCH_TIMEOUT_MS: z.coerce.number().int().min(1000).max(110000).default(90000),
    TBO_CATALOG_COUNTRIES: z
      .string()
      .regex(/^[A-Z]{2}(,[A-Z]{2})*$/)
      .default('SA,AE,GB,TR,ID,PK'),
    TBO_CATALOG_WARM_CITIES: z
      .string()
      .regex(/^(?:[1-9]\d{0,15}(?:,[1-9]\d{0,15})*)?$/)
      .default(''),
    TBO_CATALOG_TTL_SECONDS: z.coerce.number().int().min(300).max(2592000).default(1296000),
    PAYMENT_PROVIDER: z.enum(['disabled', 'stripe', 'paypal']).default('disabled'),
    PAYPAL_ENVIRONMENT: z.enum(['sandbox', 'live']).default('sandbox'),
    PAYPAL_CLIENT_ID: optionalValue,
    PAYPAL_CLIENT_SECRET: optionalValue,
    PAYPAL_MERCHANT_ID: optionalValue,
    PAYPAL_WEBHOOK_ID: optionalValue,
    STRIPE_SECRET_KEY: optionalValue,
    STRIPE_WEBHOOK_SECRET: optionalValue,
    STRIPE_PAYMENT_METHODS: z
      .string()
      .regex(/^(?:card|klarna|paypal)(?:,(?:card|klarna|paypal))*$/)
      .default('card'),
    STRIPE_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(15000),
    TBO_BOOKINGS_ENABLED: booleanValue,
    TBO_HOTEL_PAYMENT_MODE: z.enum(['Limit', 'NewCard', 'SavedCard']).default('Limit'),
    TBO_SAVED_CARD_VERIFIED: booleanValue,
    TBO_ISSUING_CARD_ID: optionalValue,
    TBO_ISSUING_SECRET_KEY: optionalValue,
    TBO_CANCELLATIONS_ENABLED: booleanValue,
    TBO_CATALOG_SYNC_ENABLED: booleanValue,
    TBO_CATALOG_SYNC_CONCURRENCY: z.coerce.number().int().min(1).max(3).default(2),
    TBO_CATALOG_SYNC_REQUESTS_PER_SECOND: z.coerce.number().int().min(1).max(10).default(2),
    TBO_CATALOG_SYNC_DETAILS_ENABLED: booleanValue,
    TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED: booleanValue,
    MAX_PAYMENT_FULFILLMENT_SECONDS: z.coerce.number().int().min(300).max(7200).default(3600),
    GOOGLE_PLACES_API_KEY: optionalValue,
    EMAIL_PROVIDER: z.enum(['disabled', 'resend']).default('disabled'),
    RESEND_API_KEY: optionalValue,
    RESEND_WEBHOOK_SECRET: optionalValue,
    EMAIL_FROM: optionalValue,
    TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    JOBS_ENABLED: booleanValue,
    MARKUP_BASIS_POINTS: z.coerce.number().int().min(0).max(10000).default(1000),
    QUOTE_TTL_SECONDS: z.coerce.number().int().min(30).max(900).default(300),
    MAX_STAY_NIGHTS: z.coerce.number().int().min(1).max(90).default(30),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((env, context) => {
    const issue = (path: string, message: string) =>
      context.addIssue({ code: 'custom', path: [path], message });
    if (
      env.TBO_AIR_ENVIRONMENT === 'staging' &&
      (env.TBO_AIR_AUTH_URL ||
        env.TBO_AIR_INVENTORY_BASE_URL ||
        env.TBO_AIR_BOOKING_BASE_URL ||
        env.TBO_AIR_REFUND_URL)
    )
      issue(
        'TBO_AIR_ENVIRONMENT',
        'The assigned production endpoints require the production Air profile.',
      );
    if (env.TBO_AIR_READS_ENABLED) {
      if (!env.TBO_AIR_USERNAME || !env.TBO_AIR_PASSWORD || !env.TBO_AIR_SERVER_IP)
        issue('TBO_AIR_READS_ENABLED', 'Air requires its own credentials and server IPv4 address.');
      if (env.TBO_AIR_ENVIRONMENT === 'production') {
        for (const key of [
          'TBO_AIR_AUTH_URL',
          'TBO_AIR_INVENTORY_BASE_URL',
          'TBO_AIR_BOOKING_BASE_URL',
        ] as const)
          if (!env[key]) issue(key, 'Production Air requires the assigned supplier endpoint.');
        if (env.TBO_AIR_REFUNDS_ENABLED && !env.TBO_AIR_REFUND_URL)
          issue(
            'TBO_AIR_REFUND_URL',
            'Production Air refunds require the assigned refund endpoint.',
          );
      }
      if (env.HOTEL_DATA_MODE === 'mock')
        issue('TBO_AIR_READS_ENABLED', 'Supplier operations require the full API runtime.');
    }
    if (env.TBO_AIR_RELEASES_ENABLED && (!env.TBO_AIR_READS_ENABLED || !env.JOBS_ENABLED))
      issue('TBO_AIR_RELEASES_ENABLED', 'Releasing held PNRs requires Air reads and durable jobs.');
    if (env.TBO_AIR_REFUNDS_ENABLED && (!env.TBO_AIR_READS_ENABLED || !env.JOBS_ENABLED))
      issue('TBO_AIR_REFUNDS_ENABLED', 'Air supplier refunds require reads and durable jobs.');
    if (env.PAYMENT_PROVIDER === 'paypal') {
      for (const key of [
        'PAYPAL_CLIENT_ID',
        'PAYPAL_CLIENT_SECRET',
        'PAYPAL_MERCHANT_ID',
        'PAYPAL_WEBHOOK_ID',
      ] as const) {
        if (!env[key])
          issue(
            key,
            'Direct PayPal checkout requires the merchant application credentials and webhook.',
          );
      }
      const expected = env.PAYPAL_ENVIRONMENT === 'sandbox' ? 'staging' : 'production';
      if (
        (env.TBO_BOOKINGS_ENABLED && env.TBO_SUPPLIER_ENVIRONMENT !== expected) ||
        (env.TBO_AIR_BOOKINGS_ENABLED && env.TBO_AIR_ENVIRONMENT !== expected)
      )
        issue('PAYPAL_ENVIRONMENT', 'Payment and booking environments must match.');
    }
    if (env.TBO_AIR_BOOKINGS_ENABLED) {
      if (!env.TBO_AIR_READS_ENABLED || !env.JOBS_ENABLED)
        issue(
          'TBO_AIR_BOOKINGS_ENABLED',
          'Air bookings require enabled Air reads and durable jobs.',
        );
      if (env.PAYMENT_PROVIDER === 'stripe') {
        const staging = env.TBO_AIR_ENVIRONMENT === 'staging';
        const keyPattern = staging ? /^(sk|rk|rkcs)_test_/ : /^(sk|rk)_live_/;
        if (!keyPattern.test(env.STRIPE_SECRET_KEY ?? ''))
          issue(
            'STRIPE_SECRET_KEY',
            staging
              ? 'Air staging checkout requires a Stripe test key.'
              : 'Air production checkout requires a Stripe live key.',
          );
      }
      if (env.TBO_AIR_ENVIRONMENT === 'production' && env.PAYMENT_PROVIDER === 'disabled')
        issue('PAYMENT_PROVIDER', 'Production flight checkout requires configured hosted payment.');
    }
    if (env.TBO_PACKAGE_PAYMENTS_ENABLED) {
      if (
        !env.TBO_PACKAGE_AGENCY_ID ||
        !env.TBO_SUPPLIER_ENVIRONMENT ||
        !env.TBO_PACKAGE_STRIPE_ACCOUNT_ID
      )
        issue(
          'TBO_PACKAGE_PAYMENTS_ENABLED',
          'Package collection requires the approved agency, supplier environment and Stripe account.',
        );
      if (
        !env.JOBS_ENABLED ||
        env.HOTEL_DATA_MODE !== 'live' ||
        env.PAYMENT_PROVIDER !== 'stripe' ||
        env.EMAIL_PROVIDER !== 'resend' ||
        !env.RESEND_WEBHOOK_SECRET
      )
        issue(
          'TBO_PACKAGE_PAYMENTS_ENABLED',
          'Package collection requires the full API, Stripe, email delivery and durable jobs.',
        );
      const mode =
        env.TBO_SUPPLIER_ENVIRONMENT === 'production' ? /^(sk|rk)_live_/ : /^(sk|rk|rkcs)_test_/;
      if (!mode.test(env.STRIPE_SECRET_KEY ?? ''))
        issue(
          'STRIPE_SECRET_KEY',
          'Package payment mode must match the original supplier environment.',
        );
    }
    if (env.TBO_READS_ENABLED && (!env.TBO_BASE_URL || !env.TBO_USERNAME || !env.TBO_PASSWORD))
      issue('TBO_READS_ENABLED', 'Enabled supplier reads require a URL and credentials.');
    if (env.TBO_CATALOG_SYNC_ENABLED && !env.TBO_READS_ENABLED)
      issue(
        'TBO_CATALOG_SYNC_ENABLED',
        'Catalogue synchronization requires enabled supplier reads.',
      );
    if (env.TBO_BOOKINGS_ENABLED && (!env.TBO_READS_ENABLED || !env.JOBS_ENABLED))
      issue('TBO_BOOKINGS_ENABLED', 'Supplier bookings require verified reads and durable jobs.');
    if (env.TBO_HOTEL_PAYMENT_MODE === 'SavedCard' && !env.TBO_SAVED_CARD_VERIFIED)
      issue(
        'TBO_SAVED_CARD_VERIFIED',
        'Verify the TBO account’s saved card matches the approved agency card.',
      );
    if (env.TBO_HOTEL_PAYMENT_MODE !== 'Limit') {
      if (!env.TBO_SUPPLIER_ENVIRONMENT || !env.TBO_READS_ENABLED)
        issue(
          'TBO_HOTEL_PAYMENT_MODE',
          'Agency card settlement requires hotel reads and a supplier environment.',
        );
      if (!/^ic_[A-Za-z0-9]{1,100}$/.test(env.TBO_ISSUING_CARD_ID ?? ''))
        issue('TBO_ISSUING_CARD_ID', 'Set the approved agency virtual card identifier.');
      const key = env.TBO_ISSUING_SECRET_KEY ?? '';
      const pattern =
        env.TBO_SUPPLIER_ENVIRONMENT === 'production'
          ? /^rk_live_[A-Za-z0-9]+$/
          : /^rk_test_[A-Za-z0-9]+$/;
      if (!pattern.test(key) || key === env.STRIPE_SECRET_KEY)
        issue(
          'TBO_ISSUING_SECRET_KEY',
          'Use a separate restricted Issuing read key matching the supplier environment.',
        );
    }
    if (env.TBO_CANCELLATIONS_ENABLED && (!env.TBO_READS_ENABLED || !env.JOBS_ENABLED))
      issue('TBO_CANCELLATIONS_ENABLED', 'Cancellations require verified reads and durable jobs.');
    if (env.PAYMENT_PROVIDER === 'stripe' && (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET))
      issue('PAYMENT_PROVIDER', 'Stripe requires API and webhook credentials.');
    if (env.PAYMENT_PROVIDER === 'stripe' && env.TBO_BOOKINGS_ENABLED) {
      if (!env.TBO_SUPPLIER_ENVIRONMENT) {
        issue(
          'TBO_SUPPLIER_ENVIRONMENT',
          'Set the supplier environment before accepting hotel payments.',
        );
      } else {
        const keyPattern =
          env.TBO_SUPPLIER_ENVIRONMENT === 'staging' ? /^(sk|rk|rkcs)_test_/ : /^(sk|rk)_live_/;
        if (!keyPattern.test(env.STRIPE_SECRET_KEY ?? ''))
          issue(
            'STRIPE_SECRET_KEY',
            'The Stripe key mode must match the hotel supplier environment.',
          );
      }
    }
    if (
      env.EMAIL_PROVIDER === 'resend' &&
      (!env.RESEND_API_KEY || !env.EMAIL_FROM || !z.email().safeParse(env.EMAIL_FROM).success)
    )
      issue('EMAIL_PROVIDER', 'Email delivery requires a key and a verified sender email.');
    if (env.TBO_BASE_URL) {
      const parsed = z.url().safeParse(env.TBO_BASE_URL);
      if (!parsed.success || new URL(env.TBO_BASE_URL).protocol !== 'https:') {
        issue('TBO_BASE_URL', 'Supplier credentials require an HTTPS endpoint.');
      } else {
        const endpoint = new URL(env.TBO_BASE_URL);
        if (
          env.TBO_SUPPLIER_ENVIRONMENT === 'production' &&
          endpoint.hostname.replace(/\.$/, '') === 'api.tbotechnology.in'
        )
          issue(
            'TBO_BASE_URL',
            'The documented TBO test endpoint cannot be used for production sales.',
          );
        if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
          issue(
            'TBO_BASE_URL',
            'Supplier endpoints cannot contain credentials, queries or fragments.',
          );
      }
    }
    for (const key of ['TBO_CATALOG_BASE_URL', 'TBO_BOOKING_LOOKUP_BASE_URL'] as const) {
      const value = env[key];
      if (!value) continue;
      const lookup = URL.parse(value);
      const primary = env.TBO_BASE_URL ? URL.parse(env.TBO_BASE_URL) : null;
      if (
        !lookup ||
        lookup.protocol !== 'https:' ||
        lookup.origin !== primary?.origin ||
        lookup.username ||
        lookup.password ||
        lookup.search ||
        lookup.hash ||
        (env.TBO_SUPPLIER_ENVIRONMENT === 'production' &&
          lookup.hostname === 'api.tbotechnology.in' &&
          lookup.pathname.replace(/\/+$/, '').toLowerCase() === '/tboholidays_hotelapi')
      ) {
        issue(
          key,
          'Use an assigned HTTPS URL on the supplier origin in the same environment, without credentials, queries or fragments.',
        );
      }
    }
    if (env.NODE_ENV === 'production') {
      if (env.HOTEL_DATA_MODE === 'mock')
        issue('HOTEL_DATA_MODE', 'Mock hotel data is forbidden in production.');
      if (!env.CLERK_SECRET_KEY && !env.CLERK_JWT_KEY)
        issue('CLERK_SECRET_KEY', 'Production requires Clerk verification credentials.');
      if (env.CLERK_SECRET_KEY?.startsWith('sk_test_'))
        issue('CLERK_SECRET_KEY', 'Use a production Clerk instance for the production API.');
      if (!env.WEB_ORIGIN.startsWith('https://')) issue('WEB_ORIGIN', 'Production requires HTTPS.');
      const parties = env.CLERK_AUTHORIZED_PARTIES.split(',');
      if (parties.some((party) => !party.startsWith('https://')))
        issue('CLERK_AUTHORIZED_PARTIES', 'Production requires explicit HTTPS origins.');
      if (!parties.includes(env.WEB_ORIGIN))
        issue(
          'CLERK_AUTHORIZED_PARTIES',
          'Include the customer web origin in the authorized parties.',
        );
      if (env.EMAIL_PROVIDER === 'resend' && env.EMAIL_FROM?.toLowerCase().endsWith('@resend.dev'))
        issue('EMAIL_FROM', 'Production requires a verified sending domain.');
      if (env.EMAIL_PROVIDER === 'resend' && !env.RESEND_WEBHOOK_SECRET)
        issue(
          'RESEND_WEBHOOK_SECRET',
          'Production email requires authenticated delivery webhooks.',
        );
    }
    if (env.HOTEL_DATA_MODE === 'mock' && (env.TBO_READS_ENABLED || env.JOBS_ENABLED))
      issue('HOTEL_DATA_MODE', 'Mock hotel data cannot enable supplier reads or background jobs.');
  });

export type Environment = z.infer<typeof environmentSchema>;

export function validateEnvironment(input: Record<string, unknown>): Environment {
  const result = environmentSchema.safeParse(input);
  if (!result.success) {
    // Never include the supplied values; config can contain passwords and tokens.
    throw new Error(
      `Invalid environment: ${result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`,
    );
  }
  return result.data;
}
