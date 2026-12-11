import { redirect } from 'next/navigation';

import { linkedHolidayHref } from '@/features/holidays/holiday-results-query';

export default async function LinkedHolidayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(linkedHolidayHref(await searchParams));
}
