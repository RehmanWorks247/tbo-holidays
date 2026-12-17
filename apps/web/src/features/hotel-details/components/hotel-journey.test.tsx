import type {
  Hotel,
  HotelSearchRequest,
  HotelSearchResult,
  MockHotelSearchRequest,
} from '@hotel/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import CheckoutPage from '@/app/(protected)/checkout/page';
import { publicEnvironment } from '@/config/env';
import { HolidayDeal } from '@/features/holidays/holiday-deal';
import { HotelCard } from '@/features/hotel-search/components/hotel-card';
import {
  LeadGuestProvider,
  VisitorCountryProvider,
} from '@/features/hotel-search/queries/lead-guest';
import { hotelSearchHref, parseHotelSearch } from '@/features/hotel-search/utils/search-params';
import { SitePreferencesProvider } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';

import { HotelDetails } from './hotel-details';

const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  hotel: undefined as Hotel | undefined,
  result: undefined as HotelSearchResult | undefined,
  request: undefined as MockHotelSearchRequest | null | undefined,
}));
vi.mock('@/lib/request-locale', () => ({ getRequestLocale: async () => 'en-US' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => state.params,
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ userId: 'customer', getToken: vi.fn() }) }));
vi.mock('@/features/hotel-search/queries/use-hotel-search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/hotel-search/queries/use-hotel-search')>()),
  useHotelSearch: (request: MockHotelSearchRequest | null) => {
    state.request = request;
    return {
      data: request ? { hotels: [state.result] } : undefined,
      isPending: false,
      error: null,
    };
  },
}));
vi.mock('@/features/hotel-search/queries/use-saved-hotels', () => ({
  useSavedHotels: () => ({ ids: [], error: '', pending: false, toggle: vi.fn() }),
}));

const stay: HotelSearchRequest = {
  destination: 'Dubai',
  checkIn: '2030-06-10',
  checkOut: '2030-06-17',
  nationality: 'GB',
  currency: 'GBP',
  rooms: [{ adults: 2, childrenAges: [8] }],
  page: 3,
  sort: 'price-asc',
  filters: { starRatings: [5] },
};
const hotel: Hotel = {
  id: '123456',
  name: 'Harbour Hotel',
  images: [],
  facilities: [],
  source: 'live',
  city: 'Dubai',
  countryCode: 'AE',
};
const result: HotelSearchResult = {
  hotel,
  rates: [
    {
      rateId: '33b63242-ef90-494b-91bc-77297a4da15c',
      roomName: 'Family room',
      refundable: true,
      expiresAt: '2030-06-01T00:00:00Z',
      price: {
        currency: 'GBP',
        baseAmount: 10000,
        taxAmount: 1000,
        feeAmount: 0,
        markupAmount: 0,
        discountAmount: 0,
        totalAmount: 11000,
      },
    },
  ],
};
const render = (node: ReactNode, client = new QueryClient(), country = 'GB') => {
  client.setQueryData(['hotel', hotel.id], state.hotel);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SitePreferencesProvider initialLocale="en-GB">
        <VisitorCountryProvider country={country}>
          <LeadGuestProvider>{node}</LeadGuestProvider>
        </VisitorCountryProvider>
      </SitePreferencesProvider>
    </QueryClientProvider>,
  );
};
const links = (html: string) =>
  [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]!.replaceAll('&amp;', '&'));

beforeEach(() => {
  const previousEnvironment = publicEnvironment.hotelSupplierEnvironment;
  const previousStagingCheckout = publicEnvironment.hotelStagingCheckout;
  publicEnvironment.hotelSupplierEnvironment = 'production';
  publicEnvironment.hotelStagingCheckout = false;
  state.params = new URLSearchParams();
  state.hotel = hotel;
  state.result = result;
  state.request = undefined;
  return () => {
    publicEnvironment.hotelSupplierEnvironment = previousEnvironment;
    publicEnvironment.hotelStagingCheckout = previousStagingCheckout;
  };
});

