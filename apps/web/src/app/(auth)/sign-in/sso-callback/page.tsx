import type { Metadata } from 'next';

import { ConfigurationRequired } from '@/components/shared/configuration-required';
import { getServerEnvironment } from '@/config/server-env';
import { safeReturnUrl } from '@/features/authentication/auth-redirect';
import { AuthShell } from '@/features/authentication/components/auth-shell';
import { SocialCallback } from '@/features/authentication/components/social-callback';

export const metadata: Metadata = {
  title: 'Completing sign-in',
  robots: { index: false, follow: false },
};

export default async function CallbackPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const returnUrl = safeReturnUrl((await searchParams).returnTo);
  return (
    <AuthShell returnUrl={returnUrl}>
      {getServerEnvironment().authEnabled ? (
        <SocialCallback returnUrl={returnUrl} />
      ) : (
        <ConfigurationRequired />
      )}
    </AuthShell>
  );
}
