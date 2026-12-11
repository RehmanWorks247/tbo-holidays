'use client';

import { useAuth } from '@clerk/nextjs';
import { type HolidayPlan } from '@hotel/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { useAuthenticationEnabled } from '@/providers/app-providers';
import { requireSessionToken } from '@/services/api/api-client';
import { savedHolidaysApi } from '@/services/api/saved-holidays.api';

import { planHref } from './itinerary';
import { refreshSavedHolidays } from './saved-holiday-queries';

const shortlist = '/account/saved-holidays';

function signInLink(plan: HolidayPlan) {
  return (
    <Button asChild variant="outline">
      <Link prefetch={false} href={planHref(plan, shortlist)}>
        Sign in to save this holiday
      </Link>
    </Button>
  );
}

type SaveButtonProps = { plan: HolidayPlan; onSaved?: () => void };

function AccountSaveButton({ plan, onSaved }: SaveButtonProps) {
  const { userId, isLoaded, getToken } = useAuth();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async () => savedHolidaysApi.save(plan, await requireSessionToken(getToken)),
    onSuccess: async () => {
      await refreshSavedHolidays(client, userId);
      onSaved?.();
    },
  });
  if (isLoaded && !userId) return signInLink(plan);
  if (save.isSuccess)
    return (
      <p role="status">
        Holiday saved.{' '}
        <Link className="underline" href={shortlist}>
          View saved holidays
        </Link>
      </p>
    );
  return (
    <>
      <Button
        variant="outline"
        disabled={!isLoaded || save.isPending}
        onClick={() => save.mutate()}
      >
        {save.isPending ? 'Saving…' : 'Save this holiday'}
      </Button>
      {save.error && <RequestError error={save.error} />}
    </>
  );
}

export function SaveHolidayButton({ plan, onSaved }: SaveButtonProps) {
  const enabled = useAuthenticationEnabled();
  return enabled ? (
    <AccountSaveButton key={JSON.stringify(plan)} plan={plan} onSaved={onSaved} />
  ) : (
    signInLink(plan)
  );
}
