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

import { previewGateway } from './preview-gateway.server';

export class CatalogUnavailableError extends Error {
  constructor() {
    super('Hotel information is temporarily unavailable.');
  }
}
function unavailable(): never {
  throw new CatalogUnavailableError();
}

const apiBase = () => (process.env.API_INTERNAL_URL || publicEnvironment.apiUrl).replace(/\/$/, '');
export async function readPublicApi<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
  const preview = previewGateway();
  if (publicEnvironment.apiUrl === '/api/v1' && !preview) unavailable();
  const response = await fetch(`${preview?.base ?? apiBase()}${path}`, {
    ...(preview ? { headers: preview.headers, redirect: 'error' } : {}),
    next: { revalidate: 3600 },
    signal: AbortSignal.timeout(12_000),
  }).catch(unavailable);
  if (response.status === 404) return null;
  if (!response.ok) unavailable();
  const payload: unknown = await response.json().catch(unavailable);
  const parsed = z.object({ data: schema }).safeParse(payload);
  if (!parsed.success) unavailable();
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
