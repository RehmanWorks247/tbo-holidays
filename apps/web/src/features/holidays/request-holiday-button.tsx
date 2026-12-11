'use client';

import { SignInButton, useAuth } from '@clerk/nextjs';
import { type HolidayPlan } from '@hotel/contracts';
import Link from 'next/link';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { useAuthenticationEnabled } from '@/providers/app-providers';

import { planHref, shareablePlanHref } from './itinerary';
import { PackageEnquiries } from './package-enquiries';

function InlineEnquiry({ plan, label }: { plan: HolidayPlan; label: string }) {
  const { userId, isLoaded } = useAuth();
  const [reviewing, setReviewing] = useState(false);
  if (!userId)
    return (
      <SignInButton mode="modal">
        <Button disabled={!isLoaded}>Sign in to request this holiday</Button>
      </SignInButton>
    );
  return reviewing ? (
    <PackageEnquiries draft={plan} confirmOnly />
  ) : (
    <Button onClick={() => setReviewing(true)}>{label}</Button>
  );
}

export function RequestHolidayButton({ plan, label }: { plan: HolidayPlan; label: string }) {
  const auth = useAuthenticationEnabled();
  const href = planHref(plan, '/account/enquiries');
  if (shareablePlanHref(href))
    return (
      <Button asChild>
        <Link href={href}>{label}</Link>
      </Button>
    );
  if (!auth) return <p>Sign-in is required to send this itinerary.</p>;
  return <InlineEnquiry key={JSON.stringify(plan)} plan={plan} label={label} />;
}
