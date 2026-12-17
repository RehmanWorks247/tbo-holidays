import { z } from 'zod';

import { tboDecimalSchema, tboHotelCodeSchema } from './tbo.schemas';

const reference = z.string().trim().min(1).max(200);
export const tboBookResponseSchema = z.object({
  Status: z.object({ Code: z.number().int() }),
  ClientReferenceId: reference.optional(),
  ConfirmationNumber: reference.optional(),
});
export const tboBookingDetailSchema = z.object({
  Status: z.object({ Code: z.number().int(), Description: z.string().max(1000).optional() }),
  BookingDetail: z
    .object({
      BookingStatus: z.string().max(100),
      ConfirmationNumber: reference.optional(),
      HotelConfirmationNumber: z.string().max(200).nullish(),
      BookingReferenceId: reference.optional(),
      ClientReferenceId: reference.optional(),
      VoucherStatus: z.unknown().optional(),
      HotelDetails: z.unknown().optional(),
      CheckIn: z.unknown().optional(),
      CheckOut: z.unknown().optional(),
      NoOfRooms: z.unknown().optional(),
      Rooms: z.unknown().optional(),
    })
    .optional(),
});
export const tboConfirmedStaySchema = z.object({
  VoucherStatus: z.literal(true),
  HotelDetails: z.object({ HotelCode: tboHotelCodeSchema }),
  CheckIn: z.string(),
  CheckOut: z.string(),
  NoOfRooms: z.number().int().positive(),
  Rooms: z
    .array(
      z.object({
        // An omitted status is valid in older responses. Never voucher a cancelled or ambiguous unit.
        Status: z.enum(['Not Cancelled', 'Confirmed']).optional(),
        Name: z.array(z.string().trim().min(1)),
        TotalFare: tboDecimalSchema,
        Currency: z.string().regex(/^[A-Z]{3}$/),
      }),
    )
    .length(1),
});
// Other agency bookings may contain guest and financial details. Only the client
// reference is inspected before validating the one matching row.
export const tboHistoryResponseSchema = z.object({
  Status: z.object({ Code: z.number().int() }),
  BookingDetail: z
    .array(
      z.object({
        ClientReferenceNumber: z.unknown().optional(),
        ConfirmationNo: z.unknown().optional(),
        TBOHotelCode: z.unknown().optional(),
        CheckInDate: z.unknown().optional(),
        CheckOutDate: z.unknown().optional(),
        BookingDate: z.unknown().optional(),
        BookingStatus: z.unknown().optional(),
        Currency: z.unknown().optional(),
        BookingPrice: z.unknown().optional(),
      }),
    )
    .optional(),
});
export const tboHistoryMatchSchema = z.object({
  ConfirmationNo: reference,
  TBOHotelCode: tboHotelCodeSchema,
  CheckInDate: z.string(),
  CheckOutDate: z.string(),
  BookingDate: z.string(),
  BookingStatus: z.enum(['Vouchered', 'Confirmed']),
  Currency: z.string().regex(/^[A-Z]{3}$/),
  BookingPrice: tboDecimalSchema,
});
export const tboCancelResponseSchema = z.object({
  Status: z.object({ Code: z.number().int() }),
  ConfirmationNumber: reference.optional(),
});
