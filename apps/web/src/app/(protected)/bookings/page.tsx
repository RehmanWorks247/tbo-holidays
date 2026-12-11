import { LocalizedPageHeading as PageHeading } from '@/components/shared/page-heading';
import { AccountNavigation } from '@/features/account/components/account-navigation';
import { BookingsList } from '@/features/booking/components/bookings-list';
import { pageMessages } from '@/lib/page-messages';
import { getRequestLocale } from '@/lib/request-locale';

export async function generateMetadata(): Promise<Metadata> {
  const { app } = pageMessages[await getRequestLocale()];
  return { title: app.bookingsTitle, description: app.bookingsDescription };
}

export default function BookingsPage() {
  return (
    <>
      <AccountNavigation />
      <PageHeading title="bookingsTitle" description="bookingsDescription" />
      <BookingsList />
    </>
  );
}
import type { Metadata } from 'next';
