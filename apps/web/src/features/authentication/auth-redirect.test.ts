import { describe, expect, it } from 'vitest';

import { authenticationUrl, browsingReturnUrl, safeReturnUrl } from './auth-redirect';

describe('authentication return destinations', () => {
  it.each([
    '/checkout?rateId=rate-123&currency=GBP',
    '/favorites?save=hotel-123',
    '/hotels?destination=New+York&page=2#results',
    '/booking/booking-123',
  ])('retains the complete local customer journey %s', (destination) => {
    expect(safeReturnUrl(destination)).toBe(destination);
    const signIn = new URL(authenticationUrl('sign-in', destination), 'https://holidays.example');
    expect(signIn.pathname).toBe('/sign-in');
    expect(signIn.searchParams.get('redirect_url')).toBe(destination);
    const signUp = new URL(
      authenticationUrl('sign-up', signIn.searchParams.get('redirect_url')!),
      signIn.origin,
    );
    expect(signUp.pathname).toBe('/sign-up');
    expect(signUp.searchParams.get('redirect_url')).toBe(destination);
  });

  it('accepts Clerk middleware absolute returns only on the request origin', () => {
    expect(
      safeReturnUrl('https://holidays.example/checkout?rateId=123', 'https://holidays.example'),
    ).toBe('/checkout?rateId=123');
    expect(safeReturnUrl('http://localhost:3000/favorites?save=123', 'http://localhost:3000')).toBe(
      '/favorites?save=123',
    );
    expect(safeReturnUrl('https://holidays.example/account')).toBe('/account');
  });

  it.each([
    undefined,
    ['/', '/checkout'],
    '',
    'https://evil.example/checkout',
    '//evil.example/checkout',
    '//holidays.example/account',
    'https://holidays.example.evil.example/account',
    'https://user:password@holidays.example/account',
    'javascript:alert(1)',
    '/\\evil.example',
    '/%5Cevil.example',
    '/%2F%2Fevil.example',
    '/%0aaccount',
    '/broken%zz',
    '/sign-in',
    '/sign-up/verify-email?redirect_url=/checkout',
    '/%73ign-in',
    '/hotels/../sign-in',
    '/sign-in?redirect_url=https://evil.example',
  ])('rejects unsafe or looping destination %j', (destination) => {
    expect(safeReturnUrl(destination, 'https://holidays.example')).toBe('/account');
  });

  it('returns to browsing without bouncing through another protected screen', () => {
    expect(browsingReturnUrl('/checkout?rateId=123')).toBe('/hotels');
    expect(browsingReturnUrl('/favorites?save=123')).toBe('/hotels');
    expect(browsingReturnUrl('/bookings?view=past')).toBe('/hotels');
    expect(browsingReturnUrl('/hotels?destination=London')).toBe('/hotels?destination=London');
    expect(browsingReturnUrl('/')).toBe('/');
  });
});
