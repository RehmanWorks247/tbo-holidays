import { enUS } from '@clerk/localizations/en-US';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { authCopy } from '../auth-copy';
import { authenticationUrl } from '../auth-redirect';
import { AuthenticationForm } from './authentication-form';
import { ProtectedSession } from './protected-session';

const state = vi.hoisted(() => ({
  isLoaded: true,
  isSignedIn: false,
  failed: false,
  degraded: false,
  path: '/checkout',
  query: 'rateId=rate-123&currency=GBP',
  step: 'needs_identifier',
  strategy: 'email_code',
  firstFactors: [] as string[],
  signupMissing: [] as string[],
  redirect: '',
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.path,
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isLoaded: state.isLoaded, isSignedIn: state.isSignedIn }),
  ClerkLoaded: ({ children }: { children: ReactNode }) =>
    state.isLoaded && !state.failed ? children : null,
  ClerkLoading: ({ children }: { children: ReactNode }) =>
    !state.isLoaded && !state.failed ? children : null,
  ClerkFailed: ({ children }: { children: ReactNode }) => (state.failed ? children : null),
  ClerkDegraded: ({ children }: { children: ReactNode }) => (state.degraded ? children : null),
  useClerk: () => ({}),
  useSignIn: () => ({
    signIn: {
      status: state.step,
      identifier: 'customer@example.test',
      firstFactorVerification: { strategy: state.strategy },
      supportedFirstFactors: state.firstFactors.map((strategy) => ({ strategy })),
      supportedSecondFactors: [],
    },
  }),
  useSignUp: () => ({
    signUp: {
      id: state.signupMissing.length ? 'attempt' : undefined,
      status: 'missing_requirements',
      missingFields: state.signupMissing,
      unverifiedFields: ['email_address'],
      verifications: { emailAddress: { strategy: null } },
    },
  }),
  RedirectToSignIn: ({ redirectUrl }: { redirectUrl: string }) => {
    state.redirect = redirectUrl;
    return null;
  },
}));

beforeEach(() => {
  state.isLoaded = true;
  state.isSignedIn = false;
  state.failed = false;
  state.degraded = false;
  state.step = 'needs_identifier';
  state.strategy = 'email_code';
  state.firstFactors = [];
  state.signupMissing = [];
  state.redirect = '';
});

describe('dedicated authentication screens', () => {
  const returnUrl = '/checkout?rateId=rate-123&currency=GBP';

  it('preserves checkout when moving from sign-in to account creation', () => {
    for (const signUp of [false, true]) {
      const markup = renderToStaticMarkup(
        <AuthenticationForm signUp={signUp} copy={authCopy(enUS, signUp)} returnUrl={returnUrl} />,
      );
      expect(markup).toContain('name="email"');
      expect(markup).toContain('Continue with Google');
      expect(markup).toContain(authenticationUrl(signUp ? 'sign-in' : 'sign-up', returnUrl));
      expect(markup).not.toMatch(
        /Secured by|Powered by|Development mode|accounts\.dev|clerk-logo/i,
      );
    }
  });

  it('offers recovery and an email-code alternative from the password screen', () => {
    state.step = 'needs_first_factor';
    state.strategy = 'password';
    state.firstFactors = ['password', 'email_code', 'reset_password_email_code'];
    const form = () =>
      renderToStaticMarkup(
        <AuthenticationForm copy={authCopy(enUS, false)} returnUrl={returnUrl} />,
      );
    expect(form()).toContain('Forgot password?');
    expect(form()).toContain('Email code to customer@example.test');
    state.firstFactors = ['password'];
    expect(form()).not.toContain('Forgot password?');
  });

  it('resumes the reset-specific code screen and the new-password screen on refresh', () => {
    state.step = 'needs_first_factor';
    state.strategy = 'reset_password_email_code';
    const form = () =>
      renderToStaticMarkup(
        <AuthenticationForm copy={authCopy(enUS, false)} returnUrl={returnUrl} />,
      );
    const challenge = form();
    expect(challenge).toContain('Reset password code');
    expect(challenge).toContain('Resend');
    expect(challenge).toContain('Back');
    state.step = 'needs_new_password';
    expect(form()).toContain('autoComplete="new-password"');
  });

  it('shows a loading status before provider initialization', () => {
    state.isLoaded = false;
    const markup = renderToStaticMarkup(
      <AuthenticationForm copy={authCopy(enUS, false)} returnUrl={returnUrl} />,
    );
    expect(markup).toContain('Loading secure sign-in');
    expect(markup).toContain('role="status"');
    expect(markup).not.toContain('name="email"');
  });

  it('offers a full provider retry retaining the destination after load failure', () => {
    state.failed = true;
    const markup = renderToStaticMarkup(
      <AuthenticationForm copy={authCopy(enUS, false)} returnUrl={returnUrl} />,
    );
    expect(markup).toContain('role="alert"');
    expect(markup).toContain(authenticationUrl('sign-in', returnUrl));
    expect(markup).not.toContain('name="email"');
  });

  it('removes private contents during loading and expired sessions without rendering an inline form', () => {
    state.isLoaded = false;
    const loading = renderToStaticMarkup(<ProtectedSession>Private booking</ProtectedSession>);
    expect(loading).not.toContain('Private booking');
    expect(state.redirect).toBe('');
    state.isLoaded = true;
    const expired = renderToStaticMarkup(<ProtectedSession>Private booking</ProtectedSession>);
    expect(expired).not.toContain('Private booking');
    expect(expired).not.toContain('<form');
    expect(expired).toContain('Continue to sign in');
    expect(state.redirect).toBe(returnUrl);
    state.isSignedIn = true;
    expect(renderToStaticMarkup(<ProtectedSession>Private booking</ProtectedSession>)).toBe(
      'Private booking',
    );
  });
});
