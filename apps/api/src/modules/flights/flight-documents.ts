import {
  type FlightBookingResponse,
  type FlightTraveller,
  formatMinorAmount,
} from '@hotel/contracts';
import { z } from 'zod';

import { escapeHtml } from '../bookings/booking-documents';

const ticketList = z
  .array(
    z.object({
      passengerIndex: z.number().int().min(0).max(8),
      number: z.string().regex(/^(?:[0-9]{3}-)?[0-9]{8,16}$/),
    }),
  )
  .min(1)
  .max(9);

export function verifiedTickets(value: unknown, count: number) {
  const parsed = ticketList.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.length !== count ||
    new Set(parsed.data.map((t) => t.number.replace('-', ''))).size !== count ||
    new Set(parsed.data.map((t) => t.passengerIndex)).size !== count ||
    parsed.data.some((t) => t.passengerIndex >= count)
  )
    return null;
  return parsed.data;
}

export function flightDocument(
  booking: FlightBookingResponse,
  tickets: { passengerIndex: number; number: string }[] | null,
  passengers: FlightTraveller[],
) {
  const title = tickets ? 'Flight ticket confirmation' : 'Flight payment receipt';
  const total = formatMinorAmount(
    booking.quote.price.totalAmount,
    booking.quote.price.currency,
    'en-GB',
    'code',
  );
  const legs = booking.quote.segments
    .map((leg) =>
      leg
        .map(
          (s) =>
            `<li>${escapeHtml(s.airline)} ${escapeHtml(s.flightNumber)} · ${escapeHtml(s.origin)} ${escapeHtml(s.departure)} to ${escapeHtml(s.destination)} ${escapeHtml(s.arrival)}</li>`,
        )
        .join(''),
    )
    .join('');
  const records = tickets
    ?.map(
      (t) =>
        `<li>${escapeHtml(passengers[t.passengerIndex]!.firstName)} ${escapeHtml(passengers[t.passengerIndex]!.lastName)} · ${escapeHtml(t.number)}</li>`,
    )
    .join('');
  const refunded = formatMinorAmount(
    booking.refundedAmount,
    booking.quote.price.currency,
    'en-GB',
    'code',
  );
  const staging = booking.quote.environment === 'staging';
  const notice = staging
    ? '<p><strong>TBO Air staging test document · For testing only</strong></p>'
    : '';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex"><title>${staging ? 'Staging · ' : ''}${title}</title><body><h1>${title}</h1>${notice}<p>Flight booking ${escapeHtml(booking.id)}</p><p>${staging ? 'Test charge' : 'Amount paid'} ${escapeHtml(total)} · ${escapeHtml(booking.paymentStatus)}</p>${booking.refundedAmount ? `<p>Refunded ${escapeHtml(refunded)}</p>` : ''}<h2>Itinerary</h2><ol>${legs}</ol>${tickets ? `<p>PNR ${escapeHtml(booking.pnr ?? '')}</p><h2>Passenger tickets</h2><ul>${records}</ul>` : ''}</body></html>`;
}
