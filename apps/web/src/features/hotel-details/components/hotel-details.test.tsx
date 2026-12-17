import type { Hotel, HotelPreviewStay, HotelRate, MockHotelSearchRequest } from '@hotel/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { publicEnvironment } from '@/config/env';
import {
  LeadGuestProvider,
  VisitorCountryProvider,
} from '@/features/hotel-search/queries/lead-guest';
import { SitePreferencesProvider } from '@/providers/site-preferences-provider';

import { HotelDetails } from './hotel-details';

const fixture = vi.hoisted(() => ({
  source: 'mock' as 'mock' | 'live',
  query: '',
  previewStay: undefined as HotelPreviewStay | undefined,
  requests: [] as (MockHotelSearchRequest | null)[],
  detailsPending: false,
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(fixture.query),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>();
  return {
    ...actual,
    useQuery: (options: { queryKey: unknown[] }) =>
      options.queryKey[0] === 'hotel'
        ? {
            data: fixture.detailsPending ? undefined : { ...hotel, source: fixture.source },
            isPending: fixture.detailsPending,
            error: null,
          }
        : { data: undefined, isFetching: false },
  };
});
vi.mock('@/features/hotel-search/queries/use-hotel-search', async (original) => ({
  ...(await original<typeof import('@/features/hotel-search/queries/use-hotel-search')>()),
  useHotelSearch: (request: MockHotelSearchRequest | null) => {
    fixture.requests.push(request);
    return {
      data: request
        ? {
            hotels: [{ hotel, rates: [rate] }],
            metadata: { source: fixture.source, previewStay: fixture.previewStay },
          }
        : undefined,
      isPending: !request,
      error: null,
    };
  },
}));
// Render portal content inline during SSR so the actual booking conditions can be verified.
vi.mock('@/components/ui/dialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/dialog')>();
  return {
    ...actual,
    DialogContent: ({ children }: ComponentProps<typeof actual.DialogContent>) => (
      <div role="dialog">{children}</div>
    ),
  };
});

const hotel: Hotel = {
  id: '123456',
  name: 'Palm House',
  images: [],
  facilities: ['Swimming pool'],
};
const rate: HotelRate = {
  rateId: '18e78e89-d19a-4f55-810b-5d3eddbd2832',
  roomName: 'Deluxe double',
  mealType: 'Breakfast included',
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
  cancellationPolicies: [
    {
      from: '2030-06-08T18:00:00',
      timeBasis: 'property-local',
      chargeType: 'percentage',
      percentageBasisPoints: 5000,
    },
  ],
  terms: {
    roomNames: ['Deluxe double'],
    amenities: ['Balcony'],
    promotions: [],
    rateConditions: ['Photo ID is required at arrival.'],
    supplements: [
      { payment: 'at-property', description: 'Tourism levy', currency: 'AED', amount: 2000 },
    ],
  },
};
const render = (country?: string) =>
  renderToStaticMarkup(
    <SitePreferencesProvider initialLocale="en-GB">
      <QueryClientProvider client={new QueryClient()}>
        <VisitorCountryProvider country={country}>
          <LeadGuestProvider>
            <HotelDetails hotelId={hotel.id} />
          </LeadGuestProvider>
        </VisitorCountryProvider>
      </QueryClientProvider>
    </SitePreferencesProvider>,
  );