describe('live hotel customer navigation', () => {
  it.each([
    ['INVALID_SUPPLIER_RESPONSE', 502, false],
    ['API_UNAVAILABLE', 503, false],
    ['HOTEL_NOT_AVAILABLE', 404, true],
    ['REQUEST_FAILED', 404, true],
  ] as const)(
    'recovers from %s on either detail page without booking warnings',
    async (code, status, missing) => {
      state.hotel = undefined;
      const client = new QueryClient({ defaultOptions: { queries: { retryOnMount: false } } });
      await client.prefetchQuery({
        queryKey: ['hotel', hotel.id],
        queryFn: () =>
          Promise.reject(new ApiError(code, 'Internal detail', status, 'internal-ref')),
        retry: false,
      });
      const search = 'departureAirports=LON&nights=7&rooms=2&flexibility=0&sort=POPULAR';
      state.params = new URLSearchParams(search + '&dealRoom=old');
      const deal = render(<HolidayDeal hotelId={hotel.id} today="2029-06-01" />, client);
      state.params = new URLSearchParams({ fromHolidays: state.params.toString() });
      const details = render(<HotelDetails hotelId={hotel.id} />, client);
      for (const html of [deal, details]) {
        expect(html).toContain(
          missing ? 'This hotel is no longer available' : 'We can’t load this hotel right now',
        );
        expect(html.includes('Try again')).toBe(!missing);
        expect(html).not.toMatch(/internal-ref|Internal detail|booking or payment|Reference:/);
        expect(links(html)).toEqual(['/holidays?' + search]);
      }
      state.params = new URLSearchParams('destination=Dubai&page=3&board=Breakfast');
      expect(links(render(<HotelDetails hotelId={hotel.id} />, client))).toEqual([
        '/hotels?destination=Dubai&page=3',
      ]);
      expect(state.request).toBeUndefined();
    },
  );

  it('displays staging rates and blocks both room checkout links and saved rate URLs', async () => {
    publicEnvironment.hotelSupplierEnvironment = 'staging';
    state.params = new URL(hotelSearchHref(stay), 'https://hotel.test').searchParams;
    const details = render(<HotelDetails hotelId={hotel.id} />);
    expect(details).toContain('£110.00');
    expect(details).toContain('TBO staging supplies test rates and availability');
    expect(details).toContain('Booking disabled in staging');
    expect(links(details).some((href) => href.startsWith('/checkout'))).toBe(false);
    const page = await CheckoutPage({
      searchParams: Promise.resolve({ rateId: result.rates[0]!.rateId }),
    });
    expect(render(page)).toContain('Hotel booking is disabled');
    const stored = await CheckoutPage({ searchParams: Promise.resolve({ bookingId: 'saved' }) });
    expect(render(stored)).toContain('Hotel booking is disabled');
  });

  it('opens the authenticated room review when staging checkout is enabled', async () => {
    publicEnvironment.hotelSupplierEnvironment = 'staging';
    publicEnvironment.hotelStagingCheckout = true;
    state.params = new URL(hotelSearchHref(stay), 'https://hotel.test').searchParams;
    const details = render(<HotelDetails hotelId={hotel.id} />);
    const checkout = new URL(
      links(details).find((href) => href.startsWith('/checkout?'))!,
      'https://hotel.test',
    );
    expect(checkout.searchParams.get('rateId')).toBe(result.rates[0]!.rateId);
    const page = await CheckoutPage({
      searchParams: Promise.resolve(Object.fromEntries(checkout.searchParams)),
    });
    expect(render(page)).toContain('Checking your hotel price');
    expect(render(page)).toContain('Any booking confirmation is for testing only');
    state.hotel = { ...hotel, source: 'mock' };
    expect(
      links(render(<HotelDetails hotelId={hotel.id} />)).some((href) =>
        href.startsWith('/checkout'),
      ),
    ).toBe(false);
  });

  it('follows results → selected hotel → checkout → room choices with the complete original search', async () => {
    const card = render(<HotelCard result={result} search={stay} />);
    const hotelLink = links(card).find((href) => href.startsWith('/hotels/'))!;
    state.params = new URL(hotelLink, 'https://hotel.test').searchParams;
    const details = render(<HotelDetails hotelId={hotel.id} />);
    const checkoutLink = links(details).find((href) => href.startsWith('/checkout?'))!;
    const checkout = new URL(checkoutLink, 'https://hotel.test');
    expect(checkout.searchParams.get('rateId')).toBe(result.rates[0]!.rateId);
    expect(checkout.searchParams.get('returnTo')).toBe(hotelLink);
    const page = await CheckoutPage({
      searchParams: Promise.resolve(Object.fromEntries(checkout.searchParams)),
    });
    const backLink = links(render(page)).find((href) => href.startsWith('/hotels/'))!;
    expect(backLink).toBe(hotelLink);
    const params = new URL(backLink, 'https://hotel.test').searchParams;
    expect(params.has('nationality')).toBe(false);
    expect(parseHotelSearch(params, 'mock')).toEqual({ ...stay, nationality: undefined });
    expect(state.request?.nationality).toBe(stay.nationality);
    expect(checkoutLink).not.toContain('/preview/');
  });

  it('carries a direct visitor’s chosen stay, currency, room, board and guest market into Add flights', ({
    onTestFinished,
  }) => {
    const previousRateCurrency = publicEnvironment.hotelRateCurrency;
    publicEnvironment.hotelRateCurrency = undefined;
    onTestFinished(() => {
      publicEnvironment.hotelRateCurrency = previousRateCurrency;
    });
    state.params = new URLSearchParams({
      currency: 'EUR',
      board: 'Half board',
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      rooms: JSON.stringify(stay.rooms),
    });
    const rate = result.rates[0]!;
    state.result = {
      ...result,
      rates: [{ ...rate, mealType: 'Half board', price: { ...rate.price, currency: 'EUR' } }],
    };
    const hotelClient = new QueryClient();
    const html = render(<HotelDetails hotelId={hotel.id} />, hotelClient, 'FR');
    expect(html).toContain('aria-label="Your hotel stay"');
    expect(html).toContain('aria-label="Check-in date,');
    expect(html).not.toContain('aria-label="Choose your departure date"');
    expect(hotelClient.getQueryCache().findAll({ queryKey: ['holiday-month-rates'] })).toHaveLength(
      0,
    );
    expect(state.request).toMatchObject({
      hotelId: hotel.id,
      currency: 'EUR',
      destination: hotel.id,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      rooms: stay.rooms,
      nationality: 'FR',
    });
    expect(html).toContain('€110.00 total');
    expect(html).not.toContain('name="nationality"');
    const addFlightsLink = links(html).find((href) => href.includes('dealRoom='));
    const deal = new URL(addFlightsLink!, 'https://hotel.test');
    expect(deal.pathname).toBe('/holidays/' + hotel.id);
    expect(Object.fromEntries(deal.searchParams)).toMatchObject({
      date: stay.checkIn,
      nights: '7',
      rooms: '2-8',
      departureAirports: 'ANY',
      dealBoard: 'Half board',
      dealCurrency: 'EUR',
      dealRoom: rate.rateId,
    });
    expect(deal.searchParams.has('dealNationality')).toBe(false);
    expect(deal.searchParams.has('nationality')).toBe(false);
    state.params = deal.searchParams;
    state.params.set('dealNationality', 'US');
    const client = new QueryClient();
    const summary = render(<HolidayDeal hotelId={hotel.id} today="2029-06-01" />, client, 'FR');
    expect(state.request).toMatchObject({
      hotelId: hotel.id,
      currency: 'EUR',
      nationality: 'FR',
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      rooms: stay.rooms,
    });
    expect(summary).toContain('value="' + rate.rateId + '" selected=""');
    expect(summary).not.toContain('name="nationality"');
    expect(summary).toContain('aria-label="Choose your departure date"');
    expect(client.getQueryCache().findAll({ queryKey: ['holiday-month-rates'] })).toHaveLength(1);
    const fares = client.getQueryCache().findAll({ queryKey: ['flight-search'] });
    expect(fares.length).toBeGreaterThan(0);
    for (const fare of fares)
      expect(fare.queryKey[1]).toMatchObject({ currency: 'EUR', destination: 'DXB' });
  });

  it('returns undated direct visitors from checkout to their originally priced stay', async ({
    onTestFinished,
  }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2029-10-31T23:58:00Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const details = render(<HotelDetails hotelId={hotel.id} />);
    const checkoutLink = links(details).find((href) => href.startsWith('/checkout?'));
    const checkout = new URL(checkoutLink!, 'https://hotel.test');
    const page = await CheckoutPage({
      searchParams: Promise.resolve(Object.fromEntries(checkout.searchParams)),
    });
    const backLink = links(render(page)).find((href) => href.startsWith('/hotels/'));
    const back = new URL(backLink!, 'https://hotel.test');
    expect(back.pathname).toBe('/hotels/' + hotel.id);
    vi.setSystemTime(new Date('2029-11-01T00:02:00Z'));
    state.params = back.searchParams;
    render(<HotelDetails hotelId={hotel.id} />);
    expect(state.request).toMatchObject({
      hotelId: hotel.id,
      checkIn: '2029-11-01',
      checkOut: '2029-11-02',
      nationality: 'GB',
      rooms: [{ adults: 2, childrenAges: [] }],
    });
  });

  it('cannot return checkout to a supplied external URL', async () => {
    const page = await CheckoutPage({
      searchParams: Promise.resolve({
        rateId: result.rates[0]!.rateId,
        returnTo: '//evil.test/steal',
      }),
    });
    expect(links(render(page))).toContain('/hotels');
    expect(render(page)).not.toContain('evil.test');
  });
});
