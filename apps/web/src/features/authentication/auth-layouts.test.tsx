import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SignInPage from '@/app/(auth)/sign-in/[[...sign-in]]/page';
import ProtectedLayout from '@/app/(protected)/layout';
import PublicLayout from '@/app/(public)/layout';

const state = vi.hoisted(() => ({
  configured: true,
  userId: null as string | null,
  path: '/checkout?rateId=123',
  returnUrl: '',
}));
vi.mock('@/config/server-env', () => ({
  getServerEnvironment: () => ({ authEnabled: state.configured }),
  getCustomerInformation: () => ({}),
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: state.userId }) }));
vi.mock('@/lib/request-locale', () => ({ getRequestLocale: async () => 'en-US' }));
vi.mock('next/headers', () => ({
  headers: async () =>
    new Headers({ 'x-app-path': state.path, 'x-app-origin': 'https://holidays.example' }),
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock('@/components/shared/site-header', () => ({
  SiteHeader: () => <header>Marketing navigation</header>,
}));
vi.mock('@/components/shared/site-footer', () => ({
  SiteFooter: () => <footer>Marketing footer</footer>,
}));
vi.mock('@/components/shared/configuration-required', () => ({
  ConfigurationRequired: () => <p>Sign-in unavailable</p>,
}));
vi.mock('@/features/authentication/components/protected-session', () => ({
  ProtectedSession: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/features/authentication/components/authentication-form', () => ({
  AuthenticationForm: ({ returnUrl }: { returnUrl: string }) => {
    state.returnUrl = returnUrl;
    return <form aria-label="Secure sign-in" />;
  },
}));

beforeEach(() => {
  state.configured = true;
  state.userId = null;
  state.returnUrl = '';
});

describe('authentication route boundaries', () => {
  it('preserves the protected destination in the server fallback redirect', async () => {
    await expect(ProtectedLayout({ children: 'Private booking' })).rejects.toThrow(
      'redirect:/sign-in?redirect_url=%2Fcheckout%3FrateId%3D123',
    );
  });

  it('never reveals protected children with missing authentication configuration', async () => {
    state.configured = false;
    const markup = renderToStaticMarkup(await ProtectedLayout({ children: 'Private booking' }));
    expect(markup).toContain('Sign-in unavailable');
    expect(markup).not.toContain('Private booking');
    expect(markup).not.toContain('<form');
  });

  it('uses one consistent site shell for public and authenticated pages', async () => {
    state.userId = 'user_test';
    for (const component of [
      <PublicLayout key="public">Public page</PublicLayout>,
      await ProtectedLayout({ children: 'Private page' }),
    ]) {
      const markup = renderToStaticMarkup(component);
      expect(markup.match(/Marketing navigation/g)).toHaveLength(1);
      expect(markup.match(/Marketing footer/g)).toHaveLength(1);
      expect(markup.match(/id="main-content"/g)).toHaveLength(1);
    }
  });

  it('renders sign-in as its own screen and normalizes a same-origin Clerk return', async () => {
    const markup = renderToStaticMarkup(
      await SignInPage({
        searchParams: Promise.resolve({
          redirect_url: 'https://holidays.example/checkout?rateId=123',
        }),
      }),
    );
    expect(markup).not.toContain('Marketing navigation');
    expect(markup).not.toContain('Marketing footer');
    expect(markup).toContain('Best Holidays home');
    expect(markup).toContain('Back to browsing');
    expect(markup.match(/id="main-content"/g)).toHaveLength(1);
    expect(state.returnUrl).toBe('/checkout?rateId=123');
  });

  it('overrides an attacker-supplied external auth return before mounting the provider form', async () => {
    renderToStaticMarkup(
      await SignInPage({
        searchParams: Promise.resolve({ redirect_url: 'https://evil.example/steal-session' }),
      }),
    );
    expect(state.returnUrl).toBe('/account');
  });
});
