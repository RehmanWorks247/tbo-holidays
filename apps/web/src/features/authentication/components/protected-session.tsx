'use client';

import { RedirectToSignIn, useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Skeleton } from '@/components/ui/skeleton';

import { authenticationUrl } from '../auth-redirect';
import { useAuthReturnUrl } from '../use-auth-return-url';

/** Layouts persist across navigation; react to session changes without exposing stale UI. */
export function ProtectedSession({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const returnUrl = useAuthReturnUrl();
  if (!isLoaded)
    return (
      <div role="status" aria-label="Loading your account">
        <Skeleton className="h-48" />
        <span className="sr-only">Loading your account…</span>
      </div>
    );
  if (!isSignedIn)
    return (
      <div
        className="mx-auto max-w-lg space-y-4 rounded-2xl border bg-card p-8"
        role="status"
        lang="en"
      >
        <h1 className="text-2xl font-semibold">Sign in to continue</h1>
        <p className="text-muted-foreground">
          Your session has ended. We’ll bring you back here after you sign in.
        </p>
        <Link
          href={authenticationUrl('sign-in', returnUrl)}
          className="font-semibold text-primary underline"
        >
          Continue to sign in
        </Link>
        <RedirectToSignIn redirectUrl={returnUrl} />
      </div>
    );
  return children;
}
