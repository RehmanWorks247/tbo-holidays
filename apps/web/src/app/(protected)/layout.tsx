import { auth } from '@clerk/nextjs/server';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { ConfigurationRequired } from '@/components/shared/configuration-required';
import { SiteShell } from '@/components/shared/site-shell';
import { getServerEnvironment } from '@/config/server-env';
import { authenticationUrl } from '@/features/authentication/auth-redirect';
import { ProtectedSession } from '@/features/authentication/components/protected-session';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function ProtectedLayout({ children }: { children: ReactNode }) {
  if (!getServerEnvironment().authEnabled)
    return (
      <SiteShell>
        <ConfigurationRequired />
      </SiteShell>
    );
  const session = await auth();
  if (!session.userId) {
    const returnUrl = (await headers()).get('x-app-path') ?? '/account';
    redirect(authenticationUrl('sign-in', returnUrl));
  }
  return (
    <SiteShell>
      <ProtectedSession>{children}</ProtectedSession>
    </SiteShell>
  );
}
