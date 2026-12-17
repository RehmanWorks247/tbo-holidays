'use client';

import { useAuth } from '@clerk/nextjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { authenticationUrl } from '@/features/authentication/auth-redirect';
import { requireSessionToken } from '@/services/api/api-client';
import { favoritesApi } from '@/services/api/favorites.api';

export function signInToSave(id: string) {
  // A full navigation resets anonymous state before the external authentication handshake.
  window.location.assign(authenticationUrl('sign-in', `/favorites?save=${encodeURIComponent(id)}`));
}
const FavoritesContext = createContext({
  ids: [] as string[],
  error: '',
  pending: false,
  toggle: signInToSave,
});
export const favoritesKey = (userId: string | null | undefined) => ['favorites', userId] as const;

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const { userId, getToken, isSignedIn } = useAuth();
  const client = useQueryClient();
  const ids = useQuery({
    queryKey: [...favoritesKey(userId), 'ids'],
    queryFn: async ({ signal }) => favoritesApi.ids(await requireSessionToken(getToken), signal),
    enabled: Boolean(userId),
  });
  const mutation = useMutation({
    mutationFn: async (id: string) => {
      const token = await requireSessionToken(getToken);
      return ids.data?.hotelIds.includes(id)
        ? favoritesApi.remove(id, token)
        : favoritesApi.save(id, token);
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: favoritesKey(userId) });
    },
  });
  return (
    <FavoritesContext.Provider
      value={{
        ids: ids.data?.hotelIds ?? [],
        pending: mutation.isPending || (Boolean(userId) && ids.isPending),
        error:
          mutation.error || ids.error
            ? 'Your saved hotels could not be updated. Please try again.'
            : '',
        toggle: (id) => {
          if (!isSignedIn) signInToSave(id);
          else if (!mutation.isPending && !ids.isPending) mutation.mutate(id);
        },
      }}
    >
      {children}
    </FavoritesContext.Provider>
  );
}
export function useFavoriteHotels() {
  return useContext(FavoritesContext);
}

// This public shortlist is independent of authenticated, account-owned favourites.
const storageKey = 'holidays.shortlist.v1';
const idsSchema = z.array(z.string().regex(/^[1-9]\d{0,15}$/)).max(24);
const emptyIds: string[] = [];
const subscribe = () => () => {};
function initialIds() {
  if (typeof window === 'undefined') return emptyIds;
  try {
    return idsSchema.parse(JSON.parse(sessionStorage.getItem(storageKey) ?? '[]'));
  } catch {
    return emptyIds;
  }
}
export function SessionFavoritesProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState(initialIds);
  const [error, setError] = useState('');
  const ids = useSyncExternalStore(
    subscribe,
    () => saved,
    () => emptyIds,
  );
  function toggle(id: string) {
    const next = ids.includes(id) ? ids.filter((item) => item !== id) : [id, ...ids];
    if (!idsSchema.safeParse(next).success) {
      setError('This shortlist holds up to 24 hotels. Remove one to save another.');
      return;
    }
    setSaved(next);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setError('');
    } catch {
      setError('Storage is unavailable. Your list will reset when you reload.');
    }
  }
  return (
    <FavoritesContext.Provider value={{ ids, error, pending: false, toggle }}>
      {children}
    </FavoritesContext.Provider>
  );
}
