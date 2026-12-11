import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';

import { AccountNavigation } from '@/features/account/components/account-navigation';
import { FlightTrip } from '@/features/flights/flight-trips';

export const metadata: Metadata = { title: 'Flight booking' };
export default async function FlightTripPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  return (
    <>
      <AccountNavigation />
      <FlightTrip id={id} />
    </>
  );
}
