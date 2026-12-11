'use client';

import { useAuth } from '@clerk/nextjs';
import { type BookingRequestInput, enquiryPageSize } from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { requireSessionToken } from '@/services/api/api-client';
import { bookingRequestsApi, type BookingRequestTarget } from '@/services/api/booking-requests.api';

function MessageForm({
  onSend,
  staff = false,
}: {
  onSend: (category: BookingRequestInput['category'], text: string) => Promise<void>;
  staff?: boolean;
}) {
  const [category, setCategory] = useState<BookingRequestInput['category']>('change');
  const [message, setMessage] = useState('');
  const mutation = useMutation({
    mutationFn: () => onSend(category, message.trim()),
    onSuccess: () => setMessage(''),
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (message.trim().length >= 5) mutation.mutate();
      }}
    >
      {!staff && (
        <label className="block font-medium">
          How can we help?
          <select
            className="mt-1 block rounded-md border bg-background p-2"
            value={category}
            disabled={mutation.isPending}
            onChange={(event) =>
              setCategory(event.target.value === 'assistance' ? 'assistance' : 'change')
            }
          >
            <option value="change">Request a change</option>
            <option value="assistance">Ask for assistance</option>
          </select>
        </label>
      )}
      <label className="block font-medium">
        {staff ? 'Reply to the traveller' : 'Message to the travel team'}
        <textarea
          className="mt-1 block w-full rounded-md border bg-background p-3"
          maxLength={2000}
          minLength={5}
          rows={3}
          required
          disabled={mutation.isPending}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      </label>
      <Button type="submit" disabled={mutation.isPending || message.trim().length < 5}>
        {mutation.isPending ? 'Sending…' : staff ? 'Send reply' : 'Send request'}
      </Button>
      {mutation.isError && <RequestError error={mutation.error} />}
      {mutation.isSuccess && !message && (
        <p role="status">
          {staff ? 'Reply sent.' : 'Request received. You can read the reply here.'}
        </p>
      )}
    </form>
  );
}

export function BookingRequests({ target }: { target?: BookingRequestTarget }) {
  const { userId, getToken } = useAuth();
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const key = ['booking-requests', userId, target?.product ?? 'admin', target?.bookingId];
  const list = useQuery({
    queryKey: [...key, page],
    enabled: Boolean(userId),
    queryFn: async ({ signal }) =>
      bookingRequestsApi.list(target, page, await requireSessionToken(getToken), signal),
    refetchInterval: 60_000,
  });
  const refresh = () => client.invalidateQueries({ queryKey: key });
  return (
    <section
      className="space-y-4 rounded-xl border bg-card p-5"
      lang="en"
      aria-label={target ? 'Booking requests' : 'Booking requests awaiting reply'}
    >
      <h2 className="text-xl font-semibold">
        {target ? 'Changes and assistance' : 'Booking requests awaiting reply'}
      </h2>
      {target && (
        <>
          <p>
            The travel team will reply here with the options and any costs. Your reservation changes
            only after the team confirms them.
          </p>
          <MessageForm
            onSend={async (category, message) => {
              await bookingRequestsApi.submit(
                target,
                { category, message },
                await requireSessionToken(getToken),
              );
              setPage(1);
              await refresh();
            }}
          />
        </>
      )}
      {list.isPending && <p role="status">Loading requests…</p>}
      {list.error && <RequestError error={list.error} />}
      {list.data?.total === 0 && (
        <p>
          {target
            ? 'No requests for this booking yet.'
            : 'There are no booking requests awaiting a reply.'}
        </p>
      )}
      {list.data?.items.map((row) => (
        <article key={row.id} className="space-y-2 rounded-lg border p-4">
          <h3 className="font-semibold">
            {row.category === 'change' ? 'Change request' : 'Assistance request'}
          </h3>
          {!target && (
            <p>
              {{ hotel: 'Hotel', flight: 'Flight', package: 'Package' }[row.product]} booking ·{' '}
              {row.bookingId}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {row.createdAt.slice(0, 10)} · {row.reply ? 'Answered' : 'Awaiting reply'}
          </p>
          <p className="whitespace-pre-wrap break-words">{row.message}</p>
          {row.reply && (
            <div className="rounded-md bg-muted p-3">
              <h4 className="font-medium">Travel team reply</h4>
              <p className="whitespace-pre-wrap break-words">{row.reply}</p>
            </div>
          )}
          {!target && (
            <MessageForm
              staff
              onSend={async (_, reply) => {
                await bookingRequestsApi.reply(row.id, reply, await requireSessionToken(getToken));
                setPage(1);
                await refresh();
              }}
            />
          )}
        </article>
      ))}
      {list.data && (page > 1 || list.data.total > enquiryPageSize) && (
        <nav className="flex gap-3" aria-label="Booking request pages">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous page
          </Button>
          <Button
            variant="outline"
            disabled={page * enquiryPageSize >= list.data.total}
            onClick={() => setPage(page + 1)}
          >
            Next page
          </Button>
        </nav>
      )}
    </section>
  );
}
