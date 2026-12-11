'use client';

import Link from 'next/link';

import { Button } from '@/components/ui/button';

export default function HotelError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <section className="space-y-5 rounded-2xl border bg-card p-8" lang="en" role="alert">
      <h1 className="text-2xl font-semibold">Hotel information is temporarily unavailable</h1>
      <p className="max-w-2xl leading-7 text-muted-foreground">
        We couldn’t load this hotel right now. This does not mean the hotel is sold out. Try again,
        or return to the hotel search.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button onClick={reset}>Try again</Button>
        <Button asChild variant="outline">
          <Link href="/hotels">Browse hotels</Link>
        </Button>
      </div>
    </section>
  );
}
