'use client';

import { HandleSSOCallback } from '@clerk/nextjs';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { finishAuth } from '../auth-flow';
import { authenticationUrl } from '../auth-redirect';
import styles from './auth-shell.module.css';
import { AuthenticationBoundary } from './authentication-form';

export function SocialCallback({ returnUrl }: { returnUrl: string }) {
  const router = useRouter();
  const signIn = authenticationUrl('sign-in', returnUrl);
  return (
    <AuthenticationBoundary returnUrl={returnUrl}>
      <h1 className={styles.title}>Completing sign-in</h1>
      <p role="status">Please wait while we verify your account.</p>
      <HandleSSOCallback
        navigateToApp={finishAuth(returnUrl)}
        navigateToSignIn={() => router.replace(signIn)}
        navigateToSignUp={() => router.replace(authenticationUrl('sign-up', returnUrl))}
      />
      <Link href={signIn} className={styles.action}>
        Back to sign in
      </Link>
    </AuthenticationBoundary>
  );
}
