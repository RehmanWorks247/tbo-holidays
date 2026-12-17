export function contentSecurityPolicy(
  nonce: string,
  apiUrl: string,
  clerkKey: string | undefined,
  development: boolean,
  trustpilotWidget = false,
): string {
  const apiOrigin = apiUrl === '/api/v1' ? '' : new URL(apiUrl).origin;
  let clerkOrigin = '';
  if (clerkKey) {
    try {
      const host = atob(clerkKey.split('_')[2] ?? '').replace(/\$$/, '');
      if (/^[a-zA-Z0-9.-]+$/.test(host)) clerkOrigin = `https://${host}`;
    } catch {
      clerkOrigin = '';
    }
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${apiOrigin} ${clerkOrigin} https://*.clerk.accounts.dev https://*.clerk.com https://*.protect.clerk.com:* https://clerk-telemetry.com https://*.clerk-telemetry.com https://challenges.cloudflare.com${development ? ' ws: wss:' : ''}`,
    `frame-src https://www.openstreetmap.org${trustpilotWidget ? ' https://widget.trustpilot.com' : ''} ${clerkOrigin} https://*.clerk.accounts.dev https://*.clerk.com https://*.protect.clerk.com https://challenges.cloudflare.com`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
