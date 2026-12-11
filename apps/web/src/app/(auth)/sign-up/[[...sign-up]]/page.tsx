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
export const metadata: Metadata = {
  title: 'Create an account',
  robots: { index: false, follow: false },
};

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const origin = (await headers()).get('x-app-origin') ?? undefined;
  const returnUrl = safeReturnUrl(params.redirect_url, origin);
  const locale = await getRequestLocale();
  const copy = authCopy(await loadClerkLocale(locale), true);
  return (
    <AuthShell locale={locale} signUp returnUrl={returnUrl}>
      {getServerEnvironment().authEnabled ? (
        <AuthenticationForm copy={copy} signUp returnUrl={returnUrl} />
      ) : (
        <ConfigurationRequired />
      )}
    </AuthShell>
  );
}
