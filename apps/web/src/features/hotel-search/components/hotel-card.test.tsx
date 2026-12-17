import type { HotelPreviewStay, HotelSearchResult, MockHotelSearchRequest } from '@hotel/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { SitePreferencesProvider } from '@/providers/site-preferences-provider';

import { HotelCard } from './hotel-card';

const result: HotelSearchResult = {
  hotel: { id: 'sample-1', name: 'Palm House', images: [], facilities: [], source: 'mock' },
  rates: [
    {
      rateId: 'sample-rate',
      roomName: 'Deluxe double',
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
const previewStay: HotelPreviewStay = {
  checkIn: '2030-07-01',
  checkOut: '2030-07-08',
  currency: 'GBP',
  rooms: [{ adults: 3, childrenAges: [8] }],
};
const render = (
  search: MockHotelSearchRequest,
  preview?: HotelPreviewStay,
  inventory = result,
  client = new QueryClient(),
) =>
  renderToStaticMarkup(
    <SitePreferencesProvider initialLocale="en-GB">
      <QueryClientProvider client={client}>
        <HotelCard result={inventory} search={search} previewStay={preview} />
      </QueryClientProvider>
    </SitePreferencesProvider>,
  );

describe('hotel card sample stays', () => {
  it('shows real catalogue content without implying a rate or available room exists', () => {
    const html = render({ destination: 'Turkey', currency: 'GBP' }, undefined, {
      ...result,
      hotel: { ...result.hotel, source: 'live' },
      rates: [],
    });
    expect(html).toContain('Palm House');
    expect(html).toContain('View hotel');
    expect(html).toContain('Choose dates and guests to check availability and prices');
    expect(html).not.toContain('Price confirmed at recheck');
    expect(html).not.toContain('110.00');
    expect(html).not.toContain('Sample');
    expect(html).not.toContain('See all photos');
  });
  it('uses cached detail photos only for the matching live hotel and preserves catalogue photos', () => {
    const client = new QueryClient();
    const hotel = { ...result.hotel, id: '101', source: 'live' as const };
    const search = { currency: 'GBP' as const };
    client.setQueryData(['hotel', hotel.id], {
      ...hotel,
      images: ['https://example.com/terrace.jpg'],
    });
    const card = render(search, undefined, { hotel, rates: [] }, client);
    expect(card).toContain('https://example.com/terrace.jpg');
    expect(card).toContain('See all photos of Palm House');
    expect(card).not.toContain('Loading hotel photos');
    const existing = render(
      search,
      undefined,
      { hotel: { ...hotel, images: ['https://example.com/garden.jpg'] }, rates: [] },
      client,
    );
    expect(existing).toContain('https://example.com/garden.jpg');
    expect(existing).not.toContain('terrace.jpg');
    client.setQueryData(['hotel', hotel.id], {
      ...hotel,
      id: '102',
      images: ['https://example.com/other.jpg'],
    });
    expect(render(search, undefined, { hotel, rates: [] }, client)).not.toContain('other.jpg');
  });

  it('shows a supplied average beside the group price without calculating one from the total', () => {
    const html = render({ currency: 'GBP' }, previewStay, {
      ...result,
      rates: [{ ...result.rates[0]!, averagePerTraveller: 2761 }],
    });
    expect(html).toContain('Sample stay from');
    expect(html).toContain('£110.00');
    expect(html).toContain('£27.61 per person on average');
    expect(render({ currency: 'GBP' }, previewStay)).not.toContain('per person on average');
  });

  it('shows backend sample dates and guests without adding them to the details URL', () => {
    const html = render({ currency: 'GBP', filters: { starRatings: [5] } }, previewStay);
    expect(html).toContain('Sample stay: 1 Jul 2030');
    expect(html).toContain('7 nights');
    expect(html).toContain('Sample: 4 guests');
    expect(html).toContain('Sample stay from');
    expect(html).toContain('£110.00');
    expect(html).toContain('filters=');
    expect(html).not.toContain('destination=');
    expect(html).not.toContain('checkIn=');
    expect(html).not.toContain('rooms=');
  });

  it('shows the returned average alongside the whole stay and falls back to the total on an older response', () => {
    const search: MockHotelSearchRequest = {
      currency: 'GBP',
      filters: { priceBasis: 'per-traveller' },
    };
    const html = render(search, previewStay, {
      ...result,
      rates: [{ ...result.rates[0]!, averagePerTraveller: 2750 }],
    });
    expect(html).toContain('Sample average per traveller from');
    expect(html).toContain('£27.50');
    expect(html).toContain('£110.00 for the whole stay');
    const older = render(search, previewStay);
    expect(older).toContain('£110.00');
    expect(older).not.toContain('average per traveller from');
  });

  it('does not invent dates or guests while sample stay metadata is absent', () => {
    const html = render({ currency: 'GBP' });
    expect(html).toContain('£110.00');
    expect(html).not.toContain('Invalid Date');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('7 nights');
    expect(html).not.toContain('4 guests');
  });

  it('uses full live search context and ignores sample metadata for live hotels', () => {
    const html = render(
      {
        destination: 'dubai',
        checkIn: '2030-06-10',
        checkOut: '2030-06-12',
        nationality: 'GB',
        currency: 'GBP',
        rooms: [{ adults: 2, childrenAges: [] }],
      },
      previewStay,
      { ...result, hotel: { ...result.hotel, source: 'live' } },
    );
    expect(html).toContain('10 Jun 2030');
    expect(html).toContain('2 nights');
    expect(html).toContain('2 guests');
    expect(html).not.toContain('nationality=');
    expect(html).not.toContain('Sample stay');
    expect(html).not.toContain('1 Jul 2030');
  });
});
