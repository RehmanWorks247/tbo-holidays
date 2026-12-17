import type {
  CancellationPolicy,
  Hotel,
  HotelMapPricesRequest,
  HotelRateTerms,
  HotelSearchRequest,
  HotelSpecialRequest,
} from '@hotel/contracts';
import { z } from 'zod';

export const HOTEL_SUPPLIER = Symbol('HOTEL_SUPPLIER');

/** Provider-neutral amounts, in integer minor units. Total includes these three components. */
export interface SupplierPrice {
  currency: string;
  baseAmount: number;
  taxAmount: number;
  feeAmount: number;
  /** Supplier sales floor in the same currency, not an additional supplier charge. */
  minimumSellingAmount?: number;
}

// Private quote evidence. Only non-sensitive identifiers and minor units may be persisted.
export const supplierFundingSchema = z.strictObject({
  method: z.enum(['credit', 'virtual-card', 'stored-card']),
  accountScope: z.hash('sha256'),
  sourceScope: z.hash('sha256'),
  amount: z.number().int().nonnegative().max(2_000_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/),
  feeAmount: z.literal(0),
});
export type SupplierFunding = z.infer<typeof supplierFundingSchema>;

export interface SupplierRate {
  funding?: SupplierFunding;
  hotelId: string;
  supplierRateId: string;
  roomName: string;
  roomTypeKeys?: string[];
  mealType?: string;
  refundable: boolean;
  price: SupplierPrice;
  cancellationPolicies: CancellationPolicy[];
  terms?: HotelRateTerms;
}

/** One canonical snapshot for quote acceptance and later fulfillment comparison. */
export function supplierPolicySnapshot(rate: SupplierRate) {
  return {
    refundable: rate.refundable,
    ...(rate.mealType ? { mealType: rate.mealType } : {}),
    cancellationPolicies: rate.cancellationPolicies,
    ...(rate.terms ? { terms: rate.terms } : {}),
  };
}

export interface SupplierSearchResult {
  hotel: Hotel;
  rates: SupplierRate[];
}

export interface SupplierBookingRequest {
  /** Persist once before dispatch. A timeout must be reconciled with this reference. */
  clientReference: string;
  bookingReference?: string;
  supplierRateId: string;
  hotelId: string;
  checkIn: string;
  checkOut: string;
  nationality: string;
  rooms: HotelSearchRequest['rooms'];
  guests: {
    title?: string;
    firstName: string;
    lastName: string;
    type: 'ADULT' | 'CHILD';
    age?: number;
    roomIndex: number;
  }[];
  contact: { email: string; phone: string };
  specialRequest?: HotelSpecialRequest;
  funding?: SupplierFunding;
  expectedPrice: SupplierPrice;
}

export interface SupplierBookingResult {
  /** "failed" means definitive rejection. Absence/unknown/eventual consistency means "pending". */
  status: 'confirmed' | 'pending' | 'failed' | 'cancelled';
  supplierBookingId?: string;
  confirmationNumber?: string;
  hotelConfirmationNumber?: string;
  /** The supplier acknowledged Book, but detailed itinerary and settlement still need lookup. */
  requiresVerification?: boolean;
  /** Confirmed itinerary with a different observed net settlement, in its own minor units. */
  settlementReview?: { currency: string; amount: number };
}

export interface SupplierBookingLookup {
  fundingMethod?: SupplierFunding['method'];
  clientReference: string;
  bookingReference?: string;
  supplierBookingId?: string;
  verification?: {
    bookedOn: string;
    hotelId: string;
    checkIn: string;
    checkOut: string;
    roomNames: string[];
    currency: string;
    netAmount: number;
  };
}

export interface HotelSupplier {
  readonly name: string;
  /** Non-secret account/environment fingerprint used to isolate cached supplier data. */
  readonly cacheScope?: string;
  /** Recheck the accepted agency source before offering or resuming checkout. */
  matchesFunding?(funding: SupplierFunding | undefined): boolean;
  searchHotels(input: HotelSearchRequest): Promise<SupplierSearchResult[]>;
  /** One bounded availability read, restricted to active mappable catalogue entries. */
  searchMapPrices?(input: HotelMapPricesRequest): Promise<SupplierSearchResult[]>;
  getHotelDetails(hotelId: string): Promise<Hotel>;
  getAvailability(hotelId: string, input: HotelSearchRequest): Promise<SupplierRate[]>;
  recheckPrice(supplierRateId: string): Promise<SupplierRate>;
  createBooking(input: SupplierBookingRequest): Promise<SupplierBookingResult>;
  /**
   * Resolve by the original persisted client reference. A temporary "not found"
   * must return pending; it does not prove rejection or authorize a refund/retry.
   */
  getBooking(reference: SupplierBookingLookup): Promise<SupplierBookingResult>;
  /** Local preflight only. Disabled adapters must fail before a durable dispatch claim. */
  assertCancellationAvailable?(): void;
  cancelBooking(input: {
    clientReference: string;
    supplierBookingId: string;
  }): Promise<{ status: 'cancelled' | 'pending' }>;
}
