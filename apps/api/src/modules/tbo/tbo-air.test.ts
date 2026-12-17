import type { FlightSearchRequest } from '@hotel/contracts';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import type { RedisService } from '../../infrastructure/redis/redis.service';
import type { FlightDispatchInput, FlightLookupInput } from '../flights/flight-supplier';
import { CurrencyService } from '../pricing/currency.service';
import { privateReference } from './dto/tbo-air.schemas';
import { type TboAirAuditEvent, TboAirClient } from './tbo-air.client';
import { TboAirService } from './tbo-air.service';
import { refundReceipt } from './tbo-air-refunds';

const trace = '73cbd7e1-7076-4407-b288-3f3229f3ed0b';
const criteria: FlightSearchRequest = {
  origin: 'LHR',
  destination: 'DXB',
  departureDate: '2030-02-15',
  adults: 1,
  children: 0,
  infants: 0,
  cabinClass: 'business',
  currency: 'GBP',
};
const segment = {
  CabinClass: 4,
  Baggage: '20 KG',
  CabinBaggage: 'Included',
  Origin: { Airport: { AirportCode: 'LHR', CountryCode: 'GB' }, DepTime: '2030-02-15T12:00:00' },
  Destination: {
    Airport: { AirportCode: 'DXB', CountryCode: 'AE' },
    ArrTime: '2030-02-15T22:30:00',
  },
  Airline: { AirlineCode: 'XX', FlightNumber: '271', FareClass: 'J' },
};
const base = {
  Source: 10,
  ResultFareType: 'RegularFare',
  ValidatingAirline: 'XX',
  ResultIndex: 'private-supplier-selection',
  IsLCC: false,
  IsRefundable: false,
  Fare: { Currency: 'GBP', BaseFare: 100.22, Tax: 22.08, PublishedFare: 136.3 },
  Segments: [[segment]],
  IsPanRequiredAtBook: false,
  IsPanRequiredAtTicket: false,
  IsGSTMandatory: false,
  IsPassportFullDetailRequiredAtBook: false,
  IsPassportRequiredAtBook: false,
  IsPassportRequiredAtTicket: true,
};
const rule = {
  Origin: 'LHR',
  Destination: 'DXB',
  Airline: 'XX',
  FareRuleDetail: '<b>Changes cost GBP 40</b>.',
};
const session = 'private-agency-session';
const defaultBaggage = {
  Code: 'BAG5',
  WayType: 2,
  Description: 2,
  AirlineCode: 'XX',
  FlightNumber: '271',
  Origin: 'LHR',
  Destination: 'DXB',
  Weight: 5,
  Currency: 'GBP',
  Price: 7.45,
};
const traveller: FlightDispatchInput['travellers'][number] = {
  type: 'adult',
  title: 'Ms',
  firstName: 'Test',
  lastName: 'Example',
  gender: 'female',
  dateOfBirth: '1994-01-01',
  nationality: 'GB',
  passportNumber: 'TEST12345',
  passportExpiry: '2035-01-02',
};
const contact: FlightDispatchInput['contact'] = {
  email: 'test@example.invalid',
  dialCode: '+44',
  phone: '7700900000',
  city: 'London',
  countryName: 'United Kingdom',
  countryCode: 'GB',
  address: 'Test address',
};
const envelope = (payload: Record<string, unknown>) => ({
  Response: { TraceId: trace, ResponseStatus: 1, Error: { ErrorCode: 0 }, ...payload },
});

