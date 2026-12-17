import {
  type HotelCatalogMapQuery,
  type HotelCatalogQuery,
  hotelCatalogResponseSchema,
  hotelDestinationsResponseSchema,
  type HotelMapPricesRequest,
  hotelMapResponseSchema,
  hotelSchema,
  hotelSearchResponseSchema,
  hotelSearchSuggestionsResponseSchema,
  type MockHotelSearchRequest,
  quoteResponseSchema,
} from '@hotel/contracts';

import {
  serializeHotelCatalog,
  serializeHotelSearch,
} from '@/features/hotel-search/utils/search-params';
import { apiRequest } from '@/services/api/api-client';

export const hotelsApi = {
  mapPrices: (body: HotelMapPricesRequest, signal?: AbortSignal) =>
    apiRequest('/hotels/search/map/prices', hotelMapResponseSchema, {
      method: 'POST',
      body,
      signal,
      timeoutMs: 120_000,
    }),
  catalogMap: (request: HotelCatalogMapQuery, signal?: AbortSignal) => {
    const query = new URLSearchParams(serializeHotelCatalog(request));
    for (const key of ['hotelId', 'south', 'north', 'west', 'east'] as const) {
      if (request[key] !== undefined) query.set(key, String(request[key]));
    }
    return apiRequest(`/hotels/catalog/map?${query}`, hotelMapResponseSchema, { signal });
  },
  searchMap: (request: MockHotelSearchRequest, signal?: AbortSignal) =>
    apiRequest(`/hotels/search/map?${serializeHotelSearch(request)}`, hotelMapResponseSchema, {
      signal,
      timeoutMs: 120_000,
    }),
  catalog: (request: HotelCatalogQuery, signal?: AbortSignal) =>
    apiRequest(`/hotels/catalog?${serializeHotelCatalog(request)}`, hotelCatalogResponseSchema, {
      signal,
    }),
  destinations: (signal?: AbortSignal) =>
    apiRequest('/hotels/destinations', hotelDestinationsResponseSchema, { signal }),
  suggestions: (query: string, signal?: AbortSignal, featured = false, limit = featured ? 3 : 10) =>
    apiRequest(
      `/hotels/suggestions?${new URLSearchParams({ query, limit: String(limit), ...(featured ? { featured: 'hotels' } : {}) })}`,
      hotelSearchSuggestionsResponseSchema,
      { signal },
    ),
  search: (request: MockHotelSearchRequest, signal?: AbortSignal) =>
    apiRequest(`/hotels/search?${serializeHotelSearch(request)}`, hotelSearchResponseSchema, {
      signal,
      timeoutMs: 120_000,
    }),
  details: (id: string, signal?: AbortSignal) =>
    apiRequest(`/hotels/${encodeURIComponent(id)}`, hotelSchema, { signal }),
  recheck: (rateId: string, token: string) =>
    apiRequest('/hotels/recheck', quoteResponseSchema, { method: 'POST', body: { rateId }, token }),
};
