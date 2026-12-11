'use client';

import { createContext, type ReactNode, useContext, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { type Destination, destinations } from '@/features/hotel-search/data/home-destinations';

type DestinationId = Destination['id'];
type InspirationSnapshot = {
  savedIds: readonly DestinationId[];
  storageError: 'read' | 'write' | null;
};
const empty: InspirationSnapshot = { savedIds: [], storageError: null };
const savedDestinationsStorageName = 'umrah.saved-destinations.v1';
const savedSchema = z.array(z.enum(destinations.map(({ id }) => id))).max(destinations.length);
const HolidayInspirationContext = createContext<
  (InspirationSnapshot & { toggleSaved: (id: DestinationId) => void }) | null
>(null);

function createInspirationStore() {
  let snapshot = empty;
  let restored = false;
  const listeners = new Set<() => void>();
  function publish(next: InspirationSnapshot) {
    snapshot = next;
    listeners.forEach((listener) => listener());
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (!restored) {
        restored = true;
        try {
          const stored = window.sessionStorage.getItem(savedDestinationsStorageName);
          if (stored !== null) {
            const savedIds = savedSchema.parse(JSON.parse(stored));
            publish({ savedIds: [...new Set(savedIds)], storageError: null });
          }
        } catch {
          publish({ savedIds: [], storageError: 'read' });
        }
      }
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => empty,
    toggleSaved(id: DestinationId) {
      const savedIds = snapshot.savedIds.includes(id)
        ? snapshot.savedIds.filter((current) => current !== id)
        : [...snapshot.savedIds, id];
      try {
        window.sessionStorage.setItem(savedDestinationsStorageName, JSON.stringify(savedIds));
        publish({ savedIds, storageError: null });
      } catch {
        publish({ savedIds, storageError: 'write' });
      }
    },
  };
}

export function HolidayInspirationProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createInspirationStore);
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  return (
    <HolidayInspirationContext.Provider value={{ ...snapshot, toggleSaved: store.toggleSaved }}>
      {children}
    </HolidayInspirationContext.Provider>
  );
}

export function useHolidayInspiration() {
  const context = useContext(HolidayInspirationContext);
  if (!context)
    throw new Error('useHolidayInspiration must be used within HolidayInspirationProvider.');
  return context;
}
