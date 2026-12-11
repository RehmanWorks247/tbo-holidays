import { type BookingResponse, bookingResponseSchema } from '@hotel/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { BookingCheckout } from '@/features/checkout/components/booking-checkout';
import { ExpiredHotelQuote } from '@/features/checkout/components/expired-hotel-quote';
import { hotelCheckoutState } from '@/features/checkout/utils/hotel-checkout-state';
import { parseHotelSearch } from '@/features/hotel-search/utils/search-params';
import { pageMessages } from '@/lib/page-messages';
import { siteLocales } from '@/lib/site-locales';
import { type SiteLocale } from '@/lib/site-preferences';
import { SitePreferencesProvider } from '@/providers/site-preferences-provider';

import { BookingDetails } from './components/booking-details';

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ userId: 'test-user', getToken: vi.fn() }) }));
vi.mock('./queries/use-bookings', () => ({
  useBooking: () => ({ data: exampleBooking, isPending: false, error: null }),
  bookingKeys: { detail: vi.fn(), list: vi.fn() },
}));

const exampleBooking: BookingResponse = bookingResponseSchema.parse({
  id: '33a66555-0997-42c8-9087-08bcf0e5bd34',
  hotel: { id: 'test-hotel', name: 'Example Hotel', images: [], facilities: [] },
  checkIn: '2030-06-10',
  checkOut: '2030-06-12',
  rooms: [{ roomIndex: 0, name: 'Example room', adults: 1, childrenAges: [5] }],
  guests: [],
  price: {
    currency: 'EUR',
    baseAmount: 10000,
    taxAmount: 1500,
    feeAmount: 0,
    markupAmount: 0,
    discountAmount: 0,
    totalAmount: 11500,
  },
  bookingStatus: 'BOOKING_PENDING',
  paymentStatus: 'PAYMENT_PENDING',
  createdAt: '2030-01-01T00:00:00Z',
  updatedAt: '2030-01-01T00:00:00Z',
});

function renderPage(component: typeof BookingCheckout | typeof BookingDetails, locale: SiteLocale) {
  const Component = component;
  return renderToStaticMarkup(
    <SitePreferencesProvider initialLocale={locale}>
      <QueryClientProvider client={new QueryClient()}>
        <Component bookingId={exampleBooking.id} />
      </QueryClientProvider>
    </SitePreferencesProvider>,
  );
}

function escaped(text: string) {
  return renderToStaticMarkup(createElement('span', null, text)).slice(6, -7);
}

describe('booking pages use the selected language', () => {
  it.each(siteLocales.map(({ code }) => code))(
    '%s renders checkout and booking details without changing supplier data',
    (locale) => {
      const copy = pageMessages[locale].booking;
      const checkout = renderPage(BookingCheckout, locale);
      expect(checkout).toContain(escaped(copy.checkout.title));
      expect(checkout).toContain(escaped(copy.guests.contactEmail));
      expect(checkout).toContain(escaped(copy.guests.continue));
      expect(checkout).toContain('value="Mr"');
      expect(checkout).toContain('Example Hotel');
      const details = renderPage(BookingDetails, locale);
      expect(details).toContain('Changes and assistance');
      expect(details).toContain(escaped(copy.statuses.BOOKING_PENDING));
      expect(details).toContain(escaped(copy.statuses.PAYMENT_PENDING));
      expect(details).toContain(escaped(copy.details.roomsAndGuests));
      expect(details).toContain('Example room');
      expect(details).toContain(
        `dir="${locale === 'ar-SA' || locale === 'he-IL' ? 'rtl' : 'ltr'}"`,
      );
      expect(exampleBooking.price).toMatchObject({ currency: 'EUR', totalAmount: 11500 });
    },
  );
  it('shows the confirmed room separately from settlement review using owner-visible evidence', ({
    onTestFinished,
  }) => {
    const before = { ...exampleBooking };
    Object.assign(exampleBooking, {
      bookingStatus: 'RECONCILIATION_REQUIRED',
      paymentStatus: 'PAYMENT_SUCCEEDED',
      supplierEnvironment: 'staging',
      supplierSettlementReview: true,
      confirmationReference: 'CONFIRM-FIXTURE',
      voucherAvailable: false,
    });
    onTestFinished(() => {
      delete exampleBooking.supplierEnvironment;
      delete exampleBooking.supplierSettlementReview;
      delete exampleBooking.confirmationReference;
      Object.assign(exampleBooking, before);
    });
    const details = renderPage(BookingDetails, 'en-GB');
    expect(details).toContain('Hotel booking confirmed by TBO');
    expect(details).toContain('CONFIRM-FIXTURE');
    expect(details).toContain('Supplier billing review');
    expect(details).toContain('Test payment received');
    expect(details).not.toContain('Download hotel voucher');
  });
});

describe('hotel checkout recovery', () => {
  const payment = {
    id: '1251762c-61a0-44f7-86c3-378a05fc0de5',
    provider: 'stripe',
    status: 'PAYMENT_PENDING' as const,
    amount: exampleBooking.price.totalAmount,
    currency: exampleBooking.price.currency,
    createdAt: exampleBooking.createdAt,
  };

  it('preserves dates, party and hotel for a fresh rate check after an unpaid quote expires', () => {
    const booking = {
      ...exampleBooking,
      payments: [],
      hotel: { ...exampleBooking.hotel, id: '100' },
    };
    expect(hotelCheckoutState(booking, true)).toBe('expired');
    const html = renderToStaticMarkup(<ExpiredHotelQuote booking={booking} />);
    const href = html.match(/href="([^"]+)"/)?.[1];
    const url = new URL(href!.replaceAll('&amp;', '&'), 'https://example.test');
    expect(url.pathname).toBe('/hotels/100');
    expect(parseHotelSearch(url.searchParams, 'mock')).toMatchObject({
      hotelId: '100',
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      currency: booking.price.currency,
      rooms: [{ adults: 1, childrenAges: [5] }],
    });
    expect(url.searchParams.has('rateId')).toBe(false);
  });

  it('keeps an existing payment on its original booking, including after quote expiry', ({
    onTestFinished,
  }) => {
    const previous = exampleBooking.payments;
    exampleBooking.payments = [payment];
    onTestFinished(() => {
      exampleBooking.payments = previous;
    });
    expect(hotelCheckoutState(exampleBooking, false)).toBe('reserved');
    expect(hotelCheckoutState(exampleBooking, true)).toBe('awaiting-payment-status');
    const checkout = renderPage(BookingCheckout, 'en-GB');
    expect(checkout).not.toContain('id="contact-email"');
    expect(checkout).toContain('/booking/' + exampleBooking.id);
    expect(hotelCheckoutState({ ...exampleBooking, paymentStatus: 'PAYMENT_FAILED' }, false)).toBe(
      'closed',
    );
  });
});
