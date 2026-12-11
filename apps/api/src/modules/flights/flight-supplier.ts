import type {
  FlightContact,
  FlightSearchRequest,
  FlightSegment,
  FlightServiceOption,
  FlightServiceSelection,
  FlightTraveller,
} from '@hotel/contracts';

export const FLIGHT_SUPPLIER = Symbol('FLIGHT_SUPPLIER');

export interface SupplierFlightPrice {
  currency: string;
  baseAmount: number;
  taxAmount: number;
  feeAmount: number;
  minimumSellingAmount?: number;
}

export interface SupplierFlightOffer {
  reference: string;
  reconciliationReference: string;
  segments: FlightSegment[][];
  price: SupplierFlightPrice;
  isLcc: boolean;
  refundable: boolean;
}
export interface SupplierFlightReview extends SupplierFlightOffer {
  rules: string[];
  services: FlightServiceOption[];
  bookingSupported: boolean;
  passportRequired: boolean;
}

export interface FlightDispatchReceipt {
  status: 'held' | 'pending';
  pnr?: string;
  bookingId?: string;
}
export interface FlightSupplier {
  prepareDispatch?(
    input: FlightDispatchInput,
    operation: 'book' | 'ticket',
  ): Promise<() => Promise<FlightDispatchReceipt>>;
  readonly cacheScope: string;
  search(input: FlightSearchRequest, endUserIp: string): Promise<SupplierFlightOffer[]>;
  dispatch(
    input: FlightDispatchInput,
    operation: 'book' | 'ticket',
  ): Promise<FlightDispatchReceipt>;
  getBooking(input: FlightLookupInput): Promise<FlightLookupResult>;
  assertReleaseAvailable?(): void;
  assertRefundAvailable?(): void;
  quoteTicketRefund?(
    input: FlightLookupInput & { pnr: string; bookingId: string },
  ): Promise<SupplierFlightRefundQuote>;
  submitTicketRefund?(
    input: FlightLookupInput & { pnr: string; bookingId: string },
    accepted: SupplierFlightRefundQuote,
  ): Promise<{
    status: 'pending' | 'credited' | 'mismatch';
    creditNote?: string;
    currency?: string;
    creditAmount?: number;
  }>;

  releaseHold?(input: FlightLookupInput & { pnr: string; bookingId: string }): Promise<void>;
  reviewHeld?(reference: string, criteria: FlightSearchRequest): Promise<SupplierFlightReview>;
  review(
    reference: string,
    criteria: FlightSearchRequest,
    selections?: FlightServiceSelection[],
  ): Promise<SupplierFlightReview>;
}

export interface FlightDispatchInput {
  review: SupplierFlightReview;
  criteria: FlightSearchRequest;
  travellers: FlightTraveller[];
  contact: FlightContact;
  clientReference: string;
  hold?: { pnr: string; bookingId: string };
}
export interface FlightLookupInput {
  reference: string;
  clientReference: string;
  segments: FlightSegment[][];
  pnr?: string;
  bookingId?: string;
  travellerCount: number;
  expectedPrice: SupplierFlightPrice;
  travellers: Pick<FlightTraveller, 'firstName' | 'lastName'>[];
}

export interface FlightLookupResult {
  status: 'held' | 'ticketed' | 'pending' | 'released';
  pnr?: string;
  bookingId?: string;
  tickets?: { passengerIndex: number; number: string }[];
}

export interface SupplierFlightRefundQuote {
  reference: string;
  currency: string;
  creditAmount: number;
}
