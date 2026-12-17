import type { Metadata } from 'next';

import { LocalizedPageHeading as PageHeading } from '@/components/shared/page-heading';
import { publicEnvironment } from '@/config/env';
import { BookingCheckout } from '@/features/checkout/components/booking-checkout';
import { CheckoutEmpty } from '@/features/checkout/components/checkout-empty';
import { RateReview } from '@/features/checkout/components/rate-review';
import { HotelStagingNotice } from '@/features/hotel-search/components/hotel-staging-notice';
import { pageMessages } from '@/lib/page-messages';
import { getRequestLocale } from '@/lib/request-locale';

export async function generateMetadata(): Promise<Metadata> {
  const { app } = pageMessages[await getRequestLocale()];
  return { title: app.checkoutTitle, description: app.checkoutDescription };
}

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ rateId?: string; bookingId?: string; returnTo?: string; check?: string }>;
}) {
  const { rateId, bookingId, returnTo, check } = await searchParams;
  const staging = publicEnvironment.hotelSupplierEnvironment === 'staging';
  return (
    <>
      {((!bookingId && !rateId) || (staging && !publicEnvironment.hotelStagingCheckout)) && (
        <PageHeading title="checkoutTitle" description="checkoutDescription" />
      )}
      {staging ? <HotelStagingNotice /> : null}
      {staging && !publicEnvironment.hotelStagingCheckout ? null : bookingId ? (
        <BookingCheckout bookingId={bookingId} returnTo={returnTo} />
      ) : rateId ? (
        <RateReview key={rateId} rateId={rateId} returnTo={returnTo} autoCheck={check === '1'} />
      ) : (
        <CheckoutEmpty />
      )}
    </>
  );
}
