import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { getCustomerInformation } from '@/config/server-env';
import { HotelDetails } from '@/features/hotel-details/components/hotel-details';
import { absoluteSiteUrl, readHotel } from '@/services/api/hotels.server';

type Props = { params: Promise<{ hotelId: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { hotelId } = await params;
  const hotel = await readHotel(hotelId);
  if (!hotel) return { title: 'Hotel not found', robots: { index: false, follow: false } };
  const title = `${hotel.name}${hotel.city ? `, ${hotel.city}` : ''}`;
  const description =
    hotel.description?.replace(/<[^>]*>/g, '').slice(0, 155) ||
    `Explore ${hotel.name}, view room details and check live availability for your next stay.`;
  return {
    title,
    description,
    alternates: { canonical: absoluteSiteUrl(`/hotels/${encodeURIComponent(hotel.id)}`) },
    openGraph: { title, description, images: hotel.images.slice(0, 1) },
    robots: hotel.source === 'mock' ? { index: false, follow: false } : undefined,
  };
}
export default async function HotelPage({ params }: Props) {
  const { hotelId } = await params;
  const hotel = await readHotel(hotelId);
  if (!hotel) notFound();
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const { trustpilotWidgetUrl } = getCustomerInformation();
  const structured = {
    '@context': 'https://schema.org',
    '@type': 'Hotel',
    name: hotel.name,
    description: hotel.description,
    url: absoluteSiteUrl(`/hotels/${encodeURIComponent(hotel.id)}`),
    image: hotel.images,
    address: {
      '@type': 'PostalAddress',
      streetAddress: hotel.address,
      addressLocality: hotel.city,
      addressCountry: hotel.countryCode,
    },
    ...(hotel.latitude !== undefined && hotel.longitude !== undefined
      ? { geo: { '@type': 'GeoCoordinates', latitude: hotel.latitude, longitude: hotel.longitude } }
      : {}),
  };
  return (
    <>
      <script
        type="application/ld+json"
        nonce={nonce}
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structured).replace(/</g, '\\u003c') }}
      />
      <Suspense fallback={<Skeleton className="h-72" />}>
        <HotelDetails hotelId={hotelId} initialHotel={hotel} />
      </Suspense>
      {trustpilotWidgetUrl && (
        <section
          className="mx-auto w-full max-w-7xl px-4 py-12"
          aria-label="Customer reviews on Trustpilot"
        >
          <iframe
            src={trustpilotWidgetUrl}
            title="Best Holidays customer reviews on Trustpilot"
            className="h-80 w-full border-0"
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </section>
      )}
    </>
  );
}
