'use client';

import { useAuth } from '@clerk/nextjs';
import { enquiryPageSize, type HolidayPlan } from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { AccountNavigation } from '@/features/account/components/account-navigation';
import { requireSessionToken } from '@/services/api/api-client';
import { enquiriesApi } from '@/services/api/enquiries.api';

import { planHref, travelDate } from './itinerary';
import { ItinerarySummary } from './itinerary-summary';

function ReplyForm({ id, onSaved }: { id: string; onSaved: () => Promise<void> }) {
  const { getToken } = useAuth();
  const [reply, setReply] = useState('');
  const send = useMutation({
    mutationFn: async () =>
      enquiriesApi.answer(id, reply.trim(), await requireSessionToken(getToken)),
    onSuccess: onSaved,
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (reply.trim().length >= 5) send.mutate();
      }}
    >
      <label className="field-label">
        Reply to the traveller
        <textarea
          className="mt-2 block w-full rounded-md border bg-background p-3"
          required
          minLength={5}
          maxLength={2000}
          rows={3}
          value={reply}
          onChange={(e) => setReply(e.target.value)}
        />
      </label>
      <p className="text-sm text-muted-foreground">
        Your reply will appear in the traveller’s account.
      </p>
      <Button disabled={send.isPending || reply.trim().length < 5} type="submit">
        {send.isPending ? 'Sending…' : 'Send reply'}
      </Button>
      {send.error && <RequestError error={send.error} />}
    </form>
  );
}

export function PackageEnquiries({
  draft = null,
  admin = false,
  invalid = false,
  confirmOnly = false,
}: {
  draft?: HolidayPlan | null;
  admin?: boolean;
  invalid?: boolean;
  confirmOnly?: boolean;
}) {
  const { getToken, userId } = useAuth();
  const router = useRouter();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [sent, setSent] = useState(false);
  const key = ['package-enquiries', userId, admin];
  const items = useQuery({
    queryKey: [...key, page],
    queryFn: async ({ signal }) =>
      enquiriesApi.list(page, admin, await requireSessionToken(getToken), signal),
    enabled: Boolean(userId) && !confirmOnly,
    refetchInterval: 60000,
  });
  async function refresh() {
    await client.invalidateQueries({ queryKey: key });
  }
  const submit = useMutation({
    mutationFn: async (plan: HolidayPlan) =>
      enquiriesApi.submit(plan, await requireSessionToken(getToken)),
    onSuccess: async () => {
      setSent(true);
      setPage(1);
      router.replace('/account/enquiries', { scroll: false });
      await refresh();
    },
  });
  const last = items.data ? Math.max(1, Math.ceil(items.data.total / enquiryPageSize)) : page;
  if (items.data && page > last) setPage(last);
  const draftCard = draft && !admin && (
    <Card>
      <h2 className="text-xl font-semibold">Review your package enquiry</h2>
      <ItinerarySummary plan={draft} />
      <p className="mb-4 text-muted-foreground">
        Send these preferences to the travel team. Fares, availability and terms still need
        confirmation.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button disabled={submit.isPending} onClick={() => submit.mutate(draft)}>
          {submit.isPending ? 'Sending…' : 'Send enquiry'}
        </Button>
        <Button asChild variant="outline">
          <Link href={planHref(draft)}>Back to itinerary</Link>
        </Button>
      </div>
      {submit.error && <RequestError error={submit.error} />}
    </Card>
  );
  if (confirmOnly) return draftCard || null;
  const content = (
    <div className="space-y-5" lang="en">
      {!admin && <AccountNavigation />}
      {admin ? (
        <h2 className="text-xl font-semibold">Package enquiries awaiting a reply</h2>
      ) : (
        <header>
          <h1 className="text-4xl font-semibold">My package enquiries</h1>
          <p className="mt-2 text-muted-foreground">
            Review your travel plans and read replies from our team here.
          </p>
        </header>
      )}
      <Link
        href={admin ? '/admin/packages' : '/account/packages'}
        className="inline-block font-semibold underline"
      >
        {admin ? 'Manage TBO package offers and reservation requests' : 'View my package offers'}
      </Link>
      {invalid && (
        <p role="alert">
          This itinerary link is incomplete.{' '}
          <Link className="underline" href="/holidays?planner=1">
            Build a new plan
          </Link>
        </p>
      )}
      {sent && (
        <p role="status" className="rounded-lg bg-muted p-4">
          Your enquiry is saved. You can read the team’s reply here.
        </p>
      )}
      {draftCard}
      {!admin && (
        <Button asChild variant="outline">
          <Link href="/holidays?planner=1">Plan another holiday</Link>
        </Button>
      )}
      {items.isPending && <Skeleton className="h-20" />}
      {items.error && <RequestError error={items.error} />}
      {items.data?.total === 0 && (
        <p>
          {admin
            ? 'All package enquiries have been answered.'
            : 'You have no package enquiries yet.'}
        </p>
      )}
      {items.data?.items.map((item) => (
        <article className="rounded-xl border bg-card p-5" key={item.id}>
          <h3 className="text-lg font-semibold">
            {item.plan.stops.map((s) => s.city).join(' + ')}
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Requested {travelDate(item.createdAt.slice(0, 10))} ·{' '}
            {item.answeredAt ? 'Answered' : 'Awaiting reply'}
          </p>
          <details className="my-4">
            <summary className="cursor-pointer font-medium">Itinerary details</summary>
            <ItinerarySummary plan={item.plan} />
          </details>
          {item.reply && (
            <div className="rounded-lg bg-muted p-4">
              <h4 className="font-semibold">Travel team reply</h4>
              <p className="mt-1 whitespace-pre-wrap break-words">{item.reply}</p>
            </div>
          )}
          {admin && <ReplyForm id={item.id} onSaved={refresh} />}
        </article>
      ))}
      {last > 1 && (
        <nav aria-label="Enquiry pages" className="flex items-center gap-4">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {last}
          </span>
          <Button variant="outline" disabled={page >= last} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
  return admin ? <Card>{content}</Card> : content;
}
