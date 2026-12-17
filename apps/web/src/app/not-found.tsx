'use client';

import Link from 'next/link';

import { SiteHeader } from '@/components/shared/site-header';
import { Button } from '@/components/ui/button';
import { usePageMessages } from '@/providers/use-page-messages';

export default function NotFound() {
  const {
    messages: { app },
  } = usePageMessages();
  return (
    <>
      <SiteHeader />
      <main
        id="main-content"
        className="mx-auto my-16 w-[calc(100%-2rem)] max-w-xl space-y-4 rounded-2xl border bg-card p-8"
      >
        <h1 className="text-2xl font-semibold">{app.notFoundTitle}</h1>
        <p>{app.notFoundDescription}</p>
        <Button asChild>
          <Link href="/">{app.returnHome}</Link>
        </Button>
      </main>
    </>
  );
}
