import { randomUUID } from 'node:crypto';

import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import type { SupplierBookingRequest } from '../hotels/hotel-supplier';
import { CurrencyService } from '../pricing/currency.service';
import { tboCatalogResponseSchema, tboDetailsResponseSchema } from './dto/tbo.schemas';
import { tboCitiesResponseSchema, tboCountriesResponseSchema } from './dto/tbo-catalog.schemas';
import { TboClient } from './tbo.client';
import { TboService } from './tbo.service';
import { bookingRequest } from './tbo-booking.transport';
import type { TboCatalogService } from './tbo-catalog.service';
const config = (
  base = 'https://supplier.example.test',
  enabled = true,
  mode: Environment['TBO_HOTEL_PAYMENT_MODE'] = 'Limit',
) =>
  new ConfigService<Environment, true>({
    TBO_READS_ENABLED: true,
    TBO_HOTEL_PAYMENT_MODE: mode,
    TBO_BOOKINGS_ENABLED: enabled,
    TBO_CANCELLATIONS_ENABLED: enabled,
    TBO_BASE_URL: base,
    TBO_USERNAME: 'synthetic',
    TBO_PASSWORD: 'synthetic',
    TBO_TIMEOUT_MS: 1000,
    TBO_BOOK_TIMEOUT_MS: 2000,
    TBO_SEARCH_TIMEOUT_MS: 10000,
    TBO_MAX_RETRIES: 0,
  });
const service = (base?: string) =>
  new TboService(
    new TboClient(config(base)),
    new CurrencyService(),
    {} as TboCatalogService,
    config(base),
  );
