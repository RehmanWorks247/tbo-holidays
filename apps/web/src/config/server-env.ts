import 'server-only';

import { z } from 'zod';

import { publicEnvironment } from '@/config/env';

const serverEnvironmentSchema = z.object({
  clerkSecretKey: z
    .string()
    .regex(/^sk_(test|live)_/)
    .optional(),
});

export function siteOrigin() {
  const preview = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL;
  const url = z
    .url()
    .safeParse(
      process.env.NEXT_PUBLIC_SITE_URL ||
        (preview ? 'https://' + preview : 'http://localhost:3000'),
    );
  const origin = url.success ? new URL(url.data) : null;
  if (
    !origin ||
    !['https:', 'http:'].includes(origin.protocol) ||
    origin.href !== origin.origin + '/' ||
    origin.hostname.includes('*') ||
    (process.env.NODE_ENV === 'production' &&
      origin.protocol !== 'https:' &&
      !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
  )
    throw new Error('Set NEXT_PUBLIC_SITE_URL to the public site origin.');
  return origin.origin;
}

export function getServerEnvironment() {
  const result = serverEnvironmentSchema.safeParse({
    clerkSecretKey: process.env.CLERK_SECRET_KEY || undefined,
  });
  if (!result.success) throw new Error('Invalid web server environment: check CLERK_SECRET_KEY.');
  const publicKey = publicEnvironment.clerkPublishableKey;
  const secretKey = result.data.clerkSecretKey;
  const authEnabled = Boolean(publicKey && secretKey);
  if (
    publicKey &&
    secretKey &&
    publicKey.startsWith('pk_live_') !== secretKey.startsWith('sk_live_')
  )
    throw new Error('Clerk keys must belong to the same environment.');
  const origin = process.env.NEXT_PUBLIC_SITE_URL ? siteOrigin() : undefined;
  if (publicKey?.startsWith('pk_live_') && secretKey && !origin?.startsWith('https://'))
    throw new Error('Live Clerk keys require an explicit HTTPS NEXT_PUBLIC_SITE_URL.');
  return { authEnabled, authorizedParties: origin ? [origin] : undefined };
}

const policyUrl = z
  .url({ protocol: /^https$/ })
  .refine((value) => !new URL(value).username && !new URL(value).password)
  .optional();
const customerInformationSchema = z.object({
  supportEmail: z.email().optional(),
  privacyUrl: policyUrl,
  termsUrl: policyUrl,
  newsletterUrl: policyUrl,
  trustpilotWidgetUrl: z
    .url()
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        url.origin === 'https://widget.trustpilot.com' &&
        !url.username &&
        !url.password &&
        /^\/trustboxes\/[a-f0-9]{24}\/index\.html$/i.test(url.pathname) &&
        /^[a-f0-9]{24}$/i.test(url.searchParams.get('businessunitId') ?? '')
      );
    }, 'Use the embedded TrustBox URL for your business.')
    .optional(),
});
export function getCustomerInformation() {
  const result = customerInformationSchema.safeParse({
    supportEmail: process.env.CUSTOMER_SUPPORT_EMAIL || undefined,
    privacyUrl: process.env.CUSTOMER_PRIVACY_URL || undefined,
    termsUrl: process.env.CUSTOMER_TERMS_URL || undefined,
    newsletterUrl: process.env.CUSTOMER_NEWSLETTER_URL || undefined,
    trustpilotWidgetUrl: process.env.CUSTOMER_TRUSTPILOT_WIDGET_URL || undefined,
  });
  if (!result.success)
    throw new Error(
      'Check the customer support email, HTTPS policy URLs, newsletter signup URL and Trustpilot widget URL.',
    );
  return result.data;
}
