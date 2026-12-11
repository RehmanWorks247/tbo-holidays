import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { AdminOperations } from '@/features/account/components/admin-operations';
import { FlightTrip } from '@/features/flights/flight-trips';
import { SitePreferencesProvider } from '@/providers/site-preferences-provider';

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ userId: 'user', getToken: vi.fn() }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

const bookingId = 'b16617a6-b718-49cf-bf98-fbba69da43a4';
const request = {
  id: 'a3f40527-b8ce-4a11-873b-4469551679e4',
  bookingId,
  product: 'flight',
  category: 'assistance',
  message: 'Can you help with baggage?',
  createdAt: '2030-01-01T12:00:00Z',
  reply: 'Your bag allowance is listed on the itinerary.',
  answeredAt: '2030-01-02T12:00:00Z',
};
function render(client: QueryClient, element: ReactElement) {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SitePreferencesProvider initialLocale="en-GB">{element}</SitePreferencesProvider>
    </QueryClientProvider>,
  );
}
describe('servicing a booking', () => {
  it('shows an existing request and the travel team reply on its flight trip', () => {
    const client = new QueryClient();
    client.setQueryData(['flight-booking', 'user', bookingId], {
      id: bookingId,
      status: 'CANCELLED',
      paymentStatus: 'REFUNDED',
      refunds: [],
      quote: {
        criteria: { origin: 'LHR', destination: 'DXB' },
        environment: 'staging',
        segments: [],
        services: [],
        fareRules: [],
        price: { totalAmount: 13000, currency: 'GBP' },
      },
    });
    client.setQueryData(['booking-requests', 'user', 'flight', bookingId, 1], {
      items: [request],
      total: 1,
      page: 1,
    });
    const html = render(client, <FlightTrip id={bookingId} />);
    expect(html).toContain('Send request');
    expect(html).toContain(request.reply);
    expect(html).not.toContain('Reply to the traveller');
  });
  it('shows pending requests with their booking reference and a reply form in the staff dashboard', () => {
    const client = new QueryClient();
    client.setQueryData(['account', 'user'], { role: 'ADMIN' });
    client.setQueryData(['booking-requests', 'user', 'admin', undefined, 1], {
      items: [{ ...request, reply: null, answeredAt: null }],
      total: 1,
      page: 1,
    });
    const html = render(client, <AdminOperations />);
    expect(html).toContain('Booking requests awaiting reply');
    expect(html).toContain(request.message);
    expect(html).toContain(bookingId);
    expect(html).toContain('Reply to the traveller');
  });
});
