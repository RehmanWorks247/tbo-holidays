import type { PaymentMethodsResponse } from '@hotel/contracts';

export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');
export type BookingProduct = 'hotel' | 'flight' | 'package';

export interface CreatePaymentInput {
  product?: BookingProduct;
  merchantAccountId?: string;
  paymentId: string;
  bookingId: string;
  idempotencyKey: string;
  amount: number;
  currency: string;
}

export interface VerifiedPaymentEvent {
  bookingId?: string;
  merchantAccountId?: string;
  id: string;
  paymentId: string;
  providerPaymentId: string;
  type: 'payment.succeeded' | 'payment.failed';
  amount: number;
  currency: string;
}

export interface PaymentLookup {
  uncaptured?: boolean;
  approvedForCapture?: boolean;
  openCheckout?: { redirectUrl: string; expiresAt: Date };
  bookingId?: string;
  merchantAccountId?: string;
  providerPaymentId: string;
  paymentId: string;
  amount: number;
  currency: string;
  status: 'pending' | 'succeeded' | 'failed';
}

export interface RefundInput {
  originalBooking?: {
    paymentId: string;
    bookingId: string;
    grossAmount: number;
  };
  originalPackage?: {
    paymentId: string;
    offerId: string;
    merchantAccountId: string;
    grossAmount: number;
  };
  providerPaymentId: string;
  amount: number;
  currency: string;
  idempotencyKey: string;
}

export interface RefundLookup {
  providerRefundId: string;
  status: 'pending' | 'succeeded' | 'failed';
}

// Adapters must verify a signature over the original raw bytes, enforce the
// provider's replay/timestamp policy, and only then return normalized events.
export interface PaymentProvider {
  readonly name: string;
  assertConfigured(product?: BookingProduct): void;
  verifyMerchant?(accountId: string, environment: string, requireCharges?: boolean): Promise<void>;
  methods?(currency: string, product?: BookingProduct): PaymentMethodsResponse;
  createPayment(input: CreatePaymentInput): Promise<{
    providerPaymentId: string;
    redirectUrl: string;
    expiresAt: Date;
  }>;
  verifyWebhook(
    rawBody: Buffer,
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): Promise<
    VerifiedPaymentEvent | { type: 'payment.refresh'; id: string; providerPaymentId: string } | null
  >;
  captureApproved?(providerPaymentId: string, paymentId: string): Promise<void>;
  verifyPayment(providerPaymentId: string): Promise<PaymentLookup>;
  expireCheckout?(input: {
    providerPaymentId: string;
    paymentId: string;
    bookingId: string;
    amount: number;
    currency: string;
  }): Promise<void>;
  findPayment?(input: { paymentId: string; createdAt: Date }): Promise<PaymentLookup | null>;
  refundPayment(input: RefundInput): Promise<RefundLookup>;
  findRefund?(input: RefundInput & { providerRefundId?: string }): Promise<RefundLookup | null>;
}
