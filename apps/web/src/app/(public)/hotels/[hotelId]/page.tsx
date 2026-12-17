import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { CustomerReviews } from '@/components/shared/customer-reviews';
import { Skeleton } from '@/components/ui/skeleton';
import { HotelDetails } from '@/features/hotel-details/components/hotel-details';
import { HotelUnavailable } from '@/features/hotel-details/components/hotel-unavailable';
import { absoluteSiteUrl, CatalogUnavailableError, readHotel } from '@/services/api/hotels.server';

type Props = { params: Promise<{ hotelId: string }> };
async function loadHotel(id: string) {
  try {
    return await readHotel(id);
  } catch (error) {
    if (error instanceof CatalogUnavailableError) return 'unavailable' as const;
    throw error;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { hotelId } = await params;
  const hotel = await loadHotel(hotelId);
  if (!hotel || hotel === 'unavailable')
    return {
      title: hotel === 'unavailable' ? 'Hotel details temporarily unavailable' : 'Hotel not found',
      robots: { index: false, follow: false },
    };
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
  const hotel = await loadHotel(hotelId);
  if (!hotel) notFound();
  if (hotel === 'unavailable')
    return (
      <Suspense fallback={<Skeleton className="h-72" />}>
        <HotelUnavailable product="hotels" missing={false} />
      </Suspense>
    );
  const nonce = (await headers()).get('x-nonce') ?? undefined;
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
      <CustomerReviews />
    </>
  );
}
