import type { Metadata } from 'next';
import { headers } from 'next/headers';

import { ConfigurationRequired } from '@/components/shared/configuration-required';
import { getServerEnvironment } from '@/config/server-env';
import { authCopy } from '@/features/authentication/auth-copy';
import { safeReturnUrl } from '@/features/authentication/auth-redirect';
import { loadClerkLocale } from '@/features/authentication/clerk-locales';
import { AuthShell } from '@/features/authentication/components/auth-shell';
import { AuthenticationForm } from '@/features/authentication/components/authentication-form';
import { getRequestLocale } from '@/lib/request-locale';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Sign in', robots: { index: false, follow: false } };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const origin = (await headers()).get('x-app-origin') ?? undefined;
  const returnUrl = safeReturnUrl(params.redirect_url, origin);
  const locale = await getRequestLocale();
  const copy = authCopy(await loadClerkLocale(locale), false);
  return (
    <AuthShell locale={locale} returnUrl={returnUrl}>
      {getServerEnvironment().authEnabled ? (
        <AuthenticationForm copy={copy} returnUrl={returnUrl} />
      ) : (
        <ConfigurationRequired />
      )}
    </AuthShell>
  );
}
