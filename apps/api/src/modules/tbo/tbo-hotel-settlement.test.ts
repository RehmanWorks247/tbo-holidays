import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import type { SupplierBookingRequest } from '../hotels/hotel-supplier';
import { CurrencyService } from '../pricing/currency.service';
import { TboClient } from './tbo.client';
import { TboService } from './tbo.service';
import type { TboCatalogService } from './tbo-catalog.service';

const rate = 'synthetic-rate';
const option = { Amount: '110.05', Currency: 'GBP', ConvenienceCharges: 0 };
const issuer = {
  id: 'ic_fixture',
  object: 'issuing.card',
  status: 'active',
  type: 'virtual',
  livemode: false,
  exp_year: 2099,
  exp_month: 7,
  currency: 'gbp',
  cardholder: {
    status: 'active',
    individual: { first_name: 'Example', last_name: 'Agency' },
    billing: {
      address: { line1: 'Test', line2: null, city: 'London', country: 'GB', postal_code: 'Demo' },
    },
  },
};
const input: SupplierBookingRequest = {
  clientReference: 'client',
  bookingReference: 'booking',
  hotelId: '100',
  supplierRateId: rate,
  checkIn: '2030-02-10',
  checkOut: '2030-02-11',
  nationality: 'GB',
  rooms: [{ adults: 1, childrenAges: [] }],
  contact: { email: 'fixture@example.test', phone: '+441234567890' },
  specialRequest: 'Quiet room',
  guests: [{ title: 'Ms', firstName: 'Fixture', lastName: 'Guest', roomIndex: 0, type: 'ADULT' }],
  expectedPrice: { currency: 'GBP', baseAmount: 10005, taxAmount: 1000, feeAmount: 0 },
};

function fixture(mode: Environment['TBO_HOTEL_PAYMENT_MODE'] = 'NewCard', id = 'ic_fixture') {
  const config = new ConfigService<Environment, true>({
    TBO_READS_ENABLED: true,
    TBO_BOOKINGS_ENABLED: true,
    TBO_SUPPLIER_ENVIRONMENT: 'staging',
    TBO_BASE_URL: 'https://supplier.example.test',
    TBO_USERNAME: 'synthetic',
    TBO_PASSWORD: 'synthetic',
    TBO_BOOK_TIMEOUT_MS: 1000,
    TBO_TIMEOUT_MS: 1000,
    TBO_MAX_RETRIES: 0,
    TBO_HOTEL_PAYMENT_MODE: mode,
    TBO_SAVED_CARD_VERIFIED: true,
    TBO_ISSUING_CARD_ID: id,
    TBO_ISSUING_SECRET_KEY: 'rk_test_fixture',
    STRIPE_API_TIMEOUT_MS: 1000,
  });
  const service = new TboService(
    new TboClient(config),
    new CurrencyService(),
    {} as TboCatalogService,
    config,
  );
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  return { request, service };
}

