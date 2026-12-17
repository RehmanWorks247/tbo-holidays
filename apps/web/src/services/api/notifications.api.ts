import {
  type EmailDeal,
  emailDealResultSchema,
  type EmailPreferences,
  emailPreferencesSchema,
  unsubscribeResultSchema,
} from '@hotel/contracts';

import { apiRequest } from '@/services/api/api-client';

export const notificationsApi = {
  preferences: (token: string, signal?: AbortSignal) =>
    apiRequest('/notifications/preferences', emailPreferencesSchema, { token, signal }),
  update: (body: EmailPreferences, token: string) =>
    apiRequest('/notifications/preferences', emailPreferencesSchema, {
      method: 'PUT',
      body,
      token,
    }),
  queueDeal: (body: EmailDeal, token: string) =>
    apiRequest('/notifications/deals', emailDealResultSchema, { method: 'POST', body, token }),
  unsubscribe: (token: string) =>
    apiRequest('/notifications/unsubscribe', unsubscribeResultSchema, {
      method: 'POST',
      body: { token },
    }),
};