function setup(
  overrides: Record<string, unknown> = {},
  configOverrides: Record<string, unknown> = {},
) {
  const store = new Map<string, string>();
  const expiry = new Map<string, number>();
  function get(key: string) {
    if ((expiry.get(key) ?? Infinity) <= Date.now()) store.delete(key);
    return store.get(key) ?? null;
  }
  const redis = {
    client: {
      get: async (key: string) => get(key),
      set: async (key: string, value: string, unit: 'PX' | 'EX', ttl: number, condition?: 'NX') => {
        if (condition === 'NX' && get(key) !== null) return null;
        store.set(key, value);
        expiry.set(key, Date.now() + ttl * (unit === 'EX' ? 1000 : 1));
        return 'OK';
      },
      eval: async (
        _: string,
        __: number,
        key: string,
        expected: string,
        value?: string,
        ttl?: number,
      ) => {
        if (get(key) !== expected) return 0;
        if (value === undefined || ttl === undefined) return store.delete(key);
        store.set(key, value);
        expiry.set(key, Date.now() + ttl);
        return 'OK';
      },
    },
  } as unknown as RedisService;
  const config = new ConfigService({
    TBO_AIR_READS_ENABLED: true,
    TBO_AIR_BOOKINGS_ENABLED: true,
    TBO_AIR_RELEASES_ENABLED: true,
    TBO_AIR_REFUNDS_ENABLED: true,
    TBO_AIR_SERVER_IP: '192.0.2.1',
    TBO_AIR_USERNAME: 'fixture-user',
    TBO_AIR_PASSWORD: 'fixture-password',
    TBO_AIR_TIMEOUT_MS: 5000,
    ...configOverrides,
  }) as ConfigService<Environment, true>;
  const log: {
    operation: string;
    body: Record<string, unknown>;
    redirect: RequestInit['redirect'];
  }[] = [];
  const replies: Record<string, unknown> = {
    ValidateAgency: { IsSuccess: true, TokenId: session },
    Search: envelope({ Origin: 'LHR', Destination: 'DXB', Results: [[base]] }),
    FareRule: envelope({ FareRules: [rule] }),
    FareQuote: envelope({ Results: base, IsPriceChanged: false, FlightDetailChangeInfo: null }),
    SSR: envelope({}),
    ...overrides,
  };
  const audit: TboAirAuditEvent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const operation = new URL(url).pathname.split('/').filter(Boolean).at(-1)!;
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      log.push({ operation, body, redirect: init.redirect });
      if (!(operation in replies)) throw new Error('Unexpected request');
      const reply = replies[operation];
      return reply instanceof Response ? reply : Response.json(reply);
    }),
  );
  const client = new TboAirClient(config, redis, (e) => audit.push(e));
  return {
    service: new TboAirService(client, redis, new CurrencyService()),
    client,
    log,
    replies,
    audit,
    store,
  };
}
afterEach(() => vi.unstubAllGlobals());

