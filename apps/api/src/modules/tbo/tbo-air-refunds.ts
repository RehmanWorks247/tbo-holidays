import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { FlightLookupInput, SupplierFlightRefundQuote } from '../flights/flight-supplier';
import type { CurrencyService } from '../pricing/currency.service';
import { tboDecimalSchema } from './dto/tbo.schemas';
import { airFingerprint } from './tbo-air.client';

const id = z
  .union([z.string().regex(/^[1-9]\d{0,15}$/), z.number().int().positive().safe()])
  .transform(String);
const sector = z.object({ SegmentId: id });
const refundDetails = z.object({
  Itinerary: z.object({
    Passenger: z.array(z.object({ PaxId: id })).min(1),
    Segments: z.array(sector).nullish(),
    Segments_BE: z.array(sector).nullish(),
  }),
});
export const refundUnavailable = () =>
  new DomainError(
    'FLIGHT_REFUND_REVIEW_REQUIRED',
    'The supplier refund requires operator review.',
    409,
  );
const credit = z.object({
  IsSuccess: z.literal(true),
  Errors: z.array(z.unknown()).max(0),
  PNR: z.string(),
  RefundApplicable: z.boolean(),
  RefundAmout: tboDecimalSchema,
  Currency: z.string().regex(/^[A-Z]{3}$/),
  CreditNote: z.string().max(100).nullish(),
});

export type TicketRefundInput = FlightLookupInput & { pnr: string; bookingId: string };
export function refundRequest(detail: unknown, input: TicketRefundInput, endUserIp: string) {
  const parsed = refundDetails.safeParse(
    Array.isArray(detail) && detail.length === 1 ? detail[0] : detail,
  );
  if (!parsed.success) throw refundUnavailable();
  const it = parsed.data.Itinerary;
  const pax = it.Passenger.map((p) => p.PaxId);
  // Booking detail must supply persistent sector IDs. Search's directional SegmentIndicator is not an ID.
  const sectors = (it.Segments_BE?.length ? it.Segments_BE : (it.Segments ?? [])).map(
    (s) => s.SegmentId,
  );
  if (
    pax.length !== input.travellerCount ||
    sectors.length !== input.segments.flat().length ||
    new Set(pax).size !== pax.length ||
    new Set(sectors).size !== sectors.length
  )
    throw refundUnavailable();
  return {
    PNR: input.pnr,
    BookingId: input.bookingId,
    SelectedPax: pax.sort().join(','),
    SelectedSector: sectors.sort().join(','),
    BookingMode: 'API',
    ProcessType: 2,
    IPAddress: endUserIp,
    Remarks: 'Full booking cancellation requested',
  };
}

function readCredit(wire: unknown, input: TicketRefundInput, money: CurrencyService) {
  const parsed = credit.safeParse(wire);
  if (!parsed.success || parsed.data.PNR !== input.pnr) throw refundUnavailable();
  const creditAmount = money.toMinorUnits(parsed.data.RefundAmout, parsed.data.Currency);
  const number = parsed.data.CreditNote;
  const creditNote = number && /^[A-Z0-9][A-Z0-9-]{0,59}$/i.test(number) ? number : undefined;
  return {
    creditAmount,
    currency: parsed.data.Currency,
    creditNote,
    applicable: parsed.data.RefundApplicable,
  };
}

export function creditQuote(
  input: TicketRefundInput,
  request: ReturnType<typeof refundRequest>,
  wire: unknown,
  money: CurrencyService,
  scope: string,
): SupplierFlightRefundQuote {
  const { creditAmount, currency, creditNote, applicable } = readCredit(wire, input, money);
  // Task 1 must never produce a credit-note acknowledgement.
  const maximum =
    input.expectedPrice.baseAmount + input.expectedPrice.taxAmount + input.expectedPrice.feeAmount;
  if (
    creditNote ||
    !applicable ||
    currency !== input.expectedPrice.currency ||
    creditAmount > maximum
  )
    throw refundUnavailable();
  return {
    creditAmount,
    currency,
    reference: airFingerprint(
      JSON.stringify([
        scope,
        input.clientReference,
        request.PNR,
        request.BookingId,
        request.SelectedPax,
        request.SelectedSector,
        currency,
        creditAmount,
      ]),
    ),
  };
}

export function refundReceipt(
  wire: unknown,
  input: TicketRefundInput,
  terms: SupplierFlightRefundQuote,
  money: CurrencyService,
) {
  const observed = credit
    .partial({ RefundApplicable: true, RefundAmout: true, Currency: true })
    .safeParse(wire);
  if (!observed.success || observed.data.PNR !== input.pnr) return { status: 'pending' as const };
  const { CreditNote, Currency: currency, RefundAmout, RefundApplicable } = observed.data;
  const creditNote =
    CreditNote && /^[A-Z0-9][A-Z0-9-]{0,59}$/i.test(CreditNote) ? CreditNote : undefined;
  let creditAmount: number | undefined;
  if (currency && RefundAmout !== undefined) {
    try {
      creditAmount = money.toMinorUnits(RefundAmout, currency);
    } catch {
      return { status: 'mismatch' as const, currency, ...(creditNote ? { creditNote } : {}) };
    }
  }
  const evidence = {
    ...(currency ? { currency } : {}),
    ...(creditAmount === undefined ? {} : { creditAmount }),
    ...(creditNote ? { creditNote } : {}),
  };
  if (
    (currency && currency !== terms.currency) ||
    (creditAmount !== undefined && creditAmount !== terms.creditAmount)
  )
    return { status: 'mismatch' as const, ...evidence };
  const credited =
    creditNote &&
    RefundApplicable === true &&
    currency === terms.currency &&
    creditAmount === terms.creditAmount;
  return { status: credited ? ('credited' as const) : ('pending' as const), ...evidence };
}
