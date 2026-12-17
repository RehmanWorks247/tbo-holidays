import type { BookingResponse } from '@hotel/contracts';
import { cancellationPolicySchema, currencySchema, hotelRateTermsSchema } from '@hotel/contracts';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

import { averagePerTraveller } from '../../pricing/currency.service';
import { customerSnapshotSchema, hotelDocumentEnvironment } from '../booking-snapshots';

export type BookingWithDetails = Prisma.BookingGetPayload<{
  include: { rooms: true; guests: true };
}>;

type Extras = {
  refunds?: {
    id: string;
    amount: number;
    currency: string;
    status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
    createdAt: Date;
  }[];
  quote?: { expiresAt: Date; supplierMetadata?: Prisma.JsonValue };
  payments?: {
    id: string;
    provider: string;
    status: BookingResponse['paymentStatus'];
    amount: number;
    currency: string;
    createdAt: Date;
  }[];
  auditLogs?: { action: string; createdAt: Date }[];
  cancellation?: {
    status: string;
    requestedAt: Date;
    penaltyExpiresAt: Date | null;
    penaltyAmount: number | null;
    refundAmount: number | null;
  } | null;
};
export function toBookingResponse(
  booking: BookingWithDetails & Extras,
  activeEnvironment?: BookingResponse['supplierEnvironment'],
): BookingResponse {
  const supplierEnvironment = hotelDocumentEnvironment(
    booking.supplier,
    booking.quote?.supplierMetadata,
    activeEnvironment,
  );
  const supplierSettlementReview =
    booking.supplier === 'TBO' &&
    booking.bookingStatus === 'RECONCILIATION_REQUIRED' &&
    booking.failureCode === 'SUPPLIER_SETTLEMENT_REVIEW' &&
    !!booking.confirmedAt &&
    !!booking.confirmationNumber?.trim();
  const policy = z
    .object({
      refundable: z.boolean().optional(),
      mealType: z.string().optional(),
      cancellationPolicies: z.array(cancellationPolicySchema).optional(),
      terms: hotelRateTermsSchema.optional(),
    })
    .parse(booking.policySnapshot);
  const contact = customerSnapshotSchema.nullable().parse(booking.customerSnapshot);
  const rooms = booking.rooms.map((room) => ({
    roomIndex: room.roomIndex,
    name: policy.terms?.roomNames[room.roomIndex] ?? room.roomName,
    adults: room.adults,
    childrenAges: z.array(z.number()).parse(room.childrenAges),
  }));
  const travellers = rooms.reduce(
    (count, room) => count + room.adults + room.childrenAges.length,
    0,
  );
  return {
    ...policy,
    ...(supplierSettlementReview ? { supplierSettlementReview: true } : {}),
    ...(supplierEnvironment ? { supplierEnvironment } : {}),
    ...(booking.confirmationNumber ? { confirmationReference: booking.confirmationNumber } : {}),
    ...(booking.hotelConfirmationNumber
      ? { hotelConfirmationNumber: booking.hotelConfirmationNumber }
      : {}),
    ...(contact ? { contactEmail: contact.email, contactPhone: contact.phone } : {}),
    ...(contact?.specialRequest ? { specialRequest: contact.specialRequest } : {}),
    ...(booking.quote ? { quoteExpiresAt: booking.quote.expiresAt.toISOString() } : {}),
    timeline:
      booking.auditLogs?.map((item) => ({
        event: item.action,
        at: item.createdAt.toISOString(),
      })) ?? [],
    payments:
      booking.payments?.map((payment) => ({
        id: payment.id,
        provider: payment.provider,
        status: payment.status,
        amount: payment.amount,
        currency: payment.currency,
        createdAt: payment.createdAt.toISOString(),
      })) ?? [],
    ...(booking.cancellation
      ? {
          cancellation: {
            status: z
              .enum(['requested', 'processing', 'cancelled', 'review'])
              .parse(booking.cancellation.status),
            requestedAt: booking.cancellation.requestedAt.toISOString(),
            ...(booking.cancellation.penaltyExpiresAt
              ? { penaltyExpiresAt: booking.cancellation.penaltyExpiresAt.toISOString() }
              : {}),
            ...(booking.cancellation.penaltyAmount !== null
              ? { penaltyAmount: booking.cancellation.penaltyAmount }
              : {}),
            ...(booking.cancellation.refundAmount !== null
              ? { refundAmount: booking.cancellation.refundAmount }
              : {}),
          },
        }
      : {}),
    refunds:
      booking.refunds?.map((refund) => ({
        id: refund.id,
        amount: refund.amount,
        currency: refund.currency,
        status: refund.status,
        createdAt: refund.createdAt.toISOString(),
      })) ?? [],
    refundedAmount:
      booking.refunds
        ?.filter((r) => r.status === 'SUCCEEDED')
        .reduce((total, r) => total + r.amount, 0) ?? 0,
    voucherAvailable: booking.bookingStatus === 'BOOKING_CONFIRMED',
    id: booking.id,
    hotel: { id: booking.hotelCode, name: booking.hotelName, images: [], facilities: [] },
    checkIn: booking.checkIn.toISOString().slice(0, 10),
    checkOut: booking.checkOut.toISOString().slice(0, 10),
    rooms,
    ...(travellers > 0
      ? { averagePerTraveller: averagePerTraveller(booking.totalAmount, travellers) }
      : {}),
    guests: booking.guests.map((guest) => ({
      roomIndex: guest.roomIndex,
      title: z.enum(['Mr', 'Mrs', 'Ms', 'Miss', 'Master']).parse(guest.title),
      firstName: guest.firstName,
      lastName: guest.lastName,
      type: guest.type,
      ...(guest.age === null ? {} : { age: guest.age }),
      leadGuest: guest.leadGuest,
    })),
    price: {
      currency: currencySchema.parse(booking.currency),
      baseAmount: booking.baseAmount,
      taxAmount: booking.taxAmount,
      feeAmount: booking.feeAmount,
      markupAmount: booking.markupAmount,
      discountAmount: booking.discountAmount,
      totalAmount: booking.totalAmount,
    },
    bookingStatus: booking.bookingStatus,
    paymentStatus: booking.paymentStatus,
    createdAt: booking.createdAt.toISOString(),
    updatedAt: booking.updatedAt.toISOString(),
  };
}
