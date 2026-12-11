import {
  adminPackageContactSchema,
  adminPackageOfferListSchema,
  adminPackageOfferSchema,
  checkoutResponseSchema,
  enquirySchema,
  packageDocumentListSchema,
  packageDocumentSchema,
  packageOfferListSchema,
  type PackageOfferOutcome,
  type PackageOfferQuote,
  packageOfferSchema,
  packagePaymentStatusSchema,
  type PackageRefundApproval,
  paymentMethodsResponseSchema,
} from '@hotel/contracts';
import { z } from 'zod';

import { apiRequest } from './api-client';

const customerPath = '/users/me/package-offers';
const adminPath = '/admin/package-offers';

export const packageOffersApi = {
  list: (token: string, page: number, signal?: AbortSignal) =>
    apiRequest(customerPath + '?page=' + page, packageOfferListSchema, { token, signal }),
  get: (id: string, token: string, signal?: AbortSignal) =>
    apiRequest(
      customerPath + '/' + encodeURIComponent(id),
      z.object({ enquiry: enquirySchema, offer: packageOfferSchema }),
      { token, signal },
    ),
  request: (id: string, version: number, contactEmail: string, token: string) =>
    apiRequest(customerPath + '/' + encodeURIComponent(id) + '/request', packageOfferSchema, {
      token,
      method: 'PUT',
      body: { version, acceptTerms: true, contactEmail },
    }),
  queue: (token: string, page: number, view: 'all' | 'requested', signal?: AbortSignal) =>
    apiRequest(adminPath + '?view=' + view + '&page=' + page, adminPackageOfferListSchema, {
      token,
      signal,
    }),
  quote: (enquiryId: string, body: PackageOfferQuote, token: string) =>
    apiRequest(
      adminPath + '/' + encodeURIComponent(enquiryId) + '/quote',
      adminPackageOfferSchema,
      { method: 'PUT', body, token },
    ),
  outcome: (offerId: string, body: PackageOfferOutcome, token: string) =>
    apiRequest(
      adminPath + '/' + encodeURIComponent(offerId) + '/outcome',
      adminPackageOfferSchema,
      { method: 'PUT', body, token },
    ),
  methods: (offerId: string, token: string, signal?: AbortSignal) =>
    apiRequest(
      '/payments/packages/methods/' + encodeURIComponent(offerId),
      paymentMethodsResponseSchema,
      { token, signal },
    ),
  documents: (id: string, staff: boolean, token: string, signal?: AbortSignal) =>
    apiRequest(
      (staff ? adminPath : customerPath) + '/' + encodeURIComponent(id) + '/documents',
      packageDocumentListSchema,
      { token, signal },
    ),
  uploadDocument: (id: string, body: FormData, token: string) =>
    apiRequest(adminPath + '/' + encodeURIComponent(id) + '/documents', packageDocumentSchema, {
      token,
      body,
      method: 'POST',
      timeoutMs: 60000,
    }),
  withdrawDocument: (id: string, documentId: string, token: string) =>
    apiRequest(
      adminPath + '/' + encodeURIComponent(id) + '/documents/' + encodeURIComponent(documentId),
      z.object({ withdrawn: z.literal(true) }),
      { token, method: 'DELETE' },
    ),
  status: (offerId: string, token: string, signal?: AbortSignal) =>
    apiRequest(
      '/payments/packages/' + encodeURIComponent(offerId) + '/status',
      packagePaymentStatusSchema,
      { token, signal },
    ),
  contact: (id: string, token: string) =>
    apiRequest(
      adminPath + '/' + encodeURIComponent(id) + '/contact',
      adminPackageContactSchema,
      { token },
    ),
  adminStatus: (offerId: string, token: string, signal?: AbortSignal) =>
    apiRequest(
      adminPath + '/' + encodeURIComponent(offerId) + '/payment',
      packagePaymentStatusSchema,
      { token, signal },
    ),
  refund: (offerId: string, body: PackageRefundApproval, token: string) =>
    apiRequest(
      adminPath + '/' + encodeURIComponent(offerId) + '/refund',
      packagePaymentStatusSchema,
      { token, method: 'PUT', body },
    ),
  checkout: (offerId: string, idempotencyKey: string, token: string) =>
    apiRequest('/payments/packages/checkout', checkoutResponseSchema, {
      token,
      method: 'POST',
      body: { bookingId: offerId, idempotencyKey },
    }),
};
