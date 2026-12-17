'use client';

import { useQuery } from '@tanstack/react-query';
import { Heart } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { HotelImage } from '@/features/hotel-search/components/hotel-image';
import { recentHotelHref, useRecentHotels } from '@/features/hotel-search/queries/recent-hotels';
import { usePhotoFallback } from '@/features/hotel-search/queries/use-hotel-photos';
import { hotelsApi } from '@/services/api/hotels.api';

import styles from './account.module.css';
import { useFavoriteHotels } from './favorites-provider';

function SessionHotel({ id }: { id: string }) {
  const favorites = useFavoriteHotels();
  const recent = useRecentHotels().find((item) => item.id === id);
  const query = useQuery({
    queryKey: ['hotel', id],
    queryFn: ({ signal }) => hotelsApi.details(id, signal),
    staleTime: 300000,
  });
  const { usable, reject, loaded } = usePhotoFallback();
  if (query.isPending)
    return <Skeleton className="h-80 rounded-2xl" aria-label="Loading saved hotel" />;
  const hotel = query.data;
  const image = usable(hotel?.images ?? [])[0];
  return (
    <article className={styles.hotel}>
      <div className={styles.image}>
        {image && (
          <HotelImage
            src={image}
            alt=""
            fill
            sizes="(max-width:650px) 100vw, 400px"
            onError={() => reject(image)}
            onLoad={() => loaded(image)}
          />
        )}
        <button
          type="button"
          className={styles.save}
          aria-label={'Remove ' + (hotel?.name ?? 'property') + ' from saved hotels'}
          onClick={() => favorites.toggle(id)}
        >
          <Heart size={21} fill="currentColor" aria-hidden="true" />
        </button>
      </div>
      <div className={styles.content}>
        <h2>{hotel?.name ?? 'Hotel information unavailable'}</h2>
        {hotel ? (
          <>
            <p className={styles.location}>
              {[hotel.city, hotel.countryCode].filter(Boolean).join(', ')}
            </p>
            <Button asChild variant="outline">
              <Link prefetch={false} href={recent ? recentHotelHref(recent) : '/hotels/' + id}>
                View hotel
              </Link>
            </Button>
          </>
        ) : (
          <Button onClick={() => void query.refetch()}>Try again</Button>
        )}
      </div>
    </article>
  );
}

export function SessionShortlist() {
  const { ids, error } = useFavoriteHotels();
  return (
    <section lang="en" className="mx-auto w-[var(--page-width)] pb-10">
      <div className={styles.intro}>
        <div>
          <h1>Saved hotels</h1>
          <p>Saved in this tab until you close it. Prices and availability can change.</p>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {ids.length ? (
        <div className={styles.grid}>
          {ids.map((id) => (
            <SessionHotel id={id} key={id} />
          ))}
        </div>
      ) : (
        <div className={styles.empty}>
          <Heart size={40} aria-hidden="true" />
          <h2>Find somewhere you’ll love</h2>
          <p>Tap the heart on a hotel to save it here.</p>
          <Button asChild>
            <Link href="/hotels">Explore hotels</Link>
          </Button>
        </div>
      )}
    </section>
  );
}
