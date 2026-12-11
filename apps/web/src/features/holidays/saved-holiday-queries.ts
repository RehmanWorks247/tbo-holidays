import type { QueryClient } from '@tanstack/react-query';

export function savedHolidaysKey(userId?: string | null) {
  return ['saved-holidays', userId] as const;
}

export async function refreshSavedHolidays(client: QueryClient, userId?: string | null) {
  const filter = { queryKey: savedHolidaysKey(userId) };
  // An initial list request can still be reading the shortlist from before the write.
  await client.cancelQueries(filter);
  await client.invalidateQueries(filter);
}