describe('hotel detail sample and live boundaries', () => {
  beforeEach(() => {
    fixture.source = 'mock';
    fixture.query = new URLSearchParams({
      destination: 'dubai',
      checkIn: '2030-06-10',
      checkOut: '2030-06-17',
      nationality: 'GB',
      currency: 'GBP',
      rooms: JSON.stringify([{ adults: 2, childrenAges: [] }]),
    }).toString();
    fixture.previewStay = undefined;
    fixture.requests = [];
    fixture.detailsPending = false;
  });
  it('shows sample inventory with disabled booking and preserves displayed backend charges', () => {
    const html = render();
    expect(html).toContain('Sample room rates · Booking unavailable');
    expect(html).toContain('Sample rate — booking unavailable');
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('/checkout?');
    expect(html).toContain('£110.00');
    expect(html).toContain('Room and rate conditions');
    expect(html).toContain('Charges payable at the property');
    expect(html).toMatch(/Pay at the property: AED\s*20\.00/);
    expect(html).toContain('Tourism levy');
    expect(html).toContain('50% cancellation charge');
    expect(html).toContain('property’s local time');
    expect(html).toContain('Photo ID is required at arrival.');
  });
  it('keeps the existing checkout action for production inventory', ({ onTestFinished }) => {
    const previous = publicEnvironment.hotelSupplierEnvironment;
    publicEnvironment.hotelSupplierEnvironment = 'production';
    onTestFinished(() => {
      publicEnvironment.hotelSupplierEnvironment = previous;
    });
    fixture.source = 'live';
    const html = render('GB');
    expect(html).toContain('/checkout?rateId=' + rate.rateId);
    expect(html).not.toContain('Sample rate — booking unavailable');
  });

  it('uses the backend sample stay and preserves browse filters in its Back link', () => {
    fixture.query = new URLSearchParams({
      currency: 'GBP',
      filters: JSON.stringify({ starRatings: [5], refundable: true }),
      sort: 'rating',
      page: '3',
    }).toString();
    fixture.previewStay = {
      checkIn: '2030-07-01',
      checkOut: '2030-07-08',
      rooms: [{ adults: 3, childrenAges: [8] }],
      currency: 'GBP',
    };
    const html = render();
    const request = fixture.requests.at(-1);
    expect(request?.filters).toEqual({ name: hotel.name });
    expect(request?.page).toBe(1);
    expect(request?.pageSize).toBe(50);
    expect(request?.destination).toBeUndefined();
    expect(request?.checkIn).toBeUndefined();
    expect(request?.rooms).toBeUndefined();
    expect(html).toContain('aria-label="Check-in date, Mon 1 Jul 2030"');
    expect(html).toContain('<option value="7" selected="">7 nights</option>');
    expect(html).toContain('Room 1 (3 Adults, 1 Child)');
    expect(html).toContain('Sample room rates · Booking unavailable');
    expect(html).toContain(`href="/hotels?${fixture.query.replaceAll('&', '&amp;')}"`);
    expect(html).not.toContain('/checkout?');
  });

  it('uses the sample name search on a direct mock hotel link', () => {
    fixture.query = '';
    const html = render();
    expect(fixture.requests.at(-1)).toMatchObject({
      currency: 'GBP',
      filters: { name: hotel.name },
    });
    expect(html).toContain('href="/hotels"');
    expect(html).not.toContain('Invalid Date');
    expect(html).not.toContain('NaN');
    expect(html).toContain('Sample rate — booking unavailable');
  });

  it('does not search partial criteria before mock inventory is confirmed', () => {
    fixture.query = 'currency=GBP&checkIn=2030-07-01';
    fixture.detailsPending = true;
    render();
    expect(fixture.requests).toHaveLength(0);
  });

  it('waits for browser location during server rendering when no edge country is available', () => {
    fixture.source = 'live';
    fixture.query = 'currency=GBP';
    const html = render();
    expect(fixture.requests).toEqual([null]);
    expect(html).not.toContain('Check room rates');
    expect(html).not.toContain('name="nationality"');
    expect(html).not.toContain('/checkout?');
    expect(html).not.toContain('£110.00 total');
  });

  it('checks a direct stay for the detected country despite a different country in the old link', ({
    onTestFinished,
  }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2028-05-31T12:00:00Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    fixture.source = 'live';
    fixture.query = 'currency=GBP&nationality=GB';
    const html = render('PK');
    expect(html).toContain('Rates for Pakistan');
    expect(fixture.requests).toMatchObject([
      {
        hotelId: hotel.id,
        destination: hotel.id,
        currency: 'GBP',
        nationality: 'PK',
        checkIn: '2028-06-01',
        checkOut: '2028-06-02',
        rooms: [{ adults: 2, childrenAges: [] }],
      },
    ]);
    expect(html).not.toContain('name="nationality"');
    expect(html).toContain('£110.00 total');
  });
});