describe('TBO Air staging adapter', () => {
  it('routes the production profile to assigned endpoints and isolates its session and quote scope', async () => {
    const staging = setup();
    const { client, store, service } = setup(
      {},
      {
        TBO_AIR_ENVIRONMENT: 'production',
        TBO_AIR_AUTH_URL: 'https://auth.air.example/ValidateAgency',
        TBO_AIR_INVENTORY_BASE_URL: 'https://inventory.air.example/service/',
        TBO_AIR_BOOKING_BASE_URL: 'https://orders.air.example/v1/',
        TBO_AIR_REFUND_URL: 'https://credit.air.example/refunds/RefundApi',
      },
    );
    expect(client.cacheScope).not.toBe(staging.client.cacheScope);
    await service.search(criteria, '192.0.2.10');
    // The stub has no Book or RefundApi reply. Inspect the attempted destination even when delivery fails.
    await expect(client.mutate('Book', {})).rejects.toThrow();
    await expect(client.refundQuote({})).rejects.toThrow();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      'https://auth.air.example/ValidateAgency',
      'https://inventory.air.example/service/Search/',
      'https://orders.air.example/v1/Book',
      'https://credit.air.example/refunds/RefundApi',
    ]);
    expect([...store.keys()].some((key) => key.startsWith('tbo-air:production:session:'))).toBe(
      true,
    );
  });
  it('reuses agency auth, sends cabin and route, maps published total and rotating quotes, and redacts audit traces', async () => {
    const { service, log, replies, audit } = setup();
    const [offer] = await service.search(criteria, '192.0.2.10');
    expect(offer?.price).toEqual({
      currency: 'GBP',
      baseAmount: 10022,
      taxAmount: 2208,
      feeAmount: 1400,
    });
    expect(log[1]?.body).toMatchObject({
      BookingMode: 5,
      JourneyType: 1,
      Segments: [{ FlightCabinClass: 4, Origin: 'LHR', Destination: 'DXB' }],
    });
    replies.FareQuote = envelope({
      Results: { ...base, ResultIndex: 'rotated-result' },
      IsPriceChanged: false,
      FlightDetailChangeInfo: null,
    });
    const review = await service.review(offer!.reference, criteria);
    expect(review.rules).toEqual(['XX LHR–DXB Changes cost GBP 40 .']);
    expect(review.bookingSupported).toBe(true);
    expect(review.passportRequired).toBe(true);
    expect(review.reconciliationReference).toBe(offer?.reconciliationReference);
    expect(log.map((c) => c.operation)).toEqual([
      'ValidateAgency',
      'Search',
      'FareRule',
      'FareQuote',
      'FareRule',
      'SSR',
    ]);
    expect(log[5]?.body).toMatchObject({
      ResultIndex: 'rotated-result',
      TokenId: session,
      TraceId: trace,
    });
    expect(log.every((c) => c.redirect === 'error')).toBe(true);
    const held = await service.reviewHeld(review.reference, criteria);
    expect(held).toEqual(review);
    expect(log).toHaveLength(6);
    for (const secret of [
      'fixture-password',
      'fixture-user',
      session,
      trace,
      base.ResultIndex,
      'rotated-result',
    ])
      expect(JSON.stringify(audit)).not.toContain(secret);
  });

  it('keeps balanced fares when a different offer falls one penny short', async () => {
    const { service, replies } = setup();
    const short = {
      ...base,
      ResultIndex: 'short',
      Fare: { ...base.Fare, PublishedFare: 122.29 },
    };
    replies.Search = envelope({ Origin: 'LHR', Destination: 'DXB', Results: [[short, base]] });
    const offers = await service.search(criteria, '192.0.2.10');
    expect(offers).toHaveLength(1);
    expect(offers[0]?.price).toMatchObject({ baseAmount: 10022, taxAmount: 2208, feeAmount: 1400 });
    replies.FareQuote = envelope({
      Results: { ...base, Fare: short.Fare },
      IsPriceChanged: false,
      FlightDetailChangeInfo: null,
    });
    await expect(service.review(offers[0]!.reference, criteria)).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
    replies.Search = envelope({ Origin: 'LHR', Destination: 'DXB', Results: [[short]] });
    await expect(service.search(criteria, '192.0.2.10')).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
  });

  it('uses the original trace for rules, excludes another city airport and rejects split returns', async () => {
    const { service, replies } = setup();
    replies.Search = envelope({
      Origin: 'LON',
      Destination: 'DXB',
      Results: [
        [
          base,
          {
            ...base,
            ResultIndex: 'second',
            Segments: [
              [
                {
                  ...segment,
                  Origin: { ...segment.Origin, Airport: { AirportCode: 'LGW', CountryCode: 'GB' } },
                },
              ],
            ],
          },
        ],
      ],
    });
    const offers = await service.search(criteria, '::1');
    expect(offers).toHaveLength(1);
    replies.FareRule = {
      Response: {
        TraceId: '056ecd1e-4322-49da-8696-cd4396bb97fd',
        ResponseStatus: 1,
        Error: { ErrorCode: 0 },
        FareRules: [rule],
      },
    };
    await expect(service.review(offers[0]!.reference, criteria)).rejects.toMatchObject({
      code: 'INVALID_SUPPLIER_RESPONSE',
    });
    replies.Search = envelope({
      Origin: 'LHR',
      Destination: 'DXB',
      Results: [[base], [{ ...base, ResultIndex: 'inbound' }]],
    });
    await expect(
      service.search({ ...criteria, returnDate: '2030-02-18' }, '::1'),
    ).rejects.toMatchObject({ code: 'FLIGHT_SPLIT_FARE' });
  });

  it('filters downgraded cabins, withholds undocumented cabins and preserves baggage and booking class through recheck', async () => {
    const { service, replies } = setup();
    const downgraded = {
      ...base,
      ResultIndex: 'downgraded',
      Segments: [[{ ...segment, CabinClass: 2 }]],
    };
    replies.Search = envelope({ Origin: 'LHR', Destination: 'DXB', Results: [[base, downgraded]] });
    const offers = await service.search(criteria, '::1');
    expect(offers).toHaveLength(1);
    expect(offers[0]?.segments[0]?.[0]).toMatchObject({
      cabinClass: 'business',
      fareClass: 'J',
      checkedBaggage: '20 KG',
      cabinBaggage: 'Included',
    });
    const offer = offers[0]!;
    replies.FareQuote = envelope({
      Results: downgraded,
      IsPriceChanged: false,
      FlightDetailChangeInfo: 'Cabin',
    });
    await expect(service.review(offer.reference, criteria)).rejects.toMatchObject({
      code: 'FLIGHT_OFFER_CHANGED',
    });
    const unknown = { ...base, Segments: [[{ ...segment, CabinClass: null }]] };
    replies.FareQuote = envelope({
      Results: unknown,
      IsPriceChanged: false,
      FlightDetailChangeInfo: null,
    });
    expect((await service.review(offer.reference, criteria)).bookingSupported).toBe(false);
    replies.FareQuote = envelope({
      Results: { ...base, Segments: [[{ ...segment, Baggage: '7kg' }]] },
      IsPriceChanged: false,
      FlightDetailChangeInfo: 'Baggage',
    });
    const changed = await service.review(offer.reference, criteria);
    expect(changed.segments[0]?.[0]?.checkedBaggage).toBe('7 KG');
    expect(changed.segments).not.toEqual(offer.segments);
  });

  it('requires an explicit in-currency cross-sector baggage choice and prices it once for the selected passenger', async () => {
    const lowCost = { ...base, IsLCC: true };
    const { service, log, replies, audit, store } = setup({
      Search: envelope({ Origin: 'LHR', Destination: 'DXB', Results: [[lowCost]] }),
      FareQuote: envelope({
        Results: lowCost,
        IsPriceChanged: false,
        FlightDetailChangeInfo: null,
      }),
      SSR: envelope({ Baggage: [[defaultBaggage]] }),
    });
    const [offer] = await service.search(criteria, '192.0.2.10');
    const review = await service.review(offer!.reference, criteria);
    expect(review.bookingSupported).toBe(false);
    const selected = { passengerIndex: 0, optionId: review.services[0]!.id! };
    const priced = await service.review(offer!.reference, criteria, [selected]);
    expect(priced.price.feeAmount).toBe(2145);
    expect(priced.bookingSupported).toBe(true);
    expect(priced.services[0]?.selectedPassengers).toEqual([0]);
    await expect(
      service.review(offer!.reference, criteria, [selected, selected]),
    ).rejects.toMatchObject({ code: 'FLIGHT_SERVICE_UNAVAILABLE' });
    await expect(
      service.review(offer!.reference, { ...criteria, infants: 1 }, [
        { ...selected, passengerIndex: 1 },
      ]),
    ).rejects.toMatchObject({ code: 'FLIGHT_SERVICE_UNAVAILABLE' });
    replies.Ticket = new Response('synthetic timeout', { status: 500 });
    const send = await service.prepareDispatch(
      {
        review: priced,
        criteria,
        travellers: [traveller],
        contact,
        clientReference: 'local-order',
      },
      'ticket',
    );
    expect(log.filter((c) => c.operation === 'Ticket')).toHaveLength(0);
    store.clear();
    await expect(send()).rejects.toMatchObject({ code: 'FLIGHT_OUTCOME_UNKNOWN' });
    expect(log.filter((c) => c.operation === 'Ticket')).toHaveLength(1);
    expect(log.at(-1)?.body).toMatchObject({
      IsPriceChangeAccepted: false,
      Itinerary: { Passenger: [{ Fare_BE: lowCost.Fare, PaxBaggage: [defaultBaggage] }] },
    });
    expect(JSON.stringify(audit)).not.toContain(traveller.passportNumber);
    expect(JSON.stringify(audit)).not.toContain(contact.email);
  });

  it('requires complete matching ticketed detail and a separate held-PNR release permission', async () => {
    const { service, replies, log } = setup();
    const [offer] = await service.search(criteria, '192.0.2.10');
    const ref = offer!.reference;
    const input: FlightLookupInput = {
      reference: ref,
      clientReference: 'acct-order',
      expectedPrice: offer!.price,
      travellers: [traveller],
      segments: offer!.segments,
      travellerCount: 1,
      pnr: 'ABC123',
      bookingId: '7711',
    };
    const detail = {
      TrackingId: trace,
      Status: 1,
      IsSuccess: true,
      Errors: [],
      Itinerary: {
        PNR: 'ABC123',
        BookingId: 7711,
        Ticketed: true,
        Segments_BE: [segment],
        Passenger: [
          {
            FirstName: traveller.firstName,
            LastName: traveller.lastName,
            Fare_BE: base.Fare,
            Ticket: { Status: 'OK', TicketNumber: '0011234567890' },
          },
        ],
      },
    };
    replies.GetBookingDetails = detail;
    await expect(service.getBooking(input)).resolves.toMatchObject({
      status: 'ticketed',
      tickets: [{ passengerIndex: 0, number: '0011234567890' }],
    });
    await expect(service.getBooking({ ...input, bookingId: '991' })).resolves.toEqual({
      status: 'pending',
    });
    await expect(
      service.getBooking({ ...input, expectedPrice: { ...offer!.price, feeAmount: 0 } }),
    ).resolves.toEqual({ status: 'pending' });
    replies.GetBookingDetails = {
      ...detail,
      Itinerary: { ...detail.Itinerary, Segments_BE: [{ ...segment, CabinClass: 2 }] },
    };
    await expect(service.getBooking(input)).resolves.toEqual({ status: 'pending' });
    replies.GetBookingDetails = {
      ...detail,
      Itinerary: { ...detail.Itinerary, Segments_BE: [{ ...segment, Baggage: '10 KG' }] },
    };
    await expect(service.getBooking(input)).resolves.toEqual({ status: 'pending' });
    replies.GetBookingDetails = { ...detail, Status: 5 };
    await expect(service.getBooking(input)).resolves.toEqual({ status: 'pending' });
    replies.ReleasePNR = { IsSuccess: true, Errors: [] };
    await service.releaseHold({ ...input, pnr: 'ABC123', bookingId: '7711' });
    expect(log.at(-1)?.body).toMatchObject({
      LastName: traveller.lastName,
      PNR: 'ABC123',
      TokenId: session,
    });
    replies.GetBookingDetails = {
      ...detail,
      Status: 10,
      Itinerary: {
        ...detail.Itinerary,
        Ticketed: false,
        Passenger: detail.Itinerary.Passenger.map((p) => ({ ...p, Ticket: null })),
      },
    };
    await expect(service.getBooking(input)).resolves.toEqual({
      status: 'released',
      pnr: 'ABC123',
      bookingId: '7711',
    });
  });

  it('quotes the complete ticket refund and refuses an unaccepted credit or missing persistent sector ID', async () => {
    const { service, replies, log } = setup();
    const [offer] = await service.search(criteria, '192.0.2.10');
    const input = {
      reference: offer!.reference,
      clientReference: 'owned-order',
      pnr: 'ABC123',
      bookingId: '7711',
      expectedPrice: offer!.price,
      travellers: [traveller],
      segments: offer!.segments,
      travellerCount: 1,
    };
    const it = {
      PNR: 'ABC123',
      BookingId: 7711,
      Ticketed: true,
      Segments_BE: [{ ...segment, SegmentId: 119 }],
      Passenger: [
        {
          FirstName: traveller.firstName,
          LastName: traveller.lastName,
          PaxId: 720,
          Fare_BE: base.Fare,
          Ticket: { Status: 'OK', TicketNumber: '0011234567890' },
        },
      ],
    };
    const detail = { TrackingId: trace, Status: 1, IsSuccess: true, Errors: [], Itinerary: it };
    replies.GetBookingDetails = detail;
    const credit = {
      IsSuccess: true,
      Errors: [],
      PNR: 'ABC123',
      RefundApplicable: true,
      RefundAmout: 65.25,
      Currency: 'GBP',
    };
    replies.RefundApi = credit;
    const accepted = await service.quoteTicketRefund(input);
    expect(accepted).toMatchObject({ currency: 'GBP', creditAmount: 6525 });
    expect(log.at(-1)?.body).toMatchObject({
      PNR: input.pnr,
      BookingId: input.bookingId,
      SelectedPax: '720',
      SelectedSector: '119',
      TaskType: 1,
      ProcessType: 2,
    });
    await expect(
      service.submitTicketRefund(input, { ...accepted, creditAmount: 5000 }),
    ).rejects.toMatchObject({ code: 'FLIGHT_REFUND_REVIEW_REQUIRED' });
    expect(log.filter((c) => c.body.TaskType === 2)).toHaveLength(0);
    // A successful exchange without an attributed credit note is an unresolved supplier outcome.
    await expect(service.submitTicketRefund(input, accepted)).resolves.toEqual({
      status: 'pending',
      currency: 'GBP',
      creditAmount: 6525,
    });
    expect(
      refundReceipt(
        { ...credit, RefundAmout: 50, CreditNote: 'IZ1234' },
        input,
        accepted,
        new CurrencyService(),
      ),
    ).toEqual({
      status: 'mismatch',
      currency: 'GBP',
      creditAmount: 5000,
      creditNote: 'IZ1234',
    });
    expect(log.filter((c) => c.body.TaskType === 2)).toHaveLength(1);
    replies.GetBookingDetails = {
      ...detail,
      Itinerary: { ...it, Segments_BE: [{ ...segment, SegmentIndicator: 1 }] },
    };
    await expect(service.quoteTicketRefund(input)).rejects.toMatchObject({
      code: 'FLIGHT_REFUND_REVIEW_REQUIRED',
    });
  });

  it.each(['denied', 'network', 'timeout', 'invalid reply'])(
    'shares %s authentication failures across airport searches and recovers after cooldown',
    async (failure) => {
      const { client, service, log, store } = setup();
      const fetchMock = vi.mocked(fetch);
      if (failure === 'network')
        fetchMock.mockRejectedValueOnce(new TypeError('Connection failed'));
      else if (failure === 'timeout')
        fetchMock.mockRejectedValueOnce(new DOMException('Deadline exceeded', 'TimeoutError'));
      else if (failure === 'denied')
        fetchMock.mockResolvedValueOnce(new Response('Denied', { status: 403 }));
      else fetchMock.mockResolvedValueOnce(Response.json({ IsSuccess: false }));
      const failureResponse = { code: 'FLIGHT_AUTHENTICATION_FAILED', status: 503 };
      await Promise.all(
        ['LHR', 'MAN', 'LGW'].map((origin) =>
          expect(service.search({ ...criteria, origin }, '192.0.2.10')).rejects.toMatchObject(
            failureResponse,
          ),
        ),
      );
      await expect(client.token()).rejects.toMatchObject(failureResponse);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect([...store.values()]).toEqual(['authentication-failed']);
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(Date.now() + 30_001);
        await expect(client.token()).resolves.toBe(session);
        await expect(client.token()).resolves.toBe(session);
        expect(log.map((entry) => entry.operation)).toEqual(['ValidateAgency']);
        expect(fetchMock).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('uses a fresh search after an expired token, rejects disabled calls locally, and reveals only the returned checkout currency', async () => {
    const { service, log, replies } = setup();
    replies.Search = envelope({
      Origin: 'LHR',
      Destination: 'DXB',
      Results: [[{ ...base, Fare: { ...base.Fare, Currency: 'USD' } }]],
    });
    await expect(service.search(criteria, '::1')).rejects.toMatchObject({
      code: 'SUPPLIER_CURRENCY_MISMATCH',
      details: { availableCurrency: 'USD' },
    });
    replies.Search = envelope({ Origin: 'LHR', Destination: 'DXB', Results: [[base]] });
    const [offer] = await service.search(criteria, '::1');
    const expired = {
      ...privateReference.parse(JSON.parse(offer!.reference)),
      expires: Date.now() - 10,
    };
    await expect(service.review(JSON.stringify(expired), criteria)).rejects.toMatchObject({
      code: 'FLIGHT_OFFER_EXPIRED',
    });
    replies.SSR = envelope({ Error: { ErrorCode: 6 } });
    await expect(service.review(offer!.reference, criteria)).rejects.toMatchObject({
      code: 'FLIGHT_AUTHENTICATION_FAILED',
    });
    await service.search(criteria, '::1');
    expect(log.filter((c) => c.operation === 'ValidateAgency')).toHaveLength(2);
    const disabled = setup({}, { TBO_AIR_READS_ENABLED: false });
    await expect(disabled.service.search(criteria, '::1')).rejects.toMatchObject({
      code: 'FLIGHT_SUPPLIER_NOT_CONFIGURED',
    });
    expect(disabled.log).toHaveLength(0);
  });
});
