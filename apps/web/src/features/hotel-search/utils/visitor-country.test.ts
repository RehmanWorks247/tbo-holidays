import { describe, expect, it } from 'vitest';

import { browserCountry, requestCountry } from './visitor-country';

describe('visitor country for hotel rates', () => {
  it('accepts a valid location header and skips unavailable or malformed codes', () => {
    expect(requestCountry(new Headers({ 'x-vercel-ip-country': 'pk', 'cf-ipcountry': 'AE' }))).toBe(
      'PK',
    );
    expect(requestCountry(new Headers({ 'x-vercel-ip-country': 'UK', 'cf-ipcountry': 'ie' }))).toBe(
      'IE',
    );
    expect(
      requestCountry(new Headers({ 'cf-ipcountry': 'XX', 'cloudfront-viewer-country': 'CA' })),
    ).toBe('CA');
    expect(
      requestCountry(new Headers({ 'cf-ipcountry': 'T1', 'x-vercel-ip-country': 'GB,US' })),
    ).toBeUndefined();
    expect(requestCountry(new Headers({ 'accept-language': 'en-GB' }))).toBeUndefined();
  });

  it.each([
    ['Asia/Karachi', 'PK'],
    ['Asia/Kolkata', 'IN'],
    ['Asia/Calcutta', 'IN'],
    ['Asia/Dubai', 'AE'],
    ['Europe/Dublin', 'IE'],
    ['America/Los_Angeles', 'US'],
  ])('prefers the local time zone %s over the browser language', (zone, expected) => {
    expect(browserCountry(zone, ['en-GB'])).toBe(expected);
  });

  it('uses explicit browser regions then the storefront when no zone maps to a country', () => {
    expect(browserCountry('UTC', ['en', 'en-PK'])).toBe('PK');
    expect(browserCountry('Etc/GMT+4', ['en_UK', 'es-419', 'es-MX'])).toBe('MX');
    expect(browserCountry('unknown', ['en', 'en-ZZ'])).toBe('GB');
    expect(browserCountry('UTC', [])).toBe('GB');
  });
});
