import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { BookingTerms } from './booking-terms';

const terms = {
  roomNames: ['Family suite'],
  amenities: [],
  promotions: [],
  rateConditions: ['Passport required at check-in'],
  supplements: [
    {
      payment: 'at-property' as const,
      description: 'Mandatory city tax',
      amount: 2500,
      currency: 'EUR',
      roomIndex: 0,
    },
  ],
};
describe('customer rate conditions', () => {
  it('discloses mandatory property charges separately and keeps property-local cancellation deadlines', () => {
    const html = renderToStaticMarkup(
      <BookingTerms
        terms={terms}
        refundable
        locale="en-GB"
        policies={[
          {
            from: '2030-06-10T14:00:00',
            timeBasis: 'property-local',
            chargeType: 'fixed',
            amount: 10000,
            currency: 'EUR',
            roomIndex: 0,
          },
        ]}
      />,
    );
    expect(html).toContain('Pay at the property');
    expect(html).toContain('Mandatory city tax');
    expect(html).toContain('€25.00');
    expect(html).toContain('14:00');
    expect(html).toContain('property’s local time');
    expect(html).toContain('€100.00');
    expect(html).toContain('Room 1');
  });
  it('escapes supplier condition text instead of inserting executable HTML', () => {
    const html = renderToStaticMarkup(
      <BookingTerms
        terms={{ ...terms, rateConditions: ['<script>alert(1)</script>'] }}
        locale="en-GB"
      />,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
