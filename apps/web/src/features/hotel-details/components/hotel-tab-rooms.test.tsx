import type { HotelRate } from '@hotel/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { publicEnvironment } from '@/config/env';
import { SitePreferencesProvider } from '@/providers/site-preferences-provider';
import { ApiError } from '@/services/api/api-client';

import { HotelTabRooms, type HotelTabRoomsProps } from './hotel-tab-rooms';

const hotel = {
  id: '123',
  name: 'Harbour Hotel',
  facilities: ['Gym'],
  images: ['/images/beach.jpg'],
  roomTypes: [
    { key: 'a'.repeat(32), name: 'Harbour double', images: [] },
    {
      key: 'b'.repeat(32),
      name: 'Harbour double',
      images: ['https://example.com/rooms/harbour.jpg'],
      size: '25 m²',
    },
    {
      key: 'c'.repeat(32),
      name: 'Family suite',
      images: [],
      description: 'A family suite overlooking the garden.',
    },
  ],
};

function rate(name: string, amount: number, board: string): HotelRate {
  return {
    rateId: name.toLowerCase(),
    roomName: name,
    mealType: board,
    refundable: false,
    expiresAt: '2030-12-31T00:00:00Z',
    price: {
      currency: 'GBP',
      totalAmount: amount,
      baseAmount: amount,
      taxAmount: 0,
      feeAmount: 0,
      markupAmount: 0,
      discountAmount: 0,
    },
  };
}

const props: HotelTabRoomsProps = {
  hotel,
  rates: [
    rate('Family suite', 80400, 'Room only'),
    { ...rate('Harbour double', 71000, 'Breakfast'), roomTypeKeys: ['b'.repeat(32)] },
    rate('Twin', 75000, 'Room only'),
    rate('Terrace', 98000, 'Breakfast'),
  ],
  rooms: [
    { adults: 2, childrenAges: [] },
    { adults: 1, childrenAges: [7] },
  ],
  nationality: 'GB',
  checkIn: '2030-01-28',
  checkOut: '2030-02-04',
  board: '',
  isMock: false,
  loading: false,
  returnTo: '/hotels/123?rooms=2',
  addFlightsHref: (r) => '/holidays/123?dealRoom=' + encodeURIComponent(r.rateId),
  onRetry: vi.fn(),
  onNationality: vi.fn(),
};
function render(extra: Partial<HotelTabRoomsProps> = {}) {
  return renderToStaticMarkup(
    <SitePreferencesProvider initialLocale="en-GB">
      <HotelTabRooms {...props} {...extra} />
    </SitePreferencesProvider>,
  );
}

describe('hotel tab room offers', () => {
  it('shows the three lowest group rates, matching room photos, and stay-preserving actions', ({
    onTestFinished,
  }) => {
    const previous = publicEnvironment.hotelSupplierEnvironment;
    publicEnvironment.hotelSupplierEnvironment = 'production';
    onTestFinished(() => {
      publicEnvironment.hotelSupplierEnvironment = previous;
    });
    const html = render();
    expect(html).toContain('Room 2 (1 Adult, 1 Child)');
    expect(html).toContain('Each option includes all 2 rooms.');
    expect(html).toContain('View room photos for Harbour double');
    expect(html).toContain('View hotel photos for Family suite');
    expect(html.match(/<article/g)).toHaveLength(3);
    expect(html).toContain('Show more');
    expect(html).not.toContain('Terrace');
    expect(html).toContain('£101.43');
    expect(html).toContain('£710.00 total');
    expect(html).toContain(
      '/checkout?rateId=harbour+double&amp;returnTo=%2Fhotels%2F123%3Frooms%3D2',
    );
    expect(html).toContain('/holidays/123?dealRoom=harbour%20double');
  });
  it('applies the board filter to complete rates and retains mock booking gates', () => {
    const html = render({ board: 'Breakfast', isMock: true });
    expect(html.match(/<article/g)).toHaveLength(2);
    expect(html).toContain('Terrace');
    expect(html).not.toContain('Family suite');
    expect(html).not.toContain('Show more');
    expect(html).not.toContain('/checkout?');
    expect(html).not.toContain('Add flights');
    expect(html).toContain('Sample rate — booking unavailable');
  });
  it('deduplicates static aliases, prefers verified room photos, and never turns a catalogue entry into a priced offer', () => {
    const html = render({ rates: [] });
    expect(html.match(/<article/g)).toHaveLength(2);
    expect(html).toContain('View room photos for Harbour double');
    expect(html).toContain('Room size · 25 m²');
    expect(html).toContain('No rate for this stay');
    expect(html).toContain('href="#hotel-stay-dates"');
    expect(html).not.toContain('Continue with');
    expect(html).not.toContain('Add flights');
    expect(html).not.toContain('£');
  });
  it('keeps a failed availability check separate from payment and sold-out messages', () => {
    const html = render({
      error: new ApiError('INVALID_SUPPLIER_RESPONSE', 'Internal detail', 502, 'internal-ref'),
    });
    expect(html).toContain('We can’t check hotel availability right now');
    expect(html).toContain('Try again');
    expect(html).not.toMatch(
      /booking or payment|internal-ref|Internal detail|No rate for this stay/,
    );
  });
  it('distinguishes a failed rate check from a confirmed empty response and offers the supported currency', () => {
    const html = render({
      error: new ApiError('SUPPLIER_CURRENCY_MISMATCH', 'Wrong currency', 409, 'req', 'USD'),
      onAcceptCurrency: vi.fn(),
    });
    expect(html).toContain('Show room rates in USD');
    expect(html).toContain('Price unavailable');
    expect(html).not.toContain('No rate for this stay');
    expect(html).not.toContain('/checkout?');
    const preview = render({ nationality: '' });
    expect(preview).not.toContain('Check room rates');
    expect(preview).not.toContain('Search countries');
    expect(preview).toContain('Harbour double');
    expect(preview).not.toContain('No rate for this stay');
    expect(preview).not.toContain('Continue with');
    expect(preview).not.toContain('2-letter code');
    expect(render({ loading: true })).toContain('Checking room availability');
  });
});
