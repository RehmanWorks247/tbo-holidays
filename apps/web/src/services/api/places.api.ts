import {
  enquiryPlacesResponseSchema,
  placeResolveResponseSchema,
  placeSuggestionsResponseSchema,
} from '@hotel/contracts';
import { z } from 'zod';

import { apiRequest } from './api-client';

export type PlaceSuggestions = z.infer<typeof placeSuggestionsResponseSchema>;
export const placesApi = {
  enquiryPlaces: (query: string, signal?: AbortSignal) =>
    apiRequest(
      '/hotels/enquiry-places?' + new URLSearchParams({ query }),
      enquiryPlacesResponseSchema,
      { signal },
    ),
  suggestions: (query: string, sessionToken: string, signal?: AbortSignal) =>
    apiRequest(
      `/hotels/places/suggestions?${new URLSearchParams({ query, sessionToken })}`,
      placeSuggestionsResponseSchema,
      { signal },
    ),
  resolve: (placeId: string, sessionToken: string, signal?: AbortSignal, allowEnquiry = false) =>
    apiRequest('/hotels/places/resolve', placeResolveResponseSchema, {
      method: 'POST',
      signal,
      body: { placeId, sessionToken, ...(allowEnquiry ? { allowEnquiry } : {}) },
    }),
};
