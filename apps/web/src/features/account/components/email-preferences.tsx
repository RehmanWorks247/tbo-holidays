'use client';

import { useAuth } from '@clerk/nextjs';
import type { EmailPreferences } from '@hotel/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { requireSessionToken } from '@/services/api/api-client';
import { notificationsApi } from '@/services/api/notifications.api';

const choices = [
  [
    'reminders',
    'Trip and quote reminders',
    'Get a heads-up before check-in, departure or a package quote expires.',
  ],
  [
    'checkout',
    'Unfinished bookings',
    'Send me a reminder if I leave a hotel or flight checkout unfinished. At most once a week.',
  ],
  ['deals', 'Holiday deals', 'Send me travel offers and hand-picked holiday collections.'],
] as const;

export function EmailPreferencesCard() {
  const { userId, getToken } = useAuth();
  const client = useQueryClient();
  const queryKey = ['email-preferences', userId];
  const preferences = useQuery({
    queryKey,
    enabled: !!userId,
    queryFn: async ({ signal }) =>
      notificationsApi.preferences(await requireSessionToken(getToken), signal),
  });
  const [draft, setDraft] = useState<EmailPreferences>();
  const value = draft ?? preferences.data;
  const save = useMutation({
    mutationFn: async (input: EmailPreferences) =>
      notificationsApi.update(input, await requireSessionToken(getToken)),
    onSuccess: (saved) => {
      client.setQueryData(queryKey, saved);
      setDraft(undefined);
    },
  });
  return (
    <section id="email-preferences" lang="en" className="mt-6 max-w-2xl scroll-mt-28">
      <Card className="space-y-4">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <Mail size={21} aria-hidden />
          Email preferences
        </h2>
        <p className="text-sm text-muted-foreground">
          Choose what goes to your verified account email. You’ll still receive essential booking,
          payment and support updates.
        </p>
        {preferences.isPending ? (
          <Skeleton className="h-36" />
        ) : preferences.error ? (
          <RequestError error={preferences.error} />
        ) : (
          value && (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                save.mutate(value);
              }}
            >
              {choices.map(([key, label, detail]) => (
                <label key={key} className="flex cursor-pointer items-start gap-3 border-t pt-4">
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0 accent-primary"
                    checked={value[key]}
                    disabled={save.isPending}
                    onChange={(e) => {
                      save.reset();
                      setDraft({ ...value, [key]: e.target.checked });
                    }}
                  />
                  <span>
                    <strong className="block text-sm">{label}</strong>
                    <span className="text-sm text-muted-foreground">{detail}</span>
                  </span>
                </label>
              ))}
              <Button type="submit" disabled={!draft || save.isPending}>
                {save.isPending ? 'Saving…' : 'Save email preferences'}
              </Button>
              {save.error && <RequestError error={save.error} />}
              {save.isSuccess && (
                <p role="status" className="text-sm">
                  Email preferences saved.
                </p>
              )}
            </form>
          )
        )}
      </Card>
    </section>
  );
}
