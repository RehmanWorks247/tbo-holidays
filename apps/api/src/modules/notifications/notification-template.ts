import {
  cancellationPolicySchema,
  formatMinorAmount,
  hotelRateTermsSchema,
} from '@hotel/contracts';
import { z } from 'zod';

export type NotificationKind = 'confirmation' | 'payment-receipt' | 'refund' | 'cancellation';
const policySchema = z.object({
  refundable: z.boolean(),
  mealType: z.string().optional(),
  cancellationPolicies: z.array(cancellationPolicySchema),
  terms: hotelRateTermsSchema.optional(),
});

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
}

export function bookingEmail(input: {
  kind: NotificationKind;
  bookingId: string;
  staging?: boolean;
  hotelName: string;
  checkIn: string;
  checkOut: string;
  currency: string;
  amount: number;
  confirmationNumber?: string | null;
  roomNames: string[];
  policySnapshot: unknown;
  webOrigin: string;
}): { subject: string; html: string; text: string } {
  const headings: Record<NotificationKind, string> = {
    confirmation: 'Your hotel booking is confirmed',
    'payment-receipt': 'Your hotel payment receipt',
    refund: 'Your hotel refund has completed',
    cancellation: 'Your hotel booking is cancelled',
  };
  const heading = headings[input.kind];
  const money = (amount: number, currency: string) =>
    formatMinorAmount(amount, currency, 'en-GB', 'code');
  const amount = money(input.amount, input.currency);
  const lines = [
    heading,
    'Best Holidays',
    ...(input.staging ? ['Supplier test booking'] : []),
    `Booking reference: ${input.bookingId}`,
    `Hotel: ${input.hotelName}`,
    `Stay: ${input.checkIn} to ${input.checkOut}`,
    ...input.roomNames.map((name, index) => `Room ${index + 1}: ${name}`),
    `${input.kind === 'refund' ? 'Refund amount' : 'Booking total'}: ${amount}`,
  ];
  if (input.kind === 'payment-receipt')
    lines.push(
      'Payment received. A separate hotel confirmation follows once the supplier confirms your reservation.',
    );
  if (input.kind === 'confirmation' && input.confirmationNumber)
    lines.push(`Confirmation number: ${input.confirmationNumber}`);
  if (input.kind === 'cancellation')
    lines.push('Any refund is processed separately and will have its own confirmation.');
  if (input.kind === 'refund')
    lines.push(
      'Your payment provider has confirmed this refund. The time it appears in your account depends on your payment method.',
    );
  if (input.kind === 'confirmation') {
    const policy = policySchema.parse(input.policySnapshot);
    if (policy.mealType) lines.push(`Meal plan: ${policy.mealType}`);
    lines.push(
      policy.refundable
        ? 'Cancellation is subject to the accepted terms below.'
        : 'This rate is non-refundable, subject to the accepted supplier terms.',
    );
    for (const item of policy.cancellationPolicies)
      lines.push(
        `Cancellation from ${item.from.replace('T', ' ')} (hotel local time)${item.roomIndex === undefined ? '' : `, room ${item.roomIndex + 1}`}: ${item.chargeType === 'fixed' ? money(item.amount, item.currency) : `${item.percentageBasisPoints / 100}%`}.`,
      );
    if (policy.terms?.inclusion) lines.push(policy.terms.inclusion);
    lines.push(...(policy.terms?.rateConditions ?? []));
    for (const item of policy.terms?.supplements ?? [])
      lines.push(
        `${item.description}${item.roomIndex === undefined ? '' : ` (room ${item.roomIndex + 1})`}: ${money(item.amount, item.currency)} (${item.payment === 'at-property' ? 'pay at the property' : 'included'}).`,
      );
  }
  const url = `${input.webOrigin}/booking/${input.bookingId}`;
  return {
    subject: input.staging ? 'Staging · ' + heading : heading,
    text: `${lines.join('\n')}\nView your booking: ${url}`,
    html: `<!doctype html><html><body>${lines.map((line, index) => (index === 0 ? `<h1>${escapeHtml(line)}</h1>` : `<p>${escapeHtml(line)}</p>`)).join('')}<p><a href="${escapeHtml(url)}">View your booking</a></p></body></html>`,
  };
}
