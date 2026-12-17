'use client';

import { useAuth } from '@clerk/nextjs';
import { dealCollections, type EmailDeal, emailDealSchema } from '@hotel/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { requireSessionToken } from '@/services/api/api-client';
import { notificationsApi } from '@/services/api/notifications.api';

export function DealEmail() {
  const { getToken } = useAuth();
  const [draft, setDraft] = useState<EmailDeal>();
  const [invalid, setInvalid] = useState(false);
  const send = useMutation({
    mutationFn: async (input: EmailDeal) =>
      notificationsApi.queueDeal(input, await requireSessionToken(getToken)),
    retry: false,
  });
  return (
    <Card>
      <details>
        <summary className="cursor-pointer text-xl font-semibold">Email a holiday deal</summary>
        <p className="mt-2 text-sm text-muted-foreground">
          Only subscribers to holiday deals are eligible. Use verified offers and plain text. The
          email links to the selected collection for current prices.
        </p>
        <form
          key={send.isSuccess ? 'sent' : 'new'}
          className="mt-5 max-w-xl space-y-4"
          hidden={!!draft}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const expiry = new Date(String(form.get('expiry')));
            const result = emailDealSchema.safeParse({
              id: crypto.randomUUID(),
              subject: form.get('subject'),
              message: form.get('message'),
              collection: form.get('collection'),
              expiresAt:
                expiry > new Date() && expiry.getTime() <= Date.now() + 30 * 86400000
                  ? expiry.toISOString()
                  : '',
            });
            setInvalid(!result.success);
            if (result.success) setDraft(result.data);
          }}
        >
          <label className="field-label">
            Subject
            <Input name="subject" maxLength={100} required />
          </label>
          <label className="field-label">
            Offer
            <textarea
              className="w-full rounded-lg border bg-background p-3"
              name="message"
              maxLength={600}
              rows={3}
              required
            />
          </label>
          <label className="field-label">
            Holiday collection
            <select name="collection" className="block w-full rounded-lg border bg-background p-3">
              {dealCollections.map((slug) => (
                <option value={slug} key={slug}>
                  {slug.replaceAll('-', ' ')}
                </option>
              ))}
            </select>
          </label>
          <label className="field-label">
            Stop sending at (local time, within 30 days)
            <Input name="expiry" type="datetime-local" required />
          </label>
          {invalid && (
            <p role="alert">
              Use a single line for each field, remove links and check the expiry time.
            </p>
          )}
          <Button>Review email</Button>
        </form>
        {draft && (
          <div className="mt-4 space-y-3 rounded-lg border p-4">
            <h3 className="font-semibold">{draft.subject}</h3>
            <p>{draft.message} Check current prices and availability for your dates.</p>
            <p>Explore holidays · {draft.collection.replaceAll('-', ' ')}</p>
            <p>Expires {new Date(draft.expiresAt).toLocaleString('en-GB')}</p>
            {send.data ? (
              <p role="status">{send.data.queued} emails queued. Delivery is tracked separately.</p>
            ) : (
              <Button disabled={send.isPending} onClick={() => send.mutate(draft)}>
                {send.isPending ? 'Queueing…' : 'Queue for deal subscribers'}
              </Button>
            )}
            {send.error && <RequestError error={send.error} />}
            <Button
              className="ms-2"
              variant="outline"
              disabled={send.isPending}
              onClick={() => {
                setDraft(undefined);
                send.reset();
              }}
            >
              {send.data ? 'New campaign' : 'Edit'}
            </Button>
          </div>
        )}
      </details>
    </Card>
  );
}
