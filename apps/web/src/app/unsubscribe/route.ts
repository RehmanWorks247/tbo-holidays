import { unsubscribeSchema } from '@hotel/contracts';

import { notificationsApi } from '@/services/api/notifications.api';

function page(message: string, status = 200, confirm = false) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Best Holidays · Email preferences</title></head><body><main><h1>Best Holidays</h1><p>${message}</p>${confirm ? '<form method="post"><button name="List-Unsubscribe" value="One-Click">Unsubscribe</button></form>' : ''}<p>Essential booking and payment emails will continue.</p></main></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    },
  );
}

// Mail scanners can follow links. Only an explicit form or a one-click POST changes consent.
export function GET() {
  return page('Stop receiving holiday deals and unfinished booking emails?', 200, true);
}
export async function POST(request: Request) {
  const parsed = unsubscribeSchema.safeParse({
    token: new URL(request.url).searchParams.get('token'),
  });
  const form = await request.formData().catch(() => null);
  if (!parsed.success || form?.get('List-Unsubscribe') !== 'One-Click')
    return page('This unsubscribe request is invalid.', 400);
  try {
    await notificationsApi.unsubscribe(parsed.data.token);
    return page('You’ve unsubscribed from holiday deals and unfinished booking emails.');
  } catch {
    return page('We could not update your preferences. Please try again.', 503, true);
  }
}
