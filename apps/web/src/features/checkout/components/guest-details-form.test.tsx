import type { BookingGuestInput } from '@hotel/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import { SitePreferencesProvider } from '@/providers/site-preferences-provider';

import { PassengerForm } from './guest-details-form';

const adult: BookingGuestInput = {
  roomIndex: 0,
  type: 'ADULT',
  firstName: 'Taylor',
  lastName: 'Example',
  title: 'Ms',
  leadGuest: false,
};

describe('hotel passenger form', () => {
  it('keeps the preview in English and places saved passengers under their own rooms', () => {
    const html = renderToStaticMarkup(
      <SitePreferencesProvider initialLocale="ar-SA">
        <PassengerForm
          preview
          onSubmit={vi.fn()}
          booking={{
            specialRequest: 'Quiet room',
            rooms: [
              { roomIndex: 0, name: 'Twin', adults: 2, childrenAges: [8] },
              { roomIndex: 1, name: 'Single', adults: 1, childrenAges: [] },
            ],
            guests: [
              { ...adult, roomIndex: 1 },
              { ...adult, type: 'CHILD', age: 8 },
              adult,
              { ...adult, leadGuest: true },
            ],
          }}
        />
      </SitePreferencesProvider>,
    );
    expect(html).toContain('lang="en-GB" dir="ltr"');
    const [first = '', second = ''] = html.split('id="room-heading-1"');
    expect(first).toContain('Adult 1 · Lead passenger');
    expect(first).toContain('id="contact-email"');
    expect(first).toContain('Special request for the hotel (optional)');
    expect(first).toContain('<option value="Quiet room" selected="">Quiet room</option>');
    expect(first).toContain('Keep card details');
    expect(first).toMatch(/Adult 2.*Child, age 8/);
    expect(second).toContain('Room 2');
    expect(second).toContain('Adult 1');
    expect(second).not.toContain('contact-email');
    expect(second).not.toContain('hotel-request');
    expect(second).not.toContain('Lead passenger');
  });
});