function input(): SupplierBookingRequest {
  return {
    clientReference: randomUUID(),
    bookingReference: randomUUID(),
    supplierRateId: 'synthetic-rate',
    hotelId: '100',
    checkIn: '2030-01-01',
    checkOut: '2030-01-03',
    nationality: 'GB',
    rooms: [{ adults: 1, childrenAges: [] }],
    guests: [
      { title: 'Ms', firstName: 'Test', lastName: 'Traveller', type: 'ADULT', roomIndex: 0 },
    ],
    contact: { email: 'guest@example.test', phone: '+441234567890' },
    expectedPrice: { currency: 'GBP', baseAmount: 10000, taxAmount: 1000, feeAmount: 0 },
  };
}
afterEach(() => vi.unstubAllGlobals());
describe('TBO mutation boundary', () => {
  it('keeps lookup available when new booking dispatch is disabled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ Status: { Code: 200 } }))),
    );
    await expect(
      bookingRequest(config(undefined, false), 'BookingDetail', { BookingReferenceId: 'original' }),
    ).resolves.toEqual({ Status: { Code: 200 } });
  });
  it('refuses to confirm a response missing the original booking identity', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ Status: { Code: 200 }, ConfirmationNumber: 'TBO-1' })),
        ),
    );
    expect(await service().createBooking(input())).toEqual({ status: 'pending' });
  });
  it('bounds supplier response bytes and does not retry an oversized response', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('x'.repeat(2_000_001)));
    vi.stubGlobal('fetch', fetcher);
    await expect(bookingRequest(config(), 'Book', {})).rejects.toMatchObject({
      code: 'SUPPLIER_OUTCOME_UNKNOWN',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('keeps disabled operations off the network', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(bookingRequest(config(undefined, false), 'Book', {})).rejects.toMatchObject({
      code: 'SUPPLIER_INTEGRATION_REQUIRED',
    });
    const disabled = config(undefined, false);
    const adapter = new TboService(
      new TboClient(disabled),
      new CurrencyService(),
      {} as TboCatalogService,
      disabled,
    );
    expect(() => adapter.assertCancellationAvailable()).toThrow('verified account configuration');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('never retries a lost booking response and normalizes the unknown outcome', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('secret supplier detail'));
    vi.stubGlobal('fetch', fetcher);
    await expect(service().createBooking(input())).rejects.toMatchObject({
      code: 'SUPPLIER_OUTCOME_UNKNOWN',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('sends the persisted lookup reference and exact supplier fare without markup', async () => {
    const request = input();
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          Status: { Code: 200 },
          ClientReferenceId: request.clientReference,
          ConfirmationNumber: 'TBO-1',
        }),
      ),
    );
    vi.stubGlobal('fetch', fetcher);
    expect(await service().createBooking(request)).toMatchObject({
      status: 'confirmed',
      supplierBookingId: 'TBO-1',
      requiresVerification: true,
    });
    const call = fetcher.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(call.body))).not.toHaveProperty('PaymentInfo');
    expect(JSON.parse(String(call.body))).toMatchObject({
      BookingReferenceId: request.bookingReference,
      ClientReferenceId: request.clientReference,
      TotalFare: 110,
      PaymentMode: 'Limit',
      CustomerDetails: [{ CustomerNames: [{ Title: 'Ms', Type: 'Adult' }] }],
    });
    expect(call.redirect).toBe('error');
  });
  it('treats absent lookups as pending and rejects mismatched confirmation identity', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ Status: { Code: 201 } })))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              Status: { Code: 200 },
              BookingDetail: { BookingStatus: 'Confirmed', ConfirmationNumber: 'WRONG' },
            }),
          ),
        ),
    );
    expect(
      await service().getBooking({ clientReference: 'client', bookingReference: 'lookup' }),
    ).toEqual({ status: 'pending' });
    await expect(
      service().getBooking({ clientReference: 'client', supplierBookingId: 'EXPECTED' }),
    ).rejects.toMatchObject({ code: 'INVALID_SUPPLIER_RESPONSE' });
  });
  describe('reservation verification', () => {
    const verification = {
      bookedOn: '2030-01-01',
      checkIn: '2030-02-01',
      checkOut: '2030-02-03',
      roomNames: ['Courtyard double'],
      hotelId: '100',
      netAmount: 11000,
      currency: 'GBP',
    };
    const detail = (roomStatus: string) =>
      Response.json({
        Status: { Code: 200 },
        BookingDetail: {
          ConfirmationNumber: 'TBO-1',
          BookingStatus: 'Confirmed',
          VoucherStatus: true,
          HotelDetails: { HotelCode: verification.hotelId },
          CheckIn: verification.checkIn,
          CheckOut: verification.checkOut,
          NoOfRooms: 1,
          Rooms: [
            { Status: roomStatus, Name: verification.roomNames, TotalFare: 110, Currency: 'GBP' },
          ],
        },
      });
    it.each([
      ['virtual-card', 'NewCard', 'Limit'],
      ['stored-card', 'SavedCard', 'NewCard'],
      ['credit', 'Limit', 'SavedCard'],
      [undefined, 'Limit', 'NewCard'],
    ] as const)(
      'preserves the original funding method %s across both detail requests after a settings change',
      async (fundingMethod, expectedMode, currentMode) => {
        const settings = config(undefined, false, currentMode);
        const adapter = new TboService(
          new TboClient(settings),
          new CurrencyService(),
          {} as TboCatalogService,
          settings,
        );
        const fetcher = vi
          .fn<typeof fetch>()
          .mockResolvedValueOnce(
            Response.json({
              Status: { Code: 400, Description: 'Booking does not exist for the requested input' },
            }),
          )
          .mockResolvedValueOnce(
            Response.json({
              Status: { Code: 200 },
              BookingDetail: [
                {
                  ConfirmationNo: 'TBO-1',
                  ClientReferenceNumber: 'original',
                  BookingStatus: 'Vouchered',
                  BookingDate: '01-Jan-2030',
                  CheckInDate: '01-Feb-2030',
                  CheckOutDate: '03-Feb-2030',
                  TBOHotelCode: '100',
                  Currency: 'GBP',
                  BookingPrice: '110.00',
                },
              ],
            }),
          )
          .mockResolvedValueOnce(detail('Not Cancelled'));
        vi.stubGlobal('fetch', fetcher);
        await expect(
          adapter.getBooking({
            clientReference: 'original',
            bookingReference: 'lookup',
            fundingMethod,
            verification,
          }),
        ).resolves.toMatchObject({ status: 'confirmed', supplierBookingId: 'TBO-1' });
        expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
          { BookingReferenceId: 'lookup', PaymentMode: expectedMode },
          { FromDate: verification.bookedOn, ToDate: verification.bookedOn },
          { ConfirmationNumber: 'TBO-1', PaymentMode: expectedMode },
        ]);
      },
    );
    it.each(['Cancelled', 'CancelPending', 'Unknown'])(
      'withholds a confirmed stay when the room reports %s',
      async (status) => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(detail(status)));
        await expect(
          service().getBooking({
            clientReference: 'original',
            supplierBookingId: 'TBO-1',
            verification,
          }),
        ).resolves.toEqual({ status: 'pending' });
      },
    );
  });
  describe.skipIf(!process.env.TBO_SIMULATION_URL)('TBO HTTP simulation', () => {
    function simulation() {
      const url = new URL(process.env.TBO_SIMULATION_URL!);
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
        throw new Error('Use a loopback TBO simulation.');
      return { client: new TboClient(config(url.href)), adapter: service(url.href) };
    }
    const criteria = {
      destination: '101',
      checkIn: '2100-01-01',
      checkOut: '2100-01-03',
      nationality: 'GB',
      currency: 'GBP' as const,
      rooms: [
        { adults: 1, childrenAges: [] },
        { adults: 1, childrenAges: [7] },
      ],
    };
    const guests = [
      ...input().guests,
      {
        title: 'Mr',
        firstName: 'Second',
        lastName: 'Traveller',
        type: 'ADULT' as const,
        roomIndex: 1,
      },
      {
        title: 'Master',
        firstName: 'Child',
        lastName: 'Traveller',
        type: 'CHILD' as const,
        roomIndex: 1,
        age: 7,
      },
    ];

    it('returns the numeric hotel catalogue without a status envelope', async () => {
      const { client } = simulation();
      await expect(client.read('hotelcodelist', {})).resolves.toEqual({ HotelCodes: [100, 102] });
    });

    it('reads the directory, searches, rechecks, books, looks up and cancels one two-room unit', async () => {
      const { client, adapter } = simulation();
      const countries = tboCountriesResponseSchema.parse(await client.read('CountryList', {}));
      const [country] = countries.CountryList;
      const cities = tboCitiesResponseSchema.parse(
        await client.read('CityList', { CountryCode: country!.Code }),
      );
      const catalog = tboCatalogResponseSchema.parse(
        await client.read('TBOHotelCodeList', {
          CityCode: cities.CityList[0]!.Code,
          IsDetailedResponse: 'true',
        }),
      );
      const hotelId = catalog.Hotels[0]!.HotelCode;
      const details = tboDetailsResponseSchema.parse(
        await client.read('HotelDetails', { Hotelcodes: hotelId, Language: 'EN' }),
      );
      expect(details.HotelDetails[0]?.HotelCode).toBe(hotelId);
      const [selected] = await adapter.getAvailability(hotelId, criteria);
      expect(selected?.terms?.roomNames).toEqual(['Courtyard double', 'Family suite']);
      const checked = await adapter.recheckPrice(selected!.supplierRateId);
      expect(checked.price).toEqual({
        currency: 'GBP',
        baseAmount: 20000,
        taxAmount: 2000,
        feeAmount: 0,
      });
      expect(checked.terms?.supplements[0]).toMatchObject({
        roomIndex: 0,
        amount: 400,
        currency: 'AED',
        payment: 'at-property',
      });
      const request = {
        ...input(),
        ...criteria,
        hotelId,
        guests,
        supplierRateId: checked.supplierRateId,
        expectedPrice: checked.price,
      };
      const booked = await adapter.createBooking(request);
      expect(booked.status).toBe('confirmed');
      const original = {
        clientReference: request.clientReference,
        bookingReference: request.bookingReference,
      };
      await expect(adapter.getBooking(original)).resolves.toMatchObject({
        status: 'confirmed',
        hotelConfirmationNumber: 'HCN-SYNTHETIC',
      });
      await expect(
        adapter.cancelBooking({ ...original, supplierBookingId: booked.supplierBookingId! }),
      ).resolves.toEqual({ status: 'cancelled' });
      await expect(adapter.getBooking(original)).resolves.toMatchObject({
        status: 'cancelled',
        supplierBookingId: booked.supplierBookingId,
      });
    });

    it('handles sold-out inventory, an expired selection and a lost Book response with original-reference lookup', async () => {
      const { adapter } = simulation();
      await expect(adapter.getAvailability('999', criteria)).resolves.toEqual([]);
      await expect(adapter.recheckPrice('expired-synthetic')).rejects.toMatchObject({
        code: 'RATE_EXPIRED',
      });
      const [selected] = await adapter.getAvailability('102', criteria);
      const checked = await adapter.recheckPrice(selected!.supplierRateId);
      const request = {
        ...input(),
        ...criteria,
        hotelId: '102',
        guests,
        supplierRateId: checked.supplierRateId,
        expectedPrice: checked.price,
      };
      await expect(adapter.createBooking(request)).rejects.toMatchObject({
        code: 'SUPPLIER_OUTCOME_UNKNOWN',
      });
      await expect(
        adapter.getBooking({
          clientReference: request.clientReference,
          bookingReference: request.bookingReference,
        }),
      ).resolves.toMatchObject({ status: 'confirmed', hotelConfirmationNumber: 'HCN-SYNTHETIC' });
    });

    it('recovers a timed-out Book via agency history and independent confirmation lookup without replay', async () => {
      const { adapter } = simulation();
      const [selected] = await adapter.getAvailability('102', criteria);
      const checked = await adapter.recheckPrice(selected!.supplierRateId);
      const request = {
        ...input(),
        ...criteria,
        hotelId: '102',
        bookingReference: 'history-' + randomUUID(),
        guests,
        supplierRateId: checked.supplierRateId,
        expectedPrice: checked.price,
      };
      const calls: string[] = [];
      const loopback = globalThis.fetch;
      vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
        const response = await loopback(...args);
        calls.push(`${new URL(response.url).pathname.split('/').at(-1)} ${response.status}`);
        return response;
      });
      const bookedOn = new Date().toISOString().slice(0, 10);
      await expect(adapter.createBooking(request)).rejects.toMatchObject({
        code: 'SUPPLIER_OUTCOME_UNKNOWN',
      });
      const result = await adapter.getBooking({
        clientReference: request.clientReference,
        bookingReference: request.bookingReference,
        verification: {
          bookedOn,
          hotelId: request.hotelId,
          checkIn: request.checkIn,
          checkOut: request.checkOut,
          roomNames: ['Courtyard double', 'Family suite'],
          currency: 'GBP',
          netAmount: 22000,
        },
      });
      expect(calls).toEqual([
        'Book 504',
        'BookingDetail 200',
        'BookingDetailsbasedondate 200',
        'BookingDetail 200',
      ]);
      expect(result).toEqual({
        status: 'confirmed',
        supplierBookingId: expect.stringMatching(/^TBO-/),
        confirmationNumber: result.supplierBookingId,
        hotelConfirmationNumber: 'HCN-SYNTHETIC',
      });
    });
  });
});
