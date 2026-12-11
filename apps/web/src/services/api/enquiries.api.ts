import { enquiryListSchema, enquirySchema, type HolidayPlan } from '@hotel/contracts';

import { apiRequest } from './api-client';

const customerPath = '/users/me/holiday-enquiries';
const queuePath = '/admin/holiday-enquiries';

export const enquiriesApi = {
  submit: (plan: HolidayPlan, token: string) =>
    apiRequest(customerPath, enquirySchema, { method: 'PUT', body: plan, token }),
  list: (page: number, admin: boolean, token: string, signal?: AbortSignal) =>
    apiRequest((admin ? queuePath : customerPath) + '?page=' + page, enquiryListSchema, {
      token,
      signal,
    }),
  answer: (id: string, reply: string, token: string) =>
    apiRequest(queuePath + '/' + encodeURIComponent(id) + '/reply', enquirySchema, {
      method: 'PUT',
      body: { reply },
      token,
    }),
};
