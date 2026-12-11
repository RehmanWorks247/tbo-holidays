const FALLBACK_RETURN_URL = '/account';
const LOCAL_ORIGIN = 'https://local.invalid';
const AUTH_PATH = /^\/(?:sign-in|sign-up)(?:\/|$)/i;
const hasUnsafeCharacters = (value: string) =>
  Array.from(value).some((character) => character.charCodeAt(0) <= 32 || character === '\\');

/** Only return to this app, never an untrusted origin or another auth screen. */
export function safeReturnUrl(value: unknown, origin?: string): string {
  if (typeof value !== 'string' || !value || value.length > 8192 || hasUnsafeCharacters(value)) {
    return FALLBACK_RETURN_URL;
  }
  const relative = value.startsWith('/') && !value.startsWith('//');
  if (!relative && (!origin || !/^https?:\/\//i.test(value))) return FALLBACK_RETURN_URL;
  try {
    const base = new URL(origin ?? LOCAL_ORIGIN);
    const url = new URL(value, base);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.origin !== base.origin ||
      url.username ||
      url.password
    ) {
      return FALLBACK_RETURN_URL;
    }
    const path = decodeURIComponent(url.pathname);
    if (path.startsWith('//') || hasUnsafeCharacters(path) || AUTH_PATH.test(path)) {
      return FALLBACK_RETURN_URL;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return FALLBACK_RETURN_URL;
  }
}

export function authenticationUrl(kind: 'sign-in' | 'sign-up', returnUrl?: string): string {
  return `/${kind}?redirect_url=${encodeURIComponent(safeReturnUrl(returnUrl))}`;
}

/** A back link must not immediately send an anonymous customer back through auth. */
export function browsingReturnUrl(returnUrl: string): string {
  const safe = safeReturnUrl(returnUrl);
  if (/^\/holidays\/review(?:\/|\?|#|$)/.test(safe)) return '/holidays';
  if (/^\/flights\/review(?:\/|\?|#|$)/.test(safe)) return '/flights';
  return /^\/(?:account|favorites|bookings?|checkout|admin)(?:\/|\?|#|$)/.test(safe)
    ? '/hotels'
    : safe;
}
