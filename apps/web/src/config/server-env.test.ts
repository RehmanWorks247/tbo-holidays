import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const settings = vi.hoisted(() => ({ clerkPublishableKey: undefined as string | undefined }));
vi.mock('./env', () => ({ publicEnvironment: settings }));

import { getCustomerInformation, getServerEnvironment } from './server-env';

afterEach(() => {
  vi.unstubAllEnvs();
  settings.clerkPublishableKey = undefined;
});

describe('web authentication configuration', () => {
  it('keeps public browsing available when credentials are absent', () => {
    vi.stubEnv('CLERK_SECRET_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    expect(getServerEnvironment().authEnabled).toBe(false);
  });

  it.each([
    ['pk_test_fixture', 'sk_live_fixture'],
    ['pk_live_fixture', 'sk_test_fixture'],
  ])('rejects mismatched key environments', (publishable, secret) => {
    settings.clerkPublishableKey = publishable;
    vi.stubEnv('CLERK_SECRET_KEY', secret);
    expect(() => getServerEnvironment()).toThrow('same environment');
  });

  it.each(['', 'http://localhost:3000', 'https://example.test/not-an-origin'])(
    'requires a configured HTTPS site origin for live authentication',
    (site) => {
      settings.clerkPublishableKey = 'pk_live_fixture';
      vi.stubEnv('CLERK_SECRET_KEY', 'sk_live_fixture');
      vi.stubEnv('NEXT_PUBLIC_SITE_URL', site);
      expect(() => getServerEnvironment()).toThrow('NEXT_PUBLIC_SITE_URL');
    },
  );

  it('restricts signed-in requests to the same canonical origin as the public site', () => {
    settings.clerkPublishableKey = 'pk_live_fixture';
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_live_fixture');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://hotels.example.test/');
    expect(getServerEnvironment()).toEqual({
      authEnabled: true,
      authorizedParties: ['https://hotels.example.test'],
    });
  });
});

describe('customer help and policy configuration', () => {
  it('accepts the official agency review widget and rejects other frame origins', () => {
    const path =
      '/trustboxes/0123456789abcdef01234567/index.html?businessunitId=1234567890abcdef12345678';
    vi.stubEnv('CUSTOMER_TRUSTPILOT_WIDGET_URL', 'https://widget.trustpilot.com' + path);
    expect(getCustomerInformation().trustpilotWidgetUrl).toContain(path);
    vi.stubEnv('CUSTOMER_TRUSTPILOT_WIDGET_URL', 'https://example.com' + path);
    expect(() => getCustomerInformation()).toThrow('Trustpilot');
  });
  it('uses the supplied public mailbox and approved HTTPS terms', () => {
    vi.stubEnv('CUSTOMER_SUPPORT_EMAIL', 'support@example.test');
    vi.stubEnv('CUSTOMER_TERMS_URL', 'https://example.test/terms');
    vi.stubEnv('CUSTOMER_NEWSLETTER_URL', 'https://lists.example.test/umrah');
    expect(getCustomerInformation()).toMatchObject({
      supportEmail: 'support@example.test',
      termsUrl: 'https://example.test/terms',
      newsletterUrl: 'https://lists.example.test/umrah',
    });
    vi.stubEnv('CUSTOMER_PRIVACY_URL', 'http://example.test/insecure');
    expect(() => getCustomerInformation()).toThrow('policy URLs');
  });
});
