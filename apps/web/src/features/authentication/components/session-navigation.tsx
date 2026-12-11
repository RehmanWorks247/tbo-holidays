'use client';

import { useAuth, useClerk } from '@clerk/nextjs';
import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuthenticationEnabled, useSignOutLabel } from '@/providers/app-providers';
import { useSiteMessages } from '@/providers/use-site-messages';

import { authenticationUrl } from '../auth-redirect';
import { useAuthReturnUrl } from '../use-auth-return-url';

function SignInLink() {
  const { messages } = useSiteMessages();
  const returnUrl = useAuthReturnUrl();
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={authenticationUrl('sign-in', returnUrl)}>{messages.header.signIn}</Link>
    </Button>
  );
}

function AccountMenu({ sessionId }: { sessionId: string }) {
  const { dir, messages } = useSiteMessages();
  const { signOut } = useClerk();
  const label = useSignOutLabel();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function endSession() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await signOut({ sessionId, redirectUrl: '/' });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu dir={dir}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <UserRound size={16} aria-hidden="true" />
          {messages.header.account}
          <ChevronDown size={14} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={messages.header.account}>
        <DropdownMenuItem asChild>
          <Link href="/account">
            <UserRound size={16} aria-hidden="true" /> {messages.header.account}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={busy}
          onSelect={(event) => {
            event.preventDefault();
            void endSession();
          }}
        >
          <LogOut size={16} aria-hidden="true" /> {label}
        </DropdownMenuItem>
        {failed && (
          <p role="alert" lang="en" className="max-w-52 px-3 py-2 text-sm text-destructive">
            We couldn’t sign you out. Please try again.
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CustomerSessionNavigation() {
  const { messages } = useSiteMessages();
  const { isLoaded, sessionId } = useAuth();
  if (!isLoaded)
    return (
      <span className="text-xs text-muted-foreground" aria-label={messages.header.loadingAccount}>
        {messages.header.loading}
      </span>
    );
  return sessionId ? <AccountMenu sessionId={sessionId} /> : <SignInLink />;
}

export function SessionNavigation() {
  return useAuthenticationEnabled() ? <CustomerSessionNavigation /> : <SignInLink />;
}
