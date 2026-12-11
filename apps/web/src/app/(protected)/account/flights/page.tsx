import type { Metadata } from 'next';

import { AccountNavigation } from '@/features/account/components/account-navigation';
import { FlightTrips } from '@/features/flights/flight-trips';

export const metadata: Metadata = { title: 'My flights' };
export default function FlightTripsPage() {
  return (
    <>
      <AccountNavigation />
      <FlightTrips />
    </>
  );
}
