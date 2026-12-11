import 'server-only';

import {
  hotelCatalogResponseSchema,
  hotelDestinationsResponseSchema,
  hotelSchema,
  hotelSeoIndexSchema,
} from '@hotel/contracts';
import { cache } from 'react';
import { z } from 'zod';

import { publicEnvironment } from '@/config/env';
import { siteOrigin } from '@/config/server-env';

export class CatalogUnavailableError extends Error {}
const apiBase = () => (process.env.API_INTERNAL_URL || publicEnvironment.apiUrl).replace(/\/$/, '');
export async function readPublicApi<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
  const response = await fetch(`${apiBase()}${path}`, {
    next: { revalidate: 3600 },
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 404) return null;
  if (!response.ok)
    throw new CatalogUnavailableError('Hotel information is temporarily unavailable.');
  const parsed = z.object({ data: schema }).safeParse(await response.json());
  if (!parsed.success)
    throw new CatalogUnavailableError('Hotel information is temporarily unavailable.');
  return parsed.data.data;
}
export const readHotel = cache((id: string) => {
  if (!/^(?:\d{1,16}|mock-[a-z]+-\d{2})$/.test(id)) return Promise.resolve(null);
  return readPublicApi(`/hotels/${encodeURIComponent(id)}`, hotelSchema);
});
export const readDestinations = cache(() =>
  readPublicApi('/hotels/destinations', hotelDestinationsResponseSchema),
);
export const readCatalog = cache((queryString: string) =>
  readPublicApi(`/hotels/catalog?${queryString}`, hotelCatalogResponseSchema),
);
export const readSeoIndex = (page = 1) =>
  readPublicApi(`/hotels/seo-index?page=${page}&pageSize=5000`, hotelSeoIndexSchema);
export const absoluteSiteUrl = (path: string) => new URL(path, siteOrigin()).href;
export const xmlEscape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
