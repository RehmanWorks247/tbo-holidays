import {
  flightSearchRequestSchema,
  flightSegmentsSchema,
  flightTravellerSchema,
  priceBreakdownSchema,
} from '@hotel/contracts';
import type { FlightBooking, FlightQuote } from '@prisma/client';

import type { FlightLookupInput } from './flight-supplier';

export function flightLookupInput(
  order: FlightBooking & { quote: FlightQuote },
): FlightLookupInput {
  const travellers = flightTravellerSchema.array().parse(order.travellers);
  const price = priceBreakdownSchema.parse(order.quote.pricingSnapshot);
  return {
    reference: order.supplierReference ?? order.quote.supplierReference,
    clientReference: order.id,
    segments: flightSegmentsSchema.parse(order.quote.itinerary),
    ...(order.pnr ? { pnr: order.pnr } : {}),
    ...(order.supplierBookingId ? { bookingId: order.supplierBookingId } : {}),
    expectedPrice: {
      currency: price.currency,
      baseAmount: price.baseAmount,
      taxAmount: price.taxAmount,
      feeAmount: price.feeAmount,
    },
    travellers: travellers.map(({ firstName, lastName }) => ({ firstName, lastName })),
    travellerCount: travellers.length,
  };
}

export function canRequestFlightCancellation(order: FlightBooking) {
  return (
    order.paymentStatus === 'PAYMENT_SUCCEEDED' &&
    Boolean(order.pnr && order.supplierBookingId) &&
    (order.status === 'TICKETED' ||
      (['HELD', 'REVIEW_REQUIRED'].includes(order.status) &&
        Boolean(order.bookAttemptedAt) &&
        !order.ticketAttemptedAt))
  );
}

export function flightQuoteMatchesCabin(itinerary: unknown, criteria: unknown): boolean {
  const segments = flightSegmentsSchema.safeParse(itinerary);
  const search = flightSearchRequestSchema.safeParse(criteria);
  return (
    segments.success &&
    search.success &&
    segments.data.every((leg) => leg.every((s) => s.cabinClass === search.data.cabinClass))
  );
}
