import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

import {
  apiResponseSchema,
  formatMinorAmount,
  hotelSearchResponseSchema,
  hotelSearchSuggestionsResponseSchema,
  paymentMethodsResponseSchema,
  quoteResponseSchema,
} from '@hotel/contracts';
import { chromium, expect } from '@playwright/test';

import { createDevelopmentIdentity, localOrigin } from './clerk-development.mjs';

export async function reviewStagingRoom(page, identity) {
  const web = localOrigin(process.env.E2E_WEB_URL || 'http://localhost:3116');
  const api = localOrigin(process.env.E2E_API_ORIGIN || 'http://localhost:4116') + '/api/v1';
  const hotelName = process.env.E2E_TBO_HOTEL_NAME;
  assert(hotelName, 'An exact imported hotel name is required.');
  const suggestionsUrl = new URL(api + '/hotels/suggestions');
  suggestionsUrl.searchParams.set('query', hotelName);
  const suggestionsResponse = await page.request.get(suggestionsUrl.href);
  assert.equal(suggestionsResponse.status(), 200);
  const hits = apiResponseSchema(hotelSearchSuggestionsResponseSchema).parse(
    await suggestionsResponse.json(),
  ).data;
  assert.equal(hits.source, 'live');
  const matches = hits.suggestions.filter(
    (item) =>
      item.type === 'hotel' &&
      item.name === hotelName &&
      (!process.env.E2E_TBO_HOTEL_CITY || item.destinationName === process.env.E2E_TBO_HOTEL_CITY),
  );
  assert.equal(matches.length, 1, 'Select one unique property in the staging catalogue.');
  const hotel = matches[0];
  const date = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const checkIn = process.env.E2E_TBO_CHECK_IN || date(30);
  const checkOut = process.env.E2E_TBO_CHECK_OUT || date(32);
  const rooms = [{ adults: 2, childrenAges: [] }];
  const params = new URLSearchParams({
    destination: hotel.destinationId,
    hotelId: hotel.id,
    checkIn,
    checkOut,
    currency: process.env.E2E_TBO_HOTEL_CURRENCY || 'GBP',
    rooms: JSON.stringify(rooms),
  });
  const searching = page.waitForResponse(
    (response) => {
      const url = new URL(response.url());
      return (
        url.origin + url.pathname === api + '/hotels/search' &&
        url.searchParams.get('checkIn') === checkIn &&
        url.searchParams.get('checkOut') === checkOut &&
        url.searchParams.get('hotelId') === hotel.id
      );
    },
    { timeout: 100_000 },
  );
  await page.goto(web + '/hotels/' + encodeURIComponent(hotel.id) + '?' + params, {
    waitUntil: 'domcontentloaded',
  });
  const response = await searching;
  assert.equal(
    response.status(),
    200,
    'Check the account currency and hotel availability for the requested stay.',
  );
  const available = apiResponseSchema(hotelSearchResponseSchema).parse(await response.json()).data;
  assert.equal(available.metadata?.source, 'live');
  const rates = available.hotels.find((row) => row.hotel.id === hotel.id)?.rates ?? [];
  const refundable = rates.filter((item) => item.refundable);
  assert(
    refundable.length,
    'This test needs a refundable room for the requested property and dates.',
  );
  await expect(page.getByRole('note').filter({ hasText: /TBO staging/ })).toContainText(
    'Any booking confirmation is for testing only',
  );
  const options = page.getByRole('region', { name: 'Choose room and board basis' });
  const links = options.getByRole('link', { name: /^Continue with / });
  await links.first().waitFor();
  let rate;
  let selected;
  while (!selected) {
    for (const link of await links.all()) {
      const id = new URL(await link.getAttribute('href'), web).searchParams.get('rateId');
      rate = refundable.find((item) => item.rateId === id);
      if (rate) {
        selected = link;
        break;
      }
    }
    if (!selected) {
      const more = options.getByRole('button', { name: 'Show more', exact: true });
      assert(await more.isVisible(), 'No displayed room matches the refundable live offers.');
      const previous = await links.count();
      await more.click();
      await expect(links).not.toHaveCount(previous);
    }
  }
  await selected.click();
  await page.waitForURL((url) => url.origin === web && url.pathname === '/sign-in');
  const redirect = new URL(new URL(page.url()).searchParams.get('redirect_url'), web);
  assert.equal(redirect.searchParams.get('rateId'), rate.rateId);
  const [checked] = await Promise.all([
    page.waitForResponse(
      (r) => r.url() === api + '/hotels/recheck' && r.request().method() === 'POST',
      { timeout: 120000 },
    ),
    identity.registerFromSignIn(page, '/checkout'),
  ]);
  const returned = new URL(page.url());
  assert.equal(returned.searchParams.get('rateId'), rate.rateId);
  assert.equal(checked.status(), 201);
  assert.equal(checked.request().postDataJSON().rateId, rate.rateId);
  const quote = apiResponseSchema(quoteResponseSchema).parse(await checked.json()).data;
  assert.equal(quote.hotel.id, hotel.id);
  assert.equal(quote.checkIn, checkIn);
  assert.equal(quote.checkOut, checkOut);
  assert.deepEqual(quote.rooms, rooms);
  assert.equal(quote.price.currency, rate.price.currency);
  assert.equal(quote.refundable, true);
  assert(quote.terms?.roomNames.includes(rate.roomName));
  const total = formatMinorAmount(quote.price.totalAmount, quote.price.currency, 'en-GB');
  await expect(
    page
      .getByRole('region', { name: 'Booking conditions' })
      .getByText(rate.roomName, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(total, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept price and continue' })).toBeDisabled();
  console.log(
    `PASS genuine Clerk sign-in, selected refundable room and TBO price recheck: ${hotel.name}, ${rate.roomName}, ${checkIn} to ${checkOut}, ${total} total for two adults.`,
  );
  return { api, web, quote };
}

export async function reviewStagingPayment(page, api, quote, openStripe = false) {
  const methodsResponse = page.waitForResponse(
    (response) =>
      response.url().startsWith(api + '/payments/methods/') &&
      response.request().method() === 'GET',
  );
  await page.getByRole('checkbox', { name: /I have reviewed/ }).check();
  await page.getByRole('button', { name: 'Accept price and continue' }).click();
  const form = page.getByRole('form', { name: 'Guest details' });
  const response = await methodsResponse;
  assert.equal(response.status(), 200);
  const methods = apiResponseSchema(paymentMethodsResponseSchema).parse(await response.json()).data;
  if (openStripe) {
    assert.equal(methods.provider, 'stripe');
    assert.equal(methods.checkoutAvailable, true, 'The staging Stripe gateway must be ready.');
  }
  if (!methods.checkoutAvailable)
    await expect(page.getByText('Online payment is not available yet')).toBeVisible();
  await form.getByLabel('Email address').fill('hotel-review@example.test');
  await form.getByLabel('Contact number').fill('+447700900123');
  for (const [index, name] of ['Taylor', 'Alex'].entries()) {
    await form.getByLabel('First name').nth(index).fill(name);
    await form.getByLabel('Surname').nth(index).fill('Traveller');
  }
  await form.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose a payment option' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Pay in full' })).toBeChecked();
  await expect(page.getByRole('button', { name: /PayPal/i })).toBeDisabled();
  const total = formatMinorAmount(quote.price.totalAmount, quote.price.currency, 'en-GB');
  const pay = page.getByRole('button', { name: 'Pay ' + total + ' today', exact: true });
  if (methods.checkoutAvailable) {
    await expect(pay).toBeEnabled();
    console.log('PASS passenger details saved and hosted payment available.');
    if (openStripe) {
      const issued = page.waitForResponse(
        (r) => r.url() === api + '/payments/checkout' && r.request().method() === 'POST',
      );
      await pay.click();
      const result = await issued;
      assert.equal(result.status(), 201);
      await page.waitForURL(
        (url) =>
          url.origin === 'https://checkout.stripe.com' &&
          /\/pay\/cs_test_[A-Za-z0-9]+$/.test(url.pathname),
        { waitUntil: 'domcontentloaded' },
      );
      await expect(page.getByText(/sandbox|test mode|test environment/i).first()).toBeVisible({
        timeout: 35000,
      });
      await expect(page.getByText(total, { exact: false }).first()).toBeVisible();
      console.log(
        'PASS Stripe-hosted test checkout displays the accepted TBO total ' + total + '.',
      );
    }
  } else {
    await expect(page.getByText('Online payment is not available yet')).toBeVisible();
    await expect(pay).toBeDisabled();
    console.log(
      'PASS passenger details saved. The staging API reports hosted payment unavailable and checkout prevents payment.',
    );
  }
}

async function run() {
  const browser = await chromium.launch();
  let identity;
  try {
    const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/London' });
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    identity = await createDevelopmentIdentity(context);
    const { api, quote } = await reviewStagingRoom(page, identity);
    const openStripe = process.argv.includes('--stripe-checkout');
    if (openStripe || process.argv.includes('--passengers'))
      await reviewStagingPayment(page, api, quote, openStripe);
  } finally {
    try {
      await identity?.remove();
    } finally {
      await browser.close();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run().catch((error) => {
    // Browser errors can contain private return URLs, form data and rate references.
    const line = error.stack?.match(/(?:staging-room-review|clerk-development)\.mjs:\d+/)?.[0];
    console.error(
      'Staging room review failed (' + error.name + ', ' + (line ?? 'unknown step') + ').',
    );
    process.exitCode = 1;
  });
