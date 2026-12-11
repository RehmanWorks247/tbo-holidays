import {
  type HolidayEstimateRequest,
  holidayEstimateSchema,
  type HolidayReviewRequest,
  holidayReviewSchema,
} from '@hotel/contracts';

import { apiRequest } from './api-client';

export const holidaysApi = {
  estimate: (selection: HolidayEstimateRequest, signal?: AbortSignal) =>
    apiRequest('/holidays/estimate', holidayEstimateSchema, {
      method: 'POST',
      body: selection,
      signal,
    }),
  review: (selection: HolidayReviewRequest, token: string, signal?: AbortSignal) =>
    apiRequest('/holidays/review', holidayReviewSchema, {
      method: 'POST',
      body: selection,
      token,
      signal,
    }),
};
