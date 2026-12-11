'use client';

import { useAuth } from '@clerk/nextjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Heart, MapPin } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { RequestError } from '@/components/shared/request-error';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { requireSessionToken } from '@/services/api/api-client';
import { favoritesApi } from '@/services/api/favorites.api';

import styles from './account.module.css';
import { AccountNavigation } from './account-navigation';
import { favoritesKey, useFavoriteHotels } from './favorites-provider';

export function SavedHotels() {
  const { userId, getToken } = useAuth();
  const [page, setPage] = useState(1);
  const params = useSearchParams();
  const handled = useRef<string | null>(null);
  const client = useQueryClient();
  const favorites = useFavoriteHotels();
  const hotels = useQuery({
    queryKey: [...favoritesKey(userId), 'list', page],
    queryFn: async ({ signal }) =>
      favoritesApi.list(page, await requireSessionToken(getToken), signal),
    enabled: Boolean(userId),
  });
  const save = useMutation({
    mutationFn: async (id: string) => favoritesApi.save(id, await requireSessionToken(getToken)),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: favoritesKey(userId) });
      window.history.replaceState(null, '', '/favorites');
    },
  });
  const requested = params.get('save');
  useEffect(() => {
    if (userId && requested && /^\d{1,16}$/.test(requested) && handled.current !== requested) {
      handled.current = requested;
      save.mutate(requested);
    }
  }, [userId, requested, save]);
  const lastPage = hotels.data
    ? Math.max(1, Math.ceil(hotels.data.total / hotels.data.pageSize))
    : page;
  // Removal can empty the last page. Re-query the last remaining page before presenting it.
  if (hotels.data && page > lastPage) setPage(lastPage);
  return (
    <div lang="en">
      <AccountNavigation />
      <div className={styles.intro}>
        <div>
          <h1>Saved hotels</h1>
          <p>Your favourite hotels, ready for your next trip.</p>
        </div>
        <Button asChild variant="outline">
          <Link href="/hotels">Explore hotels</Link>
        </Button>
      </div>
      {hotels.error ? <RequestError error={hotels.error} /> : null}
      {save.error ? <RequestError error={save.error} /> : null}
      {favorites.error ? <p role="alert">{favorites.error}</p> : null}
      {hotels.isPending ? (
        <div className={styles.grid}>
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-96 rounded-2xl" />
          ))}
        </div>
      ) : null}
      {hotels.data?.total === 0 ? (
        <div className={styles.empty}>
          <Heart size={40} />
          <h2>Find somewhere you’ll love</h2>
          <p>
            Tap the heart on a hotel to keep it here. Your saved collection travels with you across
            devices.
          </p>
          <Button asChild>
            <Link href="/hotels">Find your next stay</Link>
          </Button>
        </div>
      ) : null}
      <div className={styles.grid}>
        {hotels.data?.items.map(({ hotel, id }) => (
          <article key={id} className={styles.hotel}>
            <div className={styles.image}>
              {hotel.images[0] ? (
                <Image
                  src={hotel.images[0]}
                  alt={hotel.name}
                  fill
                  sizes="(max-width:600px) 100vw, (max-width:950px) 50vw, 33vw"
                  unoptimized
                />
              ) : null}
              <button
                className={styles.save}
                type="button"
                aria-label={`Remove ${hotel.name} from saved hotels`}
                disabled={favorites.pending}
                onClick={() => favorites.toggle(hotel.id)}
              >
                <Heart size={21} fill="currentColor" />
              </button>
            </div>
            <div className={styles.content}>
              <h2>{hotel.name}</h2>
              <p className={styles.location}>
                <MapPin size={16} />
                {[hotel.city, hotel.countryCode].filter(Boolean).join(', ')}
              </p>
              <p className="text-sm text-muted-foreground">
                Choose your dates for current availability and prices.
              </p>
              <Button asChild variant="outline">
                <Link href={`/hotels/${encodeURIComponent(hotel.id)}`}>View hotel</Link>
              </Button>
            </div>
          </article>
        ))}
      </div>
      {hotels.data && (page > 1 || hotels.data.total > hotels.data.pageSize) ? (
        <nav className={styles.pagination} aria-label="Saved hotels pages">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span>
            Page {Math.min(page, lastPage)} of {lastPage}
          </span>
          <button
            type="button"
            disabled={page * hotels.data.pageSize >= hotels.data.total}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </nav>
      ) : null}
    </div>
  );
}
