import type { Metadata } from 'next';

import { getCustomerInformation } from '@/config/server-env';
import { TravelHelp } from '@/features/booking/components/travel-help';
import { absoluteSiteUrl } from '@/services/api/hotels.server';

export const metadata: Metadata = {
  title: 'Travel help',
  description:
    'Answers about finding hotels, saved hotels, payments, booking confirmation and cancellations.',
  alternates: { canonical: absoluteSiteUrl('/help') },
};

export default function HelpPage() {
  return <TravelHelp supportEmail={getCustomerInformation().supportEmail} />;
}
