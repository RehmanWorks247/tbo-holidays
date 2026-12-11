import {
  favoriteIdsResponseSchema,
  favoriteListResponseSchema,
  favoriteResponseSchema,
} from '@hotel/contracts';
import { z } from 'zod';

import { apiRequest } from './api-client';

export const favoritesApi = {
  ids: (token: string, signal?: AbortSignal) =>
    apiRequest('/users/me/favorites/ids', favoriteIdsResponseSchema, { token, signal }),
  list: (page: number, token: string, signal?: AbortSignal) =>
    apiRequest(`/users/me/favorites?page=${page}&pageSize=12`, favoriteListResponseSchema, {
      token,
      signal,
    }),
  save: (hotelId: string, token: string) =>
    apiRequest(`/users/me/favorites/${encodeURIComponent(hotelId)}`, favoriteResponseSchema, {
      method: 'PUT',
      token,
    }),
  remove: (hotelId: string, token: string) =>
    apiRequest(
      `/users/me/favorites/${encodeURIComponent(hotelId)}`,
      z.object({ removed: z.boolean() }),
      { method: 'DELETE', token },
    ),
};