function preBook(options: unknown = [option], totalFare = '110.05') {
  return Response.json({
    Status: { Code: 200 },
    HotelResult: [
      {
        HotelCode: '100',
        Currency: 'GBP',
        CreditCardBillingOptions: options,
        Rooms: [
          {
            Name: ['Fixture'],
            BookingCode: rate,
            TotalFare: totalFare,
            TotalTax: 10,
            IsRefundable: false,
            CancelPolicies: [],
          },
        ],
      },
    ],
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('agency settlement for TBO hotels', () => {
  it.each(['Limit', 'SavedCard', 'NewCard'] as const)(
    'sends only the fields for %s, only on dispatch',
    async (mode) => {
      const { service, request } = fixture(mode);
      request.mockResolvedValueOnce(preBook(mode === 'Limit' ? [] : [option]));
      if (mode !== 'Limit') {
        request
          .mockResolvedValueOnce(Response.json(issuer))
          .mockResolvedValueOnce(
            Response.json({ ...issuer, cvc: '0'.repeat(3), number: '42'.repeat(8) }),
          );
      }
      request.mockResolvedValueOnce(
        Response.json({
          Status: { Code: 200 },
          ClientReferenceId: 'client',
          ConfirmationNumber: 'confirmation',
        }),
      );
      const { funding } = await service.recheckPrice(rate);
      expect(funding).toMatchObject({ amount: 11005, feeAmount: 0, currency: 'GBP' });
      expect(JSON.stringify(funding)).not.toMatch(/ic_fixture|rk_test|agency|cvc|number|address/i);
      expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
        BookingCode: rate,
        PaymentMode: mode,
      });
      expect(request).toHaveBeenCalledTimes(mode === 'Limit' ? 1 : 2);
      await expect(service.createBooking({ ...input, funding })).resolves.toMatchObject({
        status: 'confirmed',
        requiresVerification: true,
      });
      expect(request).toHaveBeenCalledTimes(mode === 'Limit' ? 2 : 4);
      const [endpoint, init] = request.mock.calls.at(-1)!;
      expect(endpoint).toBe('https://supplier.example.test/Book');
      const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(payload).toMatchObject({
        TotalFare: 110.05,
        PaymentMode: mode,
        SpecialRequest: 'Quiet room',
      });
      if (mode === 'Limit') {
        expect(payload).not.toHaveProperty('PaymentInfo');
        return;
      }
      const [preview, dispatch] = request.mock.calls.slice(1, 3);
      const path = 'https://api.stripe.com/v1/issuing/cards/ic_fixture';
      expect(String(preview![0])).toBe(path);
      expect(dispatch![1]).toMatchObject({
        redirect: 'error',
        cache: 'no-store',
        headers: { Authorization: 'Bearer rk_test_fixture' },
      });
      expect(new URL(String(dispatch![0])).searchParams.getAll('expand[]')).toEqual(
        mode === 'SavedCard' ? ['cvc'] : ['number', 'cvc'],
      );
      expect(payload.PaymentInfo).toEqual(
        mode === 'SavedCard'
          ? { CvvNumber: '0'.repeat(3) }
          : {
              CvvNumber: '0'.repeat(3),
              CardNumber: '42'.repeat(8),
              CardExpirationMonth: '07',
              CardExpirationYear: '2099',
              CardHolderFirstName: 'Example',
              CardHolderLastName: 'Agency',
              BillingAmount: 110.05,
              BillingCurrency: 'GBP',
              CardHolderAddress: {
                AddressLine1: 'Test',
                AddressLine2: '',
                City: 'London',
                CountryCode: 'GB',
                PostalCode: 'Demo',
              },
            },
      );
    },
  );

  it('rejects a fractional penny on the hotel fare even if the billing option rounds to the same total', async () => {
    const { service, request } = fixture();
    request.mockResolvedValueOnce(preBook([option], '110.0501'));
    await expect(service.recheckPrice(rate)).rejects.toMatchObject({
      code: 'SUPPLIER_FUNDING_UNAVAILABLE',
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    { options: [] },
    { options: [option, option] },
    { options: [{ ...option, Currency: 'USD' }] },
    { options: [{ ...option, Amount: '110.04' }] },
    { options: [{ ...option, Amount: '110.0501' }] },
    { options: [{ ...option, ConvenienceCharges: '0.001' }] },
  ])(
    'blocks ambiguous or mismatched billing before contacting the issuer ($options)',
    async ({ options }) => {
      const { service, request } = fixture();
      request.mockResolvedValueOnce(preBook(options));
      await expect(service.recheckPrice(rate)).rejects.toMatchObject({
        code: 'SUPPLIER_FUNDING_UNAVAILABLE',
      });
      expect(request).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { status: 'inactive' },
    { type: 'physical' },
    { livemode: true },
    { id: 'ic_different' },
    { currency: 'usd' },
    {
      cardholder: {
        ...issuer.cardholder,
        requirements: { disabled_reason: 'requirements.past_due' },
      },
    },
    { exp_year: 2020 },
    { latest_fraud_warning: { type: 'suspicious' } },
    { cardholder: { status: 'active', individual: null } },
  ])('rejects an unsuitable agency card before checkout (%#)', async (changes) => {
    const { service, request } = fixture();
    request
      .mockResolvedValueOnce(preBook())
      .mockResolvedValueOnce(Response.json({ ...issuer, ...changes }));
    await expect(service.recheckPrice(rate)).rejects.toMatchObject({
      code: 'SUPPLIER_FUNDING_UNAVAILABLE',
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('never uses a replacement card, unbound legacy quote, or changed amount', async () => {
    const { service, request } = fixture();
    request.mockResolvedValueOnce(preBook()).mockResolvedValueOnce(Response.json(issuer));
    const { funding } = await service.recheckPrice(rate);
    await expect(service.createBooking(input)).rejects.toMatchObject({
      code: 'SUPPLIER_FUNDING_UNAVAILABLE',
    });
    await expect(
      service.createBooking({ ...input, funding: { ...funding!, amount: 11006 } }),
    ).rejects.toMatchObject({ code: 'SUPPLIER_FUNDING_UNAVAILABLE' });
    expect(request).toHaveBeenCalledTimes(2);
    const replacement = fixture('NewCard', 'ic_second');
    await expect(replacement.service.createBooking({ ...input, funding })).rejects.toMatchObject({
      code: 'SUPPLIER_FUNDING_UNAVAILABLE',
    });
    expect(replacement.request).not.toHaveBeenCalled();
  });

  it.each(['SavedCard', 'NewCard'] as const)(
    'stops %s before Book if expanded data is unavailable',
    async (mode) => {
      const { service, request } = fixture(mode);
      request
        .mockResolvedValueOnce(preBook())
        .mockResolvedValueOnce(Response.json(issuer))
        .mockResolvedValueOnce(Response.json(issuer));
      const { funding } = await service.recheckPrice(rate);
      await expect(service.createBooking({ ...input, funding })).rejects.toMatchObject({
        code: 'SUPPLIER_FUNDING_UNAVAILABLE',
      });
      expect(request).toHaveBeenCalledTimes(3);
    },
  );

  it('sanitizes issuer failures and never switches to credit', async () => {
    const { service, request } = fixture();
    request
      .mockResolvedValueOnce(preBook())
      .mockRejectedValueOnce(new Error('private issuer response'));
    await expect(service.recheckPrice(rate)).rejects.toMatchObject({
      code: 'SUPPLIER_FUNDING_UNAVAILABLE',
      message: 'The hotel supplier payment method is unavailable.',
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('treats a lost Book response as unknown after a single dispatch', async () => {
    const { service, request } = fixture('SavedCard');
    request
      .mockResolvedValueOnce(preBook())
      .mockResolvedValueOnce(Response.json(issuer))
      .mockResolvedValueOnce(Response.json({ ...issuer, cvc: '0'.repeat(3) }))
      .mockRejectedValueOnce(new Error('lost connection'));
    const { funding } = await service.recheckPrice(rate);
    await expect(service.createBooking({ ...input, funding })).rejects.toMatchObject({
      code: 'SUPPLIER_OUTCOME_UNKNOWN',
    });
    expect(request).toHaveBeenCalledTimes(4);
  });
});
