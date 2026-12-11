import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import type { SupplierBookingLookup } from '../hotels/hotel-supplier';
import { CurrencyService } from '../pricing/currency.service';
import { configuredBookingEndpoint } from './tbo-booking.transport';
import { getTboBooking } from './tbo-booking-lookup';

const base = 'https://agency.example.test/sandbox';
const reports = 'https://agency.example.test/reports';
const config = new ConfigService<Environment, true>({
  TBO_BASE_URL: base,
  TBO_BOOKING_LOOKUP_BASE_URL: reports,
  TBO_READS_ENABLED: true,
  TBO_BOOKINGS_ENABLED: true,
  TBO_USERNAME: 'fixture',
  TBO_PASSWORD: 'fixture',
  TBO_TIMEOUT_MS: 1000,
});
const ref: SupplierBookingLookup = {
  clientReference: 'client',
  bookingReference: 'lookup',
  verification: {
    bookedOn: '2030-01-15',
    hotelId: '100',
    checkIn: '2030-02-01',
    checkOut: '2030-02-03',
    roomNames: ['King'],
    currency: 'GBP',
    netAmount: 11000,
  },
};
const missing = {
  Status: { Code: 400, Description: 'Booking does not exist for the requested input' },
};
const row = {
  ConfirmationNo: 'TBO-1',
  ClientReferenceNumber: 'client',
  TBOHotelCode: '100',
  CheckInDate: '01-Feb-2030',
  CheckOutDate: '03-Feb-2030',
  BookingDate: '15-Jan-2030',
  BookingStatus: 'Vouchered',
  Currency: 'GBP',
  BookingPrice: 110,
};
const unit = { Name: ['King'], TotalFare: 110, Currency: 'GBP' };
const detail = {
  BookingStatus: 'Confirmed',
  ConfirmationNumber: 'TBO-1',
  VoucherStatus: true,
  HotelDetails: { HotelCode: 100 },
  CheckIn: '2030-02-01T00:00:00',
  CheckOut: '2030-02-03T00:00:00',
  NoOfRooms: 1,
  Rooms: [unit],
};
const detailResponse = (value: unknown) => ({ Status: { Code: 200 }, BookingDetail: value });
function mock(...responses: unknown[]) {
  const fetcher = vi.fn();
  for (const body of responses) fetcher.mockResolvedValueOnce(new Response(JSON.stringify(body)));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
const lookup = (current = ref) => getTboBooking(config, new CurrencyService(), current);
afterEach(() => vi.unstubAllGlobals());
describe('TBO booking detail and one-day original-reference correlation', () => {
  it('uses the read alias alone for reports and validates hotel, dates, ordered rooms and settlement', async () => {
    const fetcher = mock(
      missing,
      detailResponse([{ ...row, ClientReferenceNumber: 'someone else' }, row]),
      detailResponse(detail),
    );
    expect(await lookup()).toEqual({
      status: 'confirmed',
      supplierBookingId: 'TBO-1',
      confirmationNumber: 'TBO-1',
    });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      reports + '/BookingDetail',
      reports + '/BookingDetailsbasedondate',
      reports + '/BookingDetail',
    ]);
    expect(JSON.parse(fetcher.mock.calls[1]![1].body)).toEqual({
      FromDate: '2030-01-15',
      ToDate: '2030-01-15',
    });
    expect(JSON.parse(fetcher.mock.calls[2]![1].body)).toEqual({
      ConfirmationNumber: 'TBO-1',
      PaymentMode: 'Limit',
    });
    expect(configuredBookingEndpoint(config, 'Book').base).toBe(base);
  });
  it.each([
    { rows: [], cause: 'missing' },
    { rows: [row, row], cause: 'duplicate' },
    { rows: [{ ...row, TBOHotelCode: 101 }], cause: 'wrong hotel' },
    { rows: [{ ...row, BookingDate: '14-Jan-2030' }], cause: 'wrong booking date' },
    { rows: [{ ...row, CheckOutDate: '04-Feb-2030' }], cause: 'wrong stay' },
    { rows: [{ ...row, BookingStatus: 'Cancelled' }], cause: 'wrong status' },
  ])('withholds an incompatible history row ($cause)', async ({ rows }) => {
    const fetcher = mock(missing, detailResponse(rows));
    expect(await lookup()).toEqual({ status: 'pending' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('requires agreeing history and independent detail totals', async () => {
    mock(
      missing,
      detailResponse([row]),
      detailResponse({ ...detail, Rooms: [{ ...unit, TotalFare: 111 }] }),
    );
    expect(await lookup()).toEqual({ status: 'pending' });
  });
  it('preserves a positively identified reservation under settlement review on an actual currency or amount mismatch', async () => {
    for (const report of [
      { Currency: 'USD', TotalFare: 150 },
      { Currency: 'GBP', TotalFare: 111 },
    ]) {
      mock(
        missing,
        detailResponse([{ ...row, Currency: report.Currency, BookingPrice: report.TotalFare }]),
        detailResponse({ ...detail, Rooms: [{ ...unit, ...report }] }),
      );
      expect(await lookup()).toEqual({
        status: 'confirmed',
        supplierBookingId: 'TBO-1',
        confirmationNumber: 'TBO-1',
        settlementReview: { currency: report.Currency, amount: report.TotalFare * 100 },
      });
    }
  });
  it('checks the confirmed net on a direct receipt even when history is unnecessary', async () => {
    const fetcher = mock(detailResponse({ ...detail, Rooms: [{ ...unit, TotalFare: 1 }] }));
    expect(await lookup({ ...ref, supplierBookingId: 'TBO-1' })).toMatchObject({
      settlementReview: { currency: 'GBP', amount: 100 },
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    { ...detail, Rooms: [{ ...unit, Name: ['Queen'] }] },
    { ...detail, HotelDetails: { HotelCode: 101 } },
    { ...detail, CheckIn: '2030-03-01' },
    { ...detail, NoOfRooms: 2 },
  ])('rejects mismatching detail identity', async (other) => {
    mock(missing, detailResponse([row]), detailResponse(other));
    await expect(lookup()).rejects.toMatchObject({ code: 'INVALID_SUPPLIER_RESPONSE' });
  });
  it.each([
    { ...detail, VoucherStatus: false },
    { ...detail, Rooms: [unit, { ...unit, Currency: 'USD' }] },
    { ...detail, Rooms: undefined },
  ])('stays pending for incomplete evidence or ambiguous room totals', async (other) => {
    mock(detailResponse(other));
    expect(await lookup({ ...ref, supplierBookingId: 'TBO-1' })).toEqual({ status: 'pending' });
  });
});
