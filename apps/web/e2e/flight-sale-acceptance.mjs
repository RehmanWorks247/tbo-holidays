import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { expect } from '@playwright/test';

export async function verifyFlightSale({ page, web, api, date, services, onStage }) {
  onStage('standalone flight search and fare review');
  await page.goto(web);
  await page.locator('footer').getByRole('link', { name: 'Search flights', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/flights');
  const search = page.getByRole('form', { name: 'Search flights' });
  await search.getByRole('combobox', { name: 'From', exact: true }).fill('LHR');
  await search.getByRole('combobox', { name: 'To', exact: true }).fill('EDI');
  await search.getByLabel('Depart', { exact: true }).fill(date(30));
  const searching = page.waitForResponse(
    (response) =>
      response.url().split('?')[0] === api + '/flights/search' &&
      response.request().method() === 'POST',
  );
  await search.getByRole('button', { name: 'Search flights' }).click();
  const searchResponse = await searching;
  assert.equal(searchResponse.status(), 200);
  const searchData = (await searchResponse.json()).data;
  assert.equal(searchData.offers[0].price.currency, 'GBP');
  assert.equal(searchData.offers[0].price.totalAmount, 13000);
  const results = page.getByRole('region', { name: 'Flight results' });
  await expect(results).toContainText('£130.00');
  await results.getByRole('link', { name: 'Review fare' }).click();
  await page.getByRole('button', { name: 'Check fare and availability' }).click();
  await expect(page.getByText('Fixture fare is non-refundable.')).toBeVisible();
  await page.getByRole('combobox', { name: /^Meal/ }).selectOption({ label: 'Vegetarian meal' });
  const recheck = page.waitForResponse(
    (response) =>
      response.url() === api + '/flights/recheck' && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Update fare with selected services' }).click();
  const response = await recheck;
  assert.equal(response.status(), 201);
  const { data: quote } = await response.json();
  assert.equal(quote.bookingAvailable, true);
  assert.equal(quote.price.totalAmount, 13000);
  assert.ok(
    quote.services.some(
      (service) =>
        service.description === 'Vegetarian meal' && service.selectedPassengers.includes(0),
    ),
  );

  onStage('flight passenger details and payment');
  const form = page.getByRole('form', { name: 'Flight booking details' });
  const email = 'flight-traveller@example.test';
  await form.getByRole('combobox', { name: /^Title\b/ }).selectOption('Ms');
  await form.getByLabel('Gender on document').selectOption('female');
  for (const [label, value] of [
    ['Given names', 'Test'],
    ['Surname', 'Traveller'],
    ['Date of birth', '1992-10-10'],
    ['Nationality (2-letter code)', 'GB'],
    ['Email', email],
    ['Dialling code', '+44'],
    ['Telephone (national number)', '7700900000'],
    ['Street address', '1 Test Way'],
    ['City', 'London'],
    ['Country name', 'United Kingdom'],
    ['Country code', 'GB'],
  ])
    await form.getByLabel(label, { exact: true }).fill(value);
  await form.getByRole('checkbox', { name: /I accept the displayed itinerary/ }).check();
  await form.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(page.getByRole('heading', { name: 'Awaiting payment' })).toBeVisible();
  const bookingUrl = new URL(page.url());
  const bookingId = bookingUrl.pathname.split('/').at(-1);
  assert.equal(bookingUrl.pathname, '/account/flights/' + bookingId);
  await page.getByRole('button', { name: 'Continue to secure payment' }).click();
  await expect(page.getByRole('heading', { name: 'Simulated hosted checkout' })).toBeVisible();
  await page.getByRole('button', { name: 'Pay test £130.00' }).click();
  await expect(page).toHaveURL(bookingUrl.href + '?payment=returned');
  onStage('flight ticket issuance and receipt in the test inbox');
  await expect(page.getByRole('heading', { name: 'Ticketed' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Payment status · succeeded')).toBeVisible();
  const pnr = await page.getByText('Airline booking reference').locator('strong').innerText();
  await services.checkFlightEmail(bookingId, 'flight-receipt', email, 'GBP 130.00');
  const ticketLink = await services.checkFlightEmail(
    bookingId,
    'flight-ticket',
    email,
    'GBP 130.00',
  );
  assert.equal(ticketLink, bookingUrl.href);
  await page.goto(ticketLink);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download flight ticket' }).click();
  const ticket = await downloading;
  assert.equal(ticket.suggestedFilename(), 'ticket-' + bookingId + '.html');
  const content = await readFile(await ticket.path(), 'utf8');
  assert.ok(content.includes('PNR ' + pnr));
  assert.ok(content.includes('Test Traveller · 0011234567890'));
  const evidence = new URL('../../../test-results/booking-acceptance/', import.meta.url);
  await mkdir(evidence, { recursive: true });
  await ticket.saveAs(fileURLToPath(new URL('flight-ticket.html', evidence)));
  await page.getByRole('link', { name: 'Back to my flights' }).click();
  const trip = page.getByRole('article').filter({
    has: page.locator('a[href="' + bookingUrl.pathname + '"]'),
  });
  await expect(trip.getByRole('heading', { name: 'LHR → EDI' })).toBeVisible();
  await expect(trip).toContainText('Ticketed');
  onStage('capturing the ticketed flight in the traveller account');
  await trip.screenshot({
    animations: 'disabled',
    path: fileURLToPath(new URL('ticketed-flight.png', evidence)),
  });
  console.log(
    'PASS standalone £130 flight, selected meal, verified test payment, ticket download and two flight emails',
  );
}
