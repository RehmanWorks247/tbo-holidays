'use client';

import { Button } from '@/components/ui/button';
import { AuthShell } from '@/features/authentication/components/auth-shell';

export default function AuthErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <AuthShell>
      <div role="alert" className="space-y-4">
        <h1 className="text-2xl font-semibold">Sign-in is temporarily unavailable</h1>
        <p className="text-muted-foreground">
          Please try again in a moment. You can continue browsing hotels.
        </p>
        <Button onClick={reset}>Try again</Button>
      </div>
    </AuthShell>
  );
}
