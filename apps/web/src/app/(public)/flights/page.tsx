import type { Metadata } from 'next';

import { FlightSearch } from '@/features/flights/flight-search';
import { flightFieldNames } from '@/features/flights/flight-search-params';

export const metadata: Metadata = {
  title: 'Search flights',
  description: 'Search one-way and return flights and review current fares.',
};

export default async function FlightsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const fields = Object.fromEntries(
    flightFieldNames.flatMap((key) =>
      typeof params[key] === 'string' ? [[key, params[key]]] : [],
    ),
  );
  return (
    <FlightSearch
      key={new URLSearchParams(fields).toString()}
      fields={fields}
      submitted={params.search === '1'}
    />
  );
}
