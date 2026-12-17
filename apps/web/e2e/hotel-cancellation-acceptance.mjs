import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import { localOrigin } from './clerk-development.mjs';

async function submit(page, url, button) {
  const [response] = await Promise.all([
    page.waitForResponse((reply) => reply.url() === url && reply.request().method() === 'POST'),
    button.click(),
  ]);
  assert.equal(response.status(), 201);
  return (await response.json()).data;
}

export async function verifyHotelCancellation({ page, operator, web, api, ref, evidence }) {
  const bookingUrl = localOrigin(web) + '/booking/' + encodeURIComponent(ref);
  const cancelUrl = api + '/bookings/' + ref + '/cancel';
  assert.equal(api, localOrigin(new URL(api).origin) + '/api/v1');
  await page.goto(bookingUrl);
  await expect(page.getByText(/TBO staging test booking\./)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Fixture Courtyard', exact: true })).toBeVisible();
  const voucher = page.getByRole('button', { name: 'Download hotel voucher' });
  await expect(voucher).toBeVisible();
  await page.getByRole('button', { name: 'Request cancellation', exact: true }).click();
  const requested = await submit(
    page,
    cancelUrl,
    page.getByRole('button', { name: 'Confirm cancellation request', exact: true }),
  );
  assert.equal(requested.bookingStatus, 'BOOKING_CONFIRMED');
  assert.equal(requested.cancellation.status, 'requested');

  await operator.goto(web + '/admin/bookings');
  const request = operator.locator('section').filter({ hasText: 'Booking ' + ref + ' ·' });
  await request.getByLabel('Cancellation charge (GBP, minor units)').fill('2000');
  await request.getByLabel('Verified supplier quote reference').fill('fixture-penalty');
  await request.getByRole('checkbox', { name: /I verified this penalty/ }).check();
  const quote = await submit(
    operator,
    api + '/admin/bookings/' + ref + '/cancellation-quote',
    request.getByRole('button', { name: 'Offer quote to customer' }),
  );
  assert.equal(quote.quoted, true);

  await page.bringToFront();
  await page.reload();
  const review = page
    .getByRole('heading', { name: 'Review your cancellation quote' })
    .locator('..');
  await expect(review).toContainText('£20.00');
  await expect(page.getByText('Refund amount: £100.00', { exact: true })).toBeVisible();
  await expect(voucher).toBeVisible();
  const accept = review.getByRole('button', { name: 'Accept charge and request cancellation' });
  await expect(accept).toBeDisabled();
  await review.getByRole('checkbox', { name: /I accept this cancellation charge/ }).check();
  const accepted = await submit(page, cancelUrl, accept);
  assert.equal(accepted.cancellation.penaltyAmount, 2000);
  assert.equal(accepted.cancellation.refundAmount, 10000);

  await expect(page.getByText('Booking cancelled', { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect(voucher).toHaveCount(0);
  const refunds = page.getByRole('heading', { name: 'Refund history' }).locator('..');
  await expect(refunds).toContainText('Total refunded: £100.00', { timeout: 60_000 });
  await expect(refunds.getByText('Refund issued', { exact: true })).toBeVisible();
  await refunds.screenshot({ path: join(evidence, 'hotel-refund.png'), animations: 'disabled' });

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download payment receipt' }).click();
  const receipt = await downloading;
  assert.equal(receipt.suggestedFilename(), 'receipt-' + ref + '.html');
  const html = await readFile(await receipt.path(), 'utf8');
  for (const detail of ['Payment receipt', ref, 'BOOKING_CANCELLED', 'REFUNDED', '£120.00'])
    assert.ok(html.includes(detail), 'Missing cancellation receipt detail');
  assert.ok(html.includes('<dt>Refund issued</dt><dd>£100.00</dd>'), 'Missing refund on receipt');
  console.log('PASS reviewed hotel cancellation, voucher withdrawal and £100.00 refund receipt');
}
