const inMemoryKeys = new Map<string, string>();

export function existingIdempotencyKey(scope: string): string | undefined {
  const storageKey = `stayline:operation:${scope}`;
  try {
    return window.localStorage.getItem(storageKey) ?? inMemoryKeys.get(scope);
  } catch {
    return inMemoryKeys.get(scope);
  }
}

/** Reuse a key after a timeout or reload. Persist only operation IDs, never guests or tokens. */
export function getIdempotencyKey(scope: string): string {
  const storageKey = `stayline:operation:${scope}`;
  const existing = existingIdempotencyKey(scope);
  if (existing) return existing;
  const created = crypto.randomUUID();
  inMemoryKeys.set(scope, created);
  try {
    window.localStorage.setItem(storageKey, created);
  } catch {
    // The in-memory key still identifies the original checkout in this tab.
  }
  return created;
}

export function validateCheckoutRedirect(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
  ) {
    throw new Error('The payment service returned an invalid checkout address.');
  }
  return url.href;
}
