import type { HotelDestinationsResponse } from '@hotel/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TravelHelp } from '@/features/booking/components/travel-help';
import { parseHotelSearch } from '@/features/hotel-search/utils/search-params';

import { DestinationDirectory } from './destination-directory';

const state = vi.hoisted(() => ({
  data: { source: 'live', destinations: [] } as HotelDestinationsResponse,
}));
vi.mock('@/features/hotel-search/queries/use-hotel-destinations', () => ({
  useHotelDestinations: () => ({ data: state.data, isPending: false, error: null }),
}));
vi.mock('./hotel-search-form', () => ({
  HotelSearchForm: () => <form aria-label="Search all destinations" />,
}));
vi.mock('@/providers/site-preferences-provider', () => ({
  useSitePreferences: () => ({ currency: 'GBP' }),
}));
const render = () => renderToStaticMarkup(<DestinationDirectory />);

beforeEach(() => {
  state.data = { source: 'live', destinations: [] };
});
describe('destination and help entry points', () => {
  it('follows a directory destination into hotel browsing with its exact backend ID and preferred currency', () => {
    state.data.destinations = [{ id: '115936', name: 'Dubai', countryCode: 'AE' }];
    const html = render();
    const href = html.match(/href="(\/hotels\?[^"]+)"/)![1]!.replaceAll('&amp;', '&');
    expect(parseHotelSearch(new URL(href, 'https://hotel.test').searchParams, 'mock')).toEqual({
      destination: '115936',
      currency: 'GBP',
    });
    expect(html).toContain('Dubai');
    expect(html).not.toContain('/preview/');
    expect(html).not.toContain('checkIn=');
  });
  it('shows an honest empty directory without editorial inventory or fabricated availability', () => {
    const html = render();
    expect(html).toContain('No destinations to display');
    expect(html).not.toContain('being prepared');
    expect(html).not.toContain('Dubai');
    expect(html).not.toContain('/preview/');
    expect(html).toContain('href="/hotels"');
  });
  it('labels mock destinations and links help to real customer routes', () => {
    state.data.source = 'mock';
    expect(render()).toContain('Sample destinations');
    const help = renderToStaticMarkup(<TravelHelp />);
    expect(help).toContain('href="/hotels"');
    expect(help).toContain('href="/bookings"');
    expect(help).toContain('href="/favorites"');
    expect(help).toContain('Payment and hotel confirmation are separate');
  });
});
