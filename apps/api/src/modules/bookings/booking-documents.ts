import { type BookingResponse, formatMinorAmount } from '@hotel/contracts';

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );
}

export function bookingDocument(booking: BookingResponse, type: 'receipt' | 'voucher'): string {
  const staging = booking.supplierEnvironment === 'staging';
  const title = type === 'voucher' ? 'Hotel booking confirmation' : 'Payment receipt';
  const guidance = staging
    ? 'TBO staging test document. Valid only for testing. This document cannot be used for travel or as proof of customer payment.'
    : type === 'receipt'
      ? 'This receipt records your payment. Hotel confirmation is shown separately.'
      : 'Present this confirmation and the identification required by the hotel at check-in.';
  const formatMoney = (amount: number, currency: string = booking.price.currency) =>
    escapeHtml(formatMinorAmount(amount, currency, 'en-GB'));
  const penalties = (booking.cancellationPolicies ?? [])
    .map(
      (policy) =>
        `<li>From ${escapeHtml(policy.from)} (hotel local time)${policy.roomIndex === undefined ? '' : `, room ${policy.roomIndex + 1}`}: ${policy.chargeType === 'fixed' ? formatMoney(policy.amount, policy.currency) : `${policy.percentageBasisPoints / 100}%`} cancellation charge</li>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width"><title>${staging ? 'STAGING TEST · ' : ''}${title}</title><style>body{font:16px system-ui;color:#25241f;max-width:760px;margin:48px auto;padding:24px}h1{color:#006b91}dt{font-weight:700;margin-top:16px}dd{margin:4px 0}li{margin:8px 0}@media print{body{margin:0}}</style><h1>${staging ? 'STAGING TEST · ' : ''}${title}</h1>${staging ? '<p><strong>TBO staging · Test document only</strong></p>' : ''}<p>Best Holidays</p><h2>${escapeHtml(booking.hotel.name)}</h2><dl><dt>Booking reference</dt><dd>${escapeHtml(booking.id)}</dd><dt>Stay</dt><dd>${booking.checkIn} to ${booking.checkOut}</dd><dt>Booking status</dt><dd>${booking.supplierSettlementReview ? 'Hotel confirmed by TBO · Supplier billing review' : escapeHtml(booking.bookingStatus)}</dd><dt>Payment status</dt><dd>${escapeHtml(booking.paymentStatus)}</dd><dt>${staging ? 'Test total' : 'Total charged'}</dt><dd>${formatMoney(booking.price.totalAmount)}</dd>${booking.refundedAmount ? `<dt>Refund issued</dt><dd>${formatMoney(booking.refundedAmount)}</dd>` : ''}${booking.hotelConfirmationNumber ? `<dt>Hotel confirmation</dt><dd>${escapeHtml(booking.hotelConfirmationNumber)}</dd>` : ''}${booking.confirmationReference ? `<dt>Supplier confirmation</dt><dd>${escapeHtml(booking.confirmationReference)}</dd>` : ''}</dl>${booking.mealType ? `<p>Meal plan: ${escapeHtml(booking.mealType)}</p>` : ''}<h2>Guests and rooms</h2><ul>${booking.rooms.map((room) => `<li>${escapeHtml(room.name)} · ${room.adults} adults · ${room.childrenAges.length} children</li>`).join('')}</ul><ul>${booking.guests.map((guest) => `<li>${escapeHtml(guest.firstName + ' ' + guest.lastName)}</li>`).join('')}</ul>${
    booking.terms
      ? `<h2>Accepted conditions</h2><ul>${booking.terms.rateConditions.map((term) => `<li>${escapeHtml(term)}</li>`).join('')}${booking.terms.supplements
          .filter((s) => s.payment === 'at-property')
          .map(
            (s) =>
              `<li>Pay at property: ${escapeHtml(s.description)} — ${formatMoney(s.amount, s.currency)}</li>`,
          )
          .join('')}</ul>`
      : ''
  }${penalties ? `<h2>Cancellation conditions</h2><ul>${penalties}</ul><p>Contact us for the current cancellation charge before accepting cancellation.</p>` : ''}<p>${guidance}</p></html>`;
}
