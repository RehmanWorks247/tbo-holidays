import { describe, expect, it } from 'vitest';

import { validateEnvironment } from './environment';

const infrastructure = {
  DATABASE_URL: 'postgresql://local:local@localhost/test',
  REDIS_URL: 'redis://localhost:6379',
};
describe('environment validation', () => {
  it('requires the matching PayPal merchant app and supplier environment', () => {
    const input = {
      DATABASE_URL: 'postgresql://localhost/test',
      REDIS_URL: 'redis://localhost',
      PAYMENT_PROVIDER: 'paypal',
      PAYPAL_CLIENT_ID: 'fixture',
      PAYPAL_CLIENT_SECRET: 'fixture',
      PAYPAL_MERCHANT_ID: 'fixture',
      PAYPAL_WEBHOOK_ID: 'fixture',
      TBO_SUPPLIER_ENVIRONMENT: 'staging',
      TBO_BOOKINGS_ENABLED: 'true',
      TBO_READS_ENABLED: 'true',
      TBO_BASE_URL: 'https://example.test',
      TBO_USERNAME: 'fixture',
      TBO_PASSWORD: 'fixture',
      JOBS_ENABLED: 'true',
    };
    expect(validateEnvironment(input).PAYPAL_ENVIRONMENT).toBe('sandbox');
    expect(() => validateEnvironment({ ...input, PAYPAL_ENVIRONMENT: 'live' })).toThrow(
      'PAYPAL_ENVIRONMENT',
    );
    expect(() => validateEnvironment({ ...input, PAYPAL_WEBHOOK_ID: '' })).toThrow(
      'PAYPAL_WEBHOOK_ID',
    );
  });
  it('requires an explicit package collection gate, original agency, merchant, matching Stripe mode and durable receipts', () => {
    expect(validateEnvironment(infrastructure).TBO_PACKAGE_PAYMENTS_ENABLED).toBe(false);
    const settings = {
      ...infrastructure,
      TBO_PACKAGE_PAYMENTS_ENABLED: 'true',
      TBO_SUPPLIER_ENVIRONMENT: 'staging',
      TBO_PACKAGE_AGENCY_ID: 'agency',
      TBO_PACKAGE_STRIPE_ACCOUNT_ID: 'acct_testAgency',
      JOBS_ENABLED: 'true',
      PAYMENT_PROVIDER: 'stripe',
      STRIPE_SECRET_KEY: 'sk_test_fixture',
      STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
      EMAIL_PROVIDER: 'resend',
      EMAIL_FROM: 'test@example.test',
      RESEND_API_KEY: 're_fixture',
      RESEND_WEBHOOK_SECRET: 'whsec_fixture',
    };
    expect(validateEnvironment(settings).TBO_PACKAGE_PAYMENTS_ENABLED).toBe(true);
    for (const changes of [
      { TBO_PACKAGE_AGENCY_ID: '' },
      { TBO_PACKAGE_STRIPE_ACCOUNT_ID: '' },
      { TBO_SUPPLIER_ENVIRONMENT: '' },
      { STRIPE_SECRET_KEY: 'sk_live_fixture' },
      { TBO_SUPPLIER_ENVIRONMENT: 'production' },
      { EMAIL_PROVIDER: 'disabled' },
      { JOBS_ENABLED: 'false' },
    ])
      expect(() => validateEnvironment({ ...settings, ...changes })).toThrow();
    expect(
      validateEnvironment({
        ...settings,
        TBO_SUPPLIER_ENVIRONMENT: 'production',
        STRIPE_SECRET_KEY: 'sk_live_fixture',
      }).TBO_PACKAGE_PAYMENTS_ENABLED,
    ).toBe(true);
  });
  it('isolates Air staging credentials, reads and test-mode checkout', () => {
    const base = validateEnvironment(infrastructure);
    expect(base.TBO_AIR_READS_ENABLED).toBe(false);
    expect(base.TBO_AIR_BOOKINGS_ENABLED).toBe(false);
    expect(() =>
      validateEnvironment({
        ...infrastructure,
        TBO_AIR_READS_ENABLED: 'true',
        TBO_USERNAME: 'hotel',
        TBO_PASSWORD: 'fixture',
      }),
    ).toThrow('TBO_AIR_READS_ENABLED');
    const air = {
      ...infrastructure,
      TBO_AIR_READS_ENABLED: 'true',
      TBO_AIR_USERNAME: 'air',
      TBO_AIR_PASSWORD: 'fixture',
      TBO_AIR_SERVER_IP: '192.0.2.10',
    };
    expect(validateEnvironment(air).TBO_AIR_READS_ENABLED).toBe(true);
    expect(() => validateEnvironment({ ...air, TBO_AIR_SERVER_IP: 'invalid' })).toThrow(
      'TBO_AIR_SERVER_IP',
    );
    expect(() => validateEnvironment({ ...air, TBO_AIR_BOOKINGS_ENABLED: 'true' })).toThrow(
      'durable jobs',
    );
    const checkout = {
      ...air,
      TBO_AIR_BOOKINGS_ENABLED: 'true',
      JOBS_ENABLED: 'true',
      PAYMENT_PROVIDER: 'stripe',
      STRIPE_WEBHOOK_SECRET: 'fixture',
    };
    expect(() =>
      validateEnvironment({ ...checkout, STRIPE_SECRET_KEY: 'sk_live_fixture' }),
    ).toThrow('Stripe test key');
    expect(
      validateEnvironment({ ...checkout, STRIPE_SECRET_KEY: 'sk_test_fixture' })
        .TBO_BOOKINGS_ENABLED,
    ).toBe(false);
  });
  it('pairs the assigned production Air endpoints with live checkout and an independent refund queue', () => {
    const production = {
      ...infrastructure,
      TBO_AIR_ENVIRONMENT: 'production',
      TBO_AIR_READS_ENABLED: 'true',
      TBO_AIR_USERNAME: 'air',
      TBO_AIR_PASSWORD: 'fixture',
      TBO_AIR_SERVER_IP: '192.0.2.10',
      TBO_AIR_AUTH_URL: 'https://auth.air.example/ValidateAgency',
      TBO_AIR_INVENTORY_BASE_URL: 'https://inventory.air.example/availability',
      TBO_AIR_BOOKING_BASE_URL: 'https://sales.air.example/booking',
    };
    expect(validateEnvironment(production).TBO_AIR_BOOKINGS_ENABLED).toBe(false);
    for (const key of [
      'TBO_AIR_AUTH_URL',
      'TBO_AIR_INVENTORY_BASE_URL',
      'TBO_AIR_BOOKING_BASE_URL',
    ])
      expect(() => validateEnvironment({ ...production, [key]: '' })).toThrow(key);
    for (const endpoint of [
      'http://prod.example',
      'https://user@prod.example',
      'https://prod.example/?key=fixture',
      'https://prod.example/#fragment',
      'https://api-stage.tboair.com/',
    ])
      expect(() =>
        validateEnvironment({ ...production, TBO_AIR_INVENTORY_BASE_URL: endpoint }),
      ).toThrow('TBO_AIR_INVENTORY_BASE_URL');
    expect(() => validateEnvironment({ ...production, TBO_AIR_ENVIRONMENT: 'staging' })).toThrow(
      'TBO_AIR_ENVIRONMENT',
    );
    const sales = {
      ...production,
      TBO_AIR_BOOKINGS_ENABLED: 'true',
      JOBS_ENABLED: 'true',
      PAYMENT_PROVIDER: 'stripe',
      STRIPE_WEBHOOK_SECRET: 'fixture',
      STRIPE_SECRET_KEY: 'sk_live_fixture',
    };
    expect(validateEnvironment(sales).TBO_AIR_BOOKINGS_ENABLED).toBe(true);
    expect(() => validateEnvironment({ ...sales, STRIPE_SECRET_KEY: 'sk_test_fixture' })).toThrow(
      'Stripe live key',
    );
    expect(() => validateEnvironment({ ...sales, PAYMENT_PROVIDER: 'disabled' })).toThrow(
      'PAYMENT_PROVIDER',
    );
    expect(() => validateEnvironment({ ...sales, TBO_AIR_REFUNDS_ENABLED: 'true' })).toThrow(
      'TBO_AIR_REFUND_URL',
    );
    expect(
      validateEnvironment({
        ...sales,
        TBO_AIR_REFUNDS_ENABLED: 'true',
        TBO_AIR_REFUND_URL: 'https://queue.air.example/refund',
      }).TBO_AIR_REFUNDS_ENABLED,
    ).toBe(true);
  });
  it('validates bounded catalogue refresh and availability deadlines', () => {
    const config = validateEnvironment(infrastructure);
    expect(config.TBO_CATALOG_COUNTRIES).toBe('SA,AE,GB,TR,ID,PK');
    expect(config.TBO_CATALOG_TTL_SECONDS).toBe(1296000);
    expect(config.TBO_CATALOG_SYNC_ENABLED).toBe(false);
    expect(config.TBO_CATALOG_COMPLETE_RESPONSE_VERIFIED).toBe(false);
    expect(config.TBO_BOOK_TIMEOUT_MS).toBe(120000);
    expect(() => validateEnvironment({ ...infrastructure, TBO_BOOK_TIMEOUT_MS: '120001' })).toThrow(
      'TBO_BOOK_TIMEOUT_MS',
    );
    expect(config.TBO_SEARCH_TIMEOUT_MS).toBe(90000);
    expect(() =>
      validateEnvironment({ ...infrastructure, TBO_CATALOG_COUNTRIES: 'GB,not-a-country' }),
    ).toThrow('TBO_CATALOG_COUNTRIES');
    expect(() => validateEnvironment({ ...infrastructure, TBO_CATALOG_TTL_SECONDS: '0' })).toThrow(
      'TBO_CATALOG_TTL_SECONDS',
    );
    expect(() =>
      validateEnvironment({ ...infrastructure, TBO_SEARCH_TIMEOUT_MS: '120001' }),
    ).toThrow('TBO_SEARCH_TIMEOUT_MS');
  });
  it('defaults to live and rejects production or externally active mock mode', () => {
    expect(validateEnvironment(infrastructure).HOTEL_DATA_MODE).toBe('live');
    expect(
      validateEnvironment({ ...infrastructure, HOTEL_DATA_MODE: 'mock' }).HOTEL_DATA_MODE,
    ).toBe('mock');
    expect(() =>
      validateEnvironment({ ...infrastructure, HOTEL_DATA_MODE: 'mock', NODE_ENV: 'production' }),
    ).toThrow('forbidden in production');
    expect(() =>
      validateEnvironment({ ...infrastructure, HOTEL_DATA_MODE: 'mock', JOBS_ENABLED: 'true' }),
    ).toThrow('cannot enable');
  });
  it('allows public local development but never turns string false into true', () => {
    const config = validateEnvironment({
      ...infrastructure,
      JOBS_ENABLED: 'false',
      TBO_READS_ENABLED: 'false',
    });
    expect(config.JOBS_ENABLED).toBe(false);
    expect(config.TBO_READS_ENABLED).toBe(false);
    expect(config.TBO_HOTEL_PAYMENT_MODE).toBe('Limit');
  });
  it.each(['NewCard', 'SavedCard'])(
    'requires an independent, environment-matched Issuing credential for %s',
    (mode) => {
      const staging = {
        ...infrastructure,
        TBO_BASE_URL: 'https://api.tbotechnology.in/HotelAPI',
        TBO_SUPPLIER_ENVIRONMENT: 'staging',
        TBO_USERNAME: 'test-agent',
        TBO_PASSWORD: 'fixture',
        TBO_READS_ENABLED: 'true',
        TBO_HOTEL_PAYMENT_MODE: mode,
        TBO_SAVED_CARD_VERIFIED: mode === 'SavedCard' ? 'true' : 'false',
        TBO_ISSUING_CARD_ID: 'ic_fixture',
        TBO_ISSUING_SECRET_KEY: 'rk_test_issuer',
        STRIPE_SECRET_KEY: 'rk_test_checkout',
      };
      if (mode === 'SavedCard')
        expect(() => validateEnvironment({ ...staging, TBO_SAVED_CARD_VERIFIED: 'false' })).toThrow(
          'TBO_SAVED_CARD_VERIFIED',
        );
      expect(validateEnvironment(staging)).toMatchObject({
        TBO_HOTEL_PAYMENT_MODE: mode,
        TBO_BOOKINGS_ENABLED: false,
      });
      for (const changes of [
        { TBO_HOTEL_PAYMENT_MODE: 'Card' },
        { TBO_READS_ENABLED: 'false' },
        { TBO_SUPPLIER_ENVIRONMENT: '' },
      ])
        expect(() => validateEnvironment({ ...staging, ...changes })).toThrow(
          'TBO_HOTEL_PAYMENT_MODE',
        );
      for (const cardId of ['', 'pm_checkout', 'ic_fixture?expand[]=number'])
        expect(() => validateEnvironment({ ...staging, TBO_ISSUING_CARD_ID: cardId })).toThrow(
          'TBO_ISSUING_CARD_ID',
        );
      for (const key of ['', 'sk_test_issuer', 'rk_live_issuer', staging.STRIPE_SECRET_KEY]) {
        const check = () => validateEnvironment({ ...staging, TBO_ISSUING_SECRET_KEY: key });
        expect(check).toThrow('TBO_ISSUING_SECRET_KEY');
        if (key) expect(check).not.toThrow(key);
      }
      const production = {
        ...staging,
        TBO_SUPPLIER_ENVIRONMENT: 'production',
        TBO_BASE_URL: 'https://supplier.example.test/HotelAPI',
        TBO_BOOKINGS_ENABLED: 'true',
        JOBS_ENABLED: 'true',
        PAYMENT_PROVIDER: 'stripe',
        STRIPE_SECRET_KEY: 'rk_live_checkout',
        STRIPE_WEBHOOK_SECRET: 'fixture',
      };
      expect(() => validateEnvironment(production)).toThrow('TBO_ISSUING_SECRET_KEY');
      const live = { ...production, TBO_ISSUING_SECRET_KEY: 'rk_live_issuer' };
      expect(validateEnvironment(live).TBO_HOTEL_PAYMENT_MODE).toBe(mode);
      for (const path of ['TBOHolidays_HotelAPI/', 'HotelAPI'])
        expect(() =>
          validateEnvironment({ ...live, TBO_BASE_URL: 'https://api.tbotechnology.in/' + path }),
        ).toThrow('TBO_BASE_URL');
    },
  );
  it('pairs hosted payment mode with the selected supplier environment', () => {
    const checkout = {
      ...infrastructure,
      TBO_READS_ENABLED: 'true',
      TBO_BOOKINGS_ENABLED: 'true',
      JOBS_ENABLED: 'true',
      TBO_USERNAME: 'test-agent',
      TBO_PASSWORD: 'fixture',
      TBO_BASE_URL: 'https://api.tbotechnology.in/TBOHolidays_HotelAPI/',
      PAYMENT_PROVIDER: 'stripe',
      STRIPE_WEBHOOK_SECRET: 'fixture',
      STRIPE_SECRET_KEY: 'rk_test_fixture',
    };
    expect(() => validateEnvironment(checkout)).toThrow('TBO_SUPPLIER_ENVIRONMENT');
    const staging = { ...checkout, TBO_SUPPLIER_ENVIRONMENT: 'staging' };
    expect(validateEnvironment(staging).PAYMENT_PROVIDER).toBe('stripe');
    expect(
      validateEnvironment({ ...staging, STRIPE_SECRET_KEY: 'rkcs_test_fixture' }).PAYMENT_PROVIDER,
    ).toBe('stripe');
    expect(() => validateEnvironment({ ...staging, STRIPE_SECRET_KEY: 'sk_live_fixture' })).toThrow(
      'STRIPE_SECRET_KEY',
    );
    const production = {
      ...checkout,
      TBO_SUPPLIER_ENVIRONMENT: 'production',
      STRIPE_SECRET_KEY: 'sk_live_fixture',
    };
    expect(() => validateEnvironment(production)).toThrow('TBO_BASE_URL');
    expect(() =>
      validateEnvironment({
        ...production,
        TBO_BASE_URL: 'https://supplier.example.test',
        STRIPE_SECRET_KEY: 'sk_test_fixture',
      }),
    ).toThrow('STRIPE_SECRET_KEY');
    expect(
      validateEnvironment({ ...production, TBO_BASE_URL: 'https://supplier.example.test' })
        .PAYMENT_PROVIDER,
    ).toBe('stripe');
  });
  it('accepts only an explicitly configured same-origin HTTPS supplier booking-report path', () => {
    const base = { ...infrastructure, TBO_BASE_URL: 'https://supplier.example.test/test' };
    expect(
      validateEnvironment({
        ...base,
        TBO_BOOKING_LOOKUP_BASE_URL: 'https://supplier.example.test/reports',
      }).TBO_BOOKING_LOOKUP_BASE_URL,
    ).toBe('https://supplier.example.test/reports');
    for (const lookup of [
      'https://reports.example.test',
      'http://supplier.example.test/reports',
      'https://u:p@supplier.example.test/reports',
      'https://supplier.example.test/reports?q=x',
      'https://supplier.example.test/reports#x',
    ]) {
      expect(() => validateEnvironment({ ...base, TBO_BOOKING_LOOKUP_BASE_URL: lookup })).toThrow(
        'TBO_BOOKING_LOOKUP_BASE_URL',
      );
    }
    expect(() =>
      validateEnvironment({
        ...infrastructure,
        TBO_SUPPLIER_ENVIRONMENT: 'production',
        TBO_BASE_URL: 'https://api.tbotechnology.in/HotelAPI',
        TBO_BOOKING_LOOKUP_BASE_URL: 'https://api.tbotechnology.in/TBOHolidays_HotelAPI',
      }),
    ).toThrow('TBO_BOOKING_LOOKUP_BASE_URL');
  });
  it('rejects unconfigured production authentication and insecure supplier transports', () => {
    expect(() => validateEnvironment({ ...infrastructure, NODE_ENV: 'production' })).toThrow(
      'Production requires',
    );
    expect(() =>
      validateEnvironment({ ...infrastructure, TBO_BASE_URL: 'http://supplier.test' }),
    ).toThrow('HTTPS');
    expect(() => validateEnvironment({ ...infrastructure, TBO_READS_ENABLED: 'true' })).toThrow(
      'credentials',
    );
  });
  it('uses canonical customer origins for CORS and authorized sessions', () => {
    const config = validateEnvironment({
      ...infrastructure,
      WEB_ORIGIN: 'https://BOOK.example.test:443/',
      CLERK_AUTHORIZED_PARTIES: 'https://book.example.test/, https://preview.example.test',
    });
    expect(config.WEB_ORIGIN).toBe('https://book.example.test');
    expect(config.CLERK_AUTHORIZED_PARTIES).toBe(
      'https://book.example.test,https://preview.example.test',
    );
  });
  it.each([
    'invalid',
    'ftp://example.test',
    'https://user@example.test',
    'https://*.example.test',
    'https://example.test/trips',
    'https://example.test/?q=x',
    'https://example.test/#x',
  ])('rejects invalid customer and session origins without echoing them', (value) => {
    for (const key of ['WEB_ORIGIN', 'CLERK_AUTHORIZED_PARTIES']) {
      expect(() => validateEnvironment({ ...infrastructure, [key]: value })).toThrow(key);
      expect(() => validateEnvironment({ ...infrastructure, [key]: value })).not.toThrow(value);
    }
  });
  it('requires a matching customer origin and production verification credentials at deployment', () => {
    const origin = 'https://book.example.test';
    const production = {
      ...infrastructure,
      NODE_ENV: 'production',
      WEB_ORIGIN: origin,
      CLERK_AUTHORIZED_PARTIES: origin,
      CLERK_JWT_KEY: 'example-public-key',
    };
    expect(validateEnvironment(production).WEB_ORIGIN).toBe(origin);
    expect(() =>
      validateEnvironment({ ...production, CLERK_SECRET_KEY: 'sk_test_example' }),
    ).toThrow('Use a production Clerk instance');
    expect(() =>
      validateEnvironment({
        ...production,
        CLERK_AUTHORIZED_PARTIES: 'https://other.example.test',
      }),
    ).toThrow('Include the customer web origin');
    expect(() =>
      validateEnvironment({
        ...production,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 'example',
        EMAIL_FROM: 'receipts@example.test',
      }),
    ).toThrow('RESEND_WEBHOOK_SECRET');
    expect(() =>
      validateEnvironment({
        ...production,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 'example',
        EMAIL_FROM: 'onboarding@resend.dev',
        RESEND_WEBHOOK_SECRET: 'whsec_fixture',
      }),
    ).toThrow('EMAIL_FROM');
  });
  it('rejects an enabled catalogue sync with disabled supplier reads', () => {
    expect(() =>
      validateEnvironment({ ...infrastructure, TBO_CATALOG_SYNC_ENABLED: 'true' }),
    ).toThrow('Catalogue synchronization requires');
  });
  it('never repeats supplied secret values in validation errors', () => {
    try {
      validateEnvironment({ ...infrastructure, DATABASE_URL: 'confidential-connection-value' });
    } catch (error) {
      expect(String(error)).not.toContain('confidential-connection-value');
    }
  });
  it('accepts an assigned HTTPS base path but rejects credentials or parameters in the URL', () => {
    expect(
      validateEnvironment({
        ...infrastructure,
        TBO_BASE_URL: 'https://supplier.example.test/HotelAPI/',
      }).TBO_BASE_URL,
    ).toBe('https://supplier.example.test/HotelAPI/');
    for (const value of [
      'https://user:private-value@supplier.example.test/HotelAPI',
      'https://supplier.example.test/HotelAPI?token=private-value',
      'https://supplier.example.test/HotelAPI#private-value',
    ]) {
      expect(() => validateEnvironment({ ...infrastructure, TBO_BASE_URL: value })).toThrow(
        'Supplier endpoints cannot contain',
      );
      try {
        validateEnvironment({ ...infrastructure, TBO_BASE_URL: value });
      } catch (error) {
        expect(String(error)).not.toContain('private-value');
      }
    }
  });
});
