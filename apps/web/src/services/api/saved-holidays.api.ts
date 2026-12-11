import {
  type HolidayPlan,
  removeFavoriteResponseSchema,
  savedHolidayListSchema,
  savedHolidaySchema,
} from '@hotel/contracts';

import { apiRequest } from './api-client';

const path = '/users/me/saved-holidays';
export const savedHolidaysApi = {
  save: (plan: HolidayPlan, token: string) =>
    apiRequest(path, savedHolidaySchema, { method: 'PUT', token, body: plan }),
  list: (page: number, token: string, signal?: AbortSignal) =>
    apiRequest(path + '?page=' + page, savedHolidayListSchema, { token, signal }),
  get: (id: string, token: string, signal?: AbortSignal) =>
    apiRequest(path + '/' + encodeURIComponent(id), savedHolidaySchema, { token, signal }),
  remove: (id: string, token: string) =>
    apiRequest(path + '/' + encodeURIComponent(id), removeFavoriteResponseSchema, {
      method: 'DELETE',
      token,
    }),
};
