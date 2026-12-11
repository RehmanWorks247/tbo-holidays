import type { Metadata } from 'next';
import { Suspense } from 'react';

import { Skeleton } from '@/components/ui/skeleton';
import { HolidayPlanner } from '@/features/holidays/holiday-planner';
import { HolidayResults } from '@/features/holidays/holiday-results';
import { parseOpenPlan } from '@/features/holidays/holiday-search-draft';
import { parsePlan } from '@/features/holidays/itinerary';
import { absoluteSiteUrl } from '@/services/api/hotels.server';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const params = await searchParams;
  return {
    title:
      params.plan || params.search || params.planner ? 'Flight + hotel planner' : 'Holiday search',
    description: 'Search flights and hotels by destination, departure airport, dates and rooms.',
    alternates: { canonical: absoluteSiteUrl('/holidays') },
    ...(Object.keys(params).length ? { robots: { index: false, follow: true } } : {}),
  };
}

export default async function HolidaysPage({ searchParams }: Props) {
  const params = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  if (params.plan !== undefined || params.search !== undefined || params.planner === '1') {
    const draft = parseOpenPlan(params.search);
    const saved = parsePlan(params.plan);
    return (
      <HolidayPlanner
        key={JSON.stringify(saved ?? draft)}
        today={today}
        saved={saved}
        draft={draft}
        invalid={(params.plan !== undefined && !saved) || (params.search !== undefined && !draft)}
      />
    );
  }
  return (
    <Suspense fallback={<Skeleton className="h-80" />}>
      <HolidayResults today={today} />
    </Suspense>
  );
}
