import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, it } from 'vitest';

import { refreshSavedHolidays, savedHolidaysKey } from './saved-holiday-queries';

it.each([
  [0, 1],
  [1, 0],
])(
  'discards a slow initial list when a write changes the count from %i to %i',
  async (before, after) => {
    const client = new QueryClient();
    const key = [...savedHolidaysKey('traveller'), 1];
    const original = Promise.withResolvers<number>();
    let reads = 0;
    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn: () => (++reads === 1 ? original.promise : Promise.resolve(after)),
    });
    const stop = observer.subscribe(() => {});
    try {
      expect(reads).toBe(1);
      await refreshSavedHolidays(client, 'traveller');
      original.resolve(before);
      await original.promise;
      expect(reads).toBe(2);
      expect(client.getQueryData(key)).toBe(after);
    } finally {
      stop();
      client.clear();
    }
  },
);
