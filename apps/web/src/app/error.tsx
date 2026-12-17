'use client';

import Link from 'next/link';

import { SiteHeader } from '@/components/shared/site-header';
import { Button } from '@/components/ui/button';
import { usePageMessages } from '@/providers/use-page-messages';

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const {
    messages: { app },
  } = usePageMessages();
  return (
    <>
      <SiteHeader />
      <main
        id="main-content"
        role="alert"
        className="mx-auto my-16 w-[calc(100%-2rem)] max-w-xl space-y-4 rounded-2xl border bg-card p-8"
      >
        <h1 className="text-2xl font-semibold">{app.errorTitle}</h1>
        <p>{app.errorDescription}</p>
        <div className="flex flex-wrap gap-3">
          <Button onClick={reset}>{app.tryAgain}</Button>
          <Button variant="outline" asChild>
            <Link href="/">{app.returnHome}</Link>
          </Button>
        </div>
      </main>
    </>
  );
}
