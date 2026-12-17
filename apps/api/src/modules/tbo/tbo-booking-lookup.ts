import { isDeepStrictEqual } from 'node:util';

import type { ConfigService } from '@nestjs/config';
import type { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import type { SupplierBookingLookup, SupplierBookingResult } from '../hotels/hotel-supplier';
import type { CurrencyService } from '../pricing/currency.service';
import {
  tboBookingDetailSchema,
  tboConfirmedStaySchema,
  tboHistoryMatchSchema,
  tboHistoryResponseSchema,
} from './dto/tbo-booking.schemas';
import { requiredText } from './mappers/tbo-hotel.mapper';
import { bookingRequest } from './tbo-booking.transport';
import { paymentMode } from './tbo-hotel-settlement';

type Config = ConfigService<Environment, true>;
type Evidence = NonNullable<SupplierBookingLookup['verification']>;
type HistoryRow = z.infer<typeof tboHistoryMatchSchema>;

function invalidResponse() {
  return new DomainError(
    'INVALID_SUPPLIER_RESPONSE',
    'The supplier returned an unsupported response.',
    502,
  );
}

function historyDate(isoDate: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw invalidResponse();
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  return `${match[3]}-${months[Number(match[2]) - 1]}-${match[1]}`;
}

async function matchingHistory(
  config: Config,
  clientReference: string,
  stay: Evidence,
): Promise<HistoryRow | undefined> {
  const envelope = tboHistoryResponseSchema.safeParse(
    await bookingRequest(config, 'BookingDetailsbasedondate', {
      FromDate: stay.bookedOn,
      ToDate: stay.bookedOn,
    }),
  );
  if (!envelope.success) throw invalidResponse();
  if (envelope.data.Status.Code !== 200) return;
  const matches = envelope.data.BookingDetail?.filter(
    (row) => row.ClientReferenceNumber === clientReference,
  );
  if (matches?.length !== 1) return;
  const row = tboHistoryMatchSchema.safeParse(matches[0]);
  if (
    !row.success ||
    row.data.TBOHotelCode !== stay.hotelId ||
    row.data.CheckInDate !== historyDate(stay.checkIn) ||
    row.data.CheckOutDate !== historyDate(stay.checkOut) ||
    row.data.BookingDate !== historyDate(stay.bookedOn)
  )
    return;
  return row.data;
}

async function lookup(
  config: Config,
  method: SupplierBookingLookup['fundingMethod'],
  body: Record<string, string>,
) {
  const result = tboBookingDetailSchema.safeParse(
    await bookingRequest(config, 'BookingDetail', {
      ...body,
      PaymentMode: paymentMode[method ?? 'credit'],
    }),
  );
  if (!result.success) throw invalidResponse();
  return result.data;
}

function matchesDay(value: string, day: string) {
  return value === day || value === day + 'T00:00:00';
}

export async function getTboBooking(
  config: Config,
  money: CurrencyService,
  ref: SupplierBookingLookup,
): Promise<SupplierBookingResult> {
  if (!ref.supplierBookingId && !ref.bookingReference)
    throw new DomainError(
      'SUPPLIER_REFERENCE_REQUIRED',
      'The original supplier lookup reference is required.',
      503,
    );
  let confirmation = ref.supplierBookingId;
  let result = await lookup(
    config,
    ref.fundingMethod,
    confirmation
      ? { ConfirmationNumber: confirmation }
      : { BookingReferenceId: ref.bookingReference! },
  );
  const { verification } = ref;
  let history: HistoryRow | undefined;
  const notFound =
    result.Status.Code === 400 &&
    result.Status.Description?.trim().toLowerCase() ===
      'booking does not exist for the requested input';
  const inconclusive =
    result.Status.Code === 200 &&
    result.BookingDetail &&
    !result.BookingDetail.ClientReferenceId &&
    !result.BookingDetail.BookingReferenceId;
  if (!confirmation && verification && (notFound || inconclusive)) {
    history = await matchingHistory(config, ref.clientReference, verification);
    if (!history) return { status: 'pending' };
    if (
      result.BookingDetail?.ConfirmationNumber &&
      result.BookingDetail.ConfirmationNumber !== history.ConfirmationNo
    )
      throw invalidResponse();
    confirmation = history.ConfirmationNo;
    result = await lookup(config, ref.fundingMethod, { ConfirmationNumber: confirmation });
  }
  const detail = result.BookingDetail;
  if (result.Status.Code !== 200 || !detail) return { status: 'pending' };
  if (
    (detail.ClientReferenceId && detail.ClientReferenceId !== ref.clientReference) ||
    (detail.BookingReferenceId &&
      ref.bookingReference &&
      detail.BookingReferenceId !== ref.bookingReference) ||
    (confirmation && detail.ConfirmationNumber && detail.ConfirmationNumber !== confirmation)
  )
    throw invalidResponse();
  if (
    !confirmation &&
    detail.BookingReferenceId !== ref.bookingReference &&
    detail.ClientReferenceId !== ref.clientReference
  )
    return { status: 'pending' };
  if (confirmation && detail.ConfirmationNumber !== confirmation) return { status: 'pending' };
  if (['Cancelled', 'CancelledAndRefundAwaited'].includes(detail.BookingStatus)) {
    // Historical proof of a vouchered stay conflicts with a cancelled detail.
    // A reconciliation path must not turn contradictory evidence into a refund.
    if (history) return { status: 'pending' };
    return { status: 'cancelled', supplierBookingId: detail.ConfirmationNumber };
  }
  if (detail.BookingStatus !== 'Confirmed' || !detail.ConfirmationNumber)
    return {
      status: 'pending',
      ...(detail.ConfirmationNumber ? { supplierBookingId: detail.ConfirmationNumber } : {}),
    };
  const confirmed: SupplierBookingResult = {
    status: 'confirmed',
    supplierBookingId: detail.ConfirmationNumber,
    confirmationNumber: detail.ConfirmationNumber,
    ...(detail.HotelConfirmationNumber
      ? { hotelConfirmationNumber: detail.HotelConfirmationNumber }
      : {}),
  };
  if (!verification) return confirmed;
  const itinerary = tboConfirmedStaySchema.safeParse(detail);
  if (!itinerary.success) return { status: 'pending' };
  const stay = itinerary.data;
  const room = stay.Rooms[0]!;
  if (
    stay.HotelDetails.HotelCode !== verification.hotelId ||
    !matchesDay(stay.CheckIn, verification.checkIn) ||
    !matchesDay(stay.CheckOut, verification.checkOut) ||
    stay.NoOfRooms !== verification.roomNames.length ||
    !isDeepStrictEqual(room.Name.map(requiredText), verification.roomNames)
  )
    throw invalidResponse();
  const amount = money.toMinorUnits(room.TotalFare, room.Currency);
  if (
    history &&
    (history.Currency !== room.Currency ||
      money.toMinorUnits(history.BookingPrice, history.Currency) !== amount)
  )
    return { status: 'pending' };
  if (room.Currency !== verification.currency || amount !== verification.netAmount)
    return { ...confirmed, settlementReview: { currency: room.Currency, amount } };
  return confirmed;
}
