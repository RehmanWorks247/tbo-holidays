'use client';

import { ClerkProvider, useAuth } from '@clerk/nextjs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

import { publicEnvironment, shoppingPreview } from '@/config/env';
import {
  FavoritesProvider,
  SessionFavoritesProvider,
} from '@/features/account/components/favorites-provider';
import { type ClerkLocalization, loadClerkLocale } from '@/features/authentication/clerk-locales';
import { LeadGuestProvider } from '@/features/hotel-search/queries/lead-guest';
import { ApiError } from '@/services/api/api-client';

import { usePageMessages } from './use-page-messages';

const AuthenticationContext = createContext(false);
const SignOutLabelContext = createContext('Sign out');

export function useSignOutLabel() {
  return useContext(SignOutLabelContext);
}

export function useAuthenticationEnabled() {
  return useContext(AuthenticationContext);
}

function QueryScope({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (attempt, error) =>
              attempt < 1 && !(error instanceof ApiError && error.status < 500),
          },
          mutations: { retry: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <LeadGuestProvider>{children}</LeadGuestProvider>
    </QueryClientProvider>
  );
}

function AuthenticatedQueries({ children }: { children: ReactNode }) {
  const { userId } = useAuth();
  // Remounting drops all cached personal data when the signed-in identity changes.
  return (
    <QueryScope key={userId ?? 'anonymous'}>
      <FavoritesProvider>{children}</FavoritesProvider>
    </QueryScope>
  );
}

function LocalizedAuthentication({
  children,
  initialLocalization,
  nonce,
}: {
  children: ReactNode;
  initialLocalization?: ClerkLocalization;
  nonce?: string;
}) {
  const {
    locale,
    messages: { app },
  } = usePageMessages();
  const [localization, setLocalization] = useState<ClerkLocalization | undefined>(
    initialLocalization,
  );
  const [languageError, setLanguageError] = useState(false);
  useEffect(() => {
    let active = true;
    void loadClerkLocale(locale).then(
      (resource) => {
        if (!active) return;
        setLocalization(resource);
        setLanguageError(false);
      },
      () => {
        if (active) setLanguageError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [locale]);
  return (
    <ClerkProvider
      publishableKey={publicEnvironment.clerkPublishableKey}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      localization={localization}
      nonce={nonce}
      afterSignOutUrl="/"
    >
      {languageError ? (
        <p role="status" className="p-3 text-sm">
          {app.serviceUnavailable}
        </p>
      ) : null}
      <SignOutLabelContext.Provider value={localization?.userButton?.action__signOut || 'Sign out'}>
        <AuthenticatedQueries>{children}</AuthenticatedQueries>
      </SignOutLabelContext.Provider>
    </ClerkProvider>
  );
}

export function AppProviders({
  children,
  authEnabled,
  initialLocalization,
  nonce,
}: {
  children: ReactNode;
  authEnabled: boolean;
  initialLocalization?: ClerkLocalization;
  nonce?: string;
}) {
  return (
    <AuthenticationContext.Provider value={authEnabled}>
      {authEnabled ? (
        <LocalizedAuthentication initialLocalization={initialLocalization} nonce={nonce}>
          {children}
        </LocalizedAuthentication>
      ) : (
        <QueryScope>
          {shoppingPreview ? (
            <SessionFavoritesProvider>{children}</SessionFavoritesProvider>
          ) : (
            children
          )}
        </QueryScope>
      )}
    </AuthenticationContext.Provider>
  );
}
