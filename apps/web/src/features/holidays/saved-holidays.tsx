'use client';

import { useAuth } from '@clerk/nextjs';
import type { HolidayPlan } from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { AccountNavigation } from '@/features/account/components/account-navigation';
import { requireSessionToken } from '@/services/api/api-client';
import { savedHolidaysApi } from '@/services/api/saved-holidays.api';

import { HolidayPlanner } from './holiday-planner';
import { ItinerarySummary } from './itinerary-summary';
import { SaveHolidayButton } from './save-holiday-button';
import { refreshSavedHolidays, savedHolidaysKey } from './saved-holiday-queries';

export function SavedHolidays({ draft, invalid }: { draft: HolidayPlan | null; invalid: boolean }) {
  const router = useRouter();
  const { getToken, userId } = useAuth();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const key = savedHolidaysKey(userId);
  const list = useQuery({
    queryKey: [...key, page],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) =>
      savedHolidaysApi.list(page, await requireSessionToken(getToken), signal),
  });
  const remove = useMutation({
    mutationFn: async (id: string) =>
      savedHolidaysApi.remove(id, await requireSessionToken(getToken)),
    onSuccess: () => refreshSavedHolidays(client, userId),
  });
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : page;
  if (page > pages) setPage(pages);
  return (
    <div className="space-y-5" lang="en">
      <AccountNavigation />
      <header>
        <h1 className="text-4xl font-semibold">Saved holidays</h1>
        <p className="mt-2 text-muted-foreground">
          Your private shortlist. Recheck prices and availability when you return to a holiday.
        </p>
      </header>
      {invalid && <p role="alert">This itinerary link is incomplete.</p>}
      {draft && (
        <Card>
          <h2 className="text-xl font-semibold">Save your itinerary</h2>
          <ItinerarySummary plan={draft} />
          <SaveHolidayButton
            plan={draft}
            onSaved={() => router.replace('/account/saved-holidays', { scroll: false })}
          />
        </Card>
      )}
      {list.isPending && <p role="status">Loading saved holidays…</p>}
      {list.error && <RequestError error={list.error} />}
      {remove.error && <RequestError error={remove.error} />}
      {list.data?.total === 0 && (
        <p>
          Your shortlist is empty.{' '}
          <Link className="underline" href="/holidays">
            Find a holiday
          </Link>
        </p>
      )}
      {list.data?.items.map(({ id, plan }) => (
        <article className="rounded-xl border bg-card p-5" key={id}>
          <h2 className="text-lg font-semibold">
            {plan.stops.map((stop) => stop.hotelName || stop.city).join(' + ')}
          </h2>
          <ItinerarySummary plan={plan} />
          <div className="mt-3 flex flex-wrap gap-3">
            <Button asChild>
              <Link href={'/account/saved-holidays/' + encodeURIComponent(id)}>Open itinerary</Link>
            </Button>
            <Button variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(id)}>
              Remove from shortlist
            </Button>
          </div>
        </article>
      ))}
      {pages > 1 && (
        <nav className="flex items-center gap-3" aria-label="Saved holidays pages">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {pages}
          </span>
          <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}

export function SavedHolidayItinerary({ id, today }: { id: string; today: string }) {
  const { userId, getToken } = useAuth();
  const item = useQuery({
    queryKey: [...savedHolidaysKey(userId), id],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) =>
      savedHolidaysApi.get(id, await requireSessionToken(getToken), signal),
  });
  return (
    <div className="space-y-5">
      <AccountNavigation />
      <Link className="underline" href="/account/saved-holidays">
        Back to saved holidays
      </Link>
      {item.isPending && <p role="status">Opening your itinerary…</p>}
      {item.error && <RequestError error={item.error} />}
      {item.data && <HolidayPlanner saved={item.data.plan} today={today} invalid={false} />}
    </div>
  );
}
