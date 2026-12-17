'use client';

import {
  currencySchema,
  dateOnlySchema,
  holidayPlanSchema,
  type Hotel,
  hotelSchema,
} from '@hotel/contracts';
import { useEffect, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { holidayResultsHref } from '@/features/holidays/holiday-results-query';
import { addNights } from '@/features/holidays/itinerary';

import { serializeHotelLink } from '../utils/search-params';

// Store just enough to repeat a search. Re-price on return, with the visitor's
// current country. Never replay a rate, a flight offer, or a raw URL.
const key = 'holidays.recent-hotels.v1';
const entry = hotelSchema.pick({ name: true, city: true, starRating: true }).extend({
  id: z.string().regex(/^[1-9]\d{0,15}$/),
  images: z.array(z.url({ protocol: /^https$/ })).max(4),
  destination: z.string().trim().min(1).max(100),
  checkIn: dateOnlySchema,
  nights: z.number().int().min(1).max(90),
  rooms: holidayPlanSchema.shape.rooms,
  currency: currencySchema,
  airport: holidayPlanSchema.shape.airport.optional(),
  additionalAirports: holidayPlanSchema.shape.additionalAirports,
  flexibility: holidayPlanSchema.shape.flexibility.optional(),
});
export type RecentHotel = z.infer<typeof entry>;
type Stay = Pick<
  RecentHotel,
  | 'destination'
  | 'checkIn'
  | 'nights'
  | 'rooms'
  | 'currency'
  | 'airport'
  | 'additionalAirports'
  | 'flexibility'
>;
export function recentHotelHref(item: Omit<RecentHotel, 'images'>) {
  const { id, checkIn, nights, rooms, airport, currency, additionalAirports, flexibility } = item;
  const checkOut = addNights(checkIn, nights);
  const stay = { destination: item.destination, hotelId: id, checkIn, checkOut, rooms };
  if (!airport) return '/hotels/' + id + '?' + serializeHotelLink({ ...stay, currency });
  const results = holidayResultsHref({
    ...stay,
    hotelName: item.name.slice(0, 100),
    destinationLabel: item.city?.slice(0, 100),
    airport,
    additionalAirports,
    nights,
    flexibility: flexibility ?? 0,
  });
  return results.replace('/holidays?', '/holidays/' + id + '?') + '&dealCurrency=' + currency;
}

const history = z.array(entry).max(6);
const empty: RecentHotel[] = [];
let snapshot: RecentHotel[] | undefined;
const listeners = new Set<() => void>();
function restore() {
  if (snapshot) return snapshot;
  try {
    const raw = window.sessionStorage.getItem(key);
    const today = new Date().toISOString().slice(0, 10);
    snapshot = raw ? history.parse(JSON.parse(raw)).filter((item) => item.checkIn >= today) : empty;
  } catch {
    // Invalid or blocked browser storage starts a fresh in-memory list.
    snapshot = empty;
  }
  return snapshot;
}
function publish(next: RecentHotel[]) {
  snapshot = next;
  try {
    if (next.length) window.sessionStorage.setItem(key, JSON.stringify(next));
    else window.sessionStorage.removeItem(key);
  } catch {
    // Keep history available during client navigation in private browsers.
    snapshot = next;
  }
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function useRecentHotels() {
  return useSyncExternalStore(subscribe, restore, () => empty);
}
export function removeRecentHotel(id?: string) {
  publish(id ? restore().filter((item) => item.id !== id) : empty);
}
export function useRememberHotel(hotel: Hotel, stay: Stay) {
  const encoded = JSON.stringify(stay);
  useEffect(() => {
    if (hotel.source === 'mock') return;
    const parsed = entry.safeParse({
      ...hotel,
      ...(JSON.parse(encoded) as Stay),
      images: hotel.images.slice(0, 4),
    });
    if (!parsed.success) return;
    publish([parsed.data, ...restore().filter((item) => item.id !== hotel.id)].slice(0, 6));
  }, [hotel, encoded]);
}
