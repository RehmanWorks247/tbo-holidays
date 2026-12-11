import assert from 'node:assert/strict';

import { expect } from '@playwright/test';

// Runs inside the authenticated checkout acceptance context. All inventory and
// payments use the isolated services provisioned by checkoutServices.
export async function verifyHolidayReview({ page, web, api, date, onStage, onEnquirySaved }) {
  onStage('signed-in flight and hotel selection');
  const criteria = new URLSearchParams({
    departureAirports: 'LHR',
    destination: '101',
    destinationLabel: 'Dubai',
    destinationCountryCode: 'AE',
    date: date(40),
    nights: '2',
    rooms: '1',
    dealNationality: 'GB',
  });
  await page.goto(web + '/holidays/100?' + criteria);
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  await expect(summary.getByText('Staging flight fare')).toBeVisible();
  await summary.getByRole('combobox', { name: 'Room and board' }).selectOption({ index: 1 });
  const checked = page.waitForResponse(
    (response) =>
      response.url() === api + '/holidays/review' && response.request().method() === 'POST',
  );
  await summary.getByRole('link', { name: 'Continue to review flight + hotel prices' }).click();
  onStage('both supplier prices and the package itinerary');
  const response = await checked;
  assert.equal(response.status(), 200);
  const { data: quote } = await response.json();
  assert.equal(quote.totalAmount, 25000);
  await expect(page.getByText('£250.00', { exact: true })).toBeVisible();
  await expect(page.getByText('Fixture city tax', { exact: false })).toBeVisible();
  const reviewUrl = page.url();
  onStage('private holiday shortlist');
  const privateSave = page.waitForResponse(
    (reply) =>
      reply.url() === api + '/users/me/saved-holidays' && reply.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: 'Save this holiday' }).click();
  const savedItinerary = await privateSave;
  assert.ok(savedItinerary.ok());
  const privateEntry = (await savedItinerary.json()).data;
  await page.getByRole('link', { name: 'View saved holidays' }).click();
  const card = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Fixture Courtyard' }) });
  await expect(card).toContainText('Requested room and board');
  await card.getByRole('link', { name: 'Open itinerary' }).click();
  await page.waitForURL((url) => url.pathname === '/account/saved-holidays/' + privateEntry.id);
  await page.reload();
  const restored = page.getByRole('region', { name: 'Itinerary review' });
  await expect(restored).toContainText('Courtyard double');
  for (const leg of privateEntry.plan.requestedFlights)
    await expect(restored).toContainText(leg.services.join(' → '));
  await restored.getByRole('button', { name: 'Save this holiday' }).click();
  await restored.getByRole('link', { name: 'View saved holidays' }).click();
  await expect(card).toHaveCount(1);
  await card.getByRole('button', { name: 'Remove from shortlist' }).click();
  await expect(page.getByText('Your shortlist is empty.', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'Package enquiries', exact: true }).click();
  await expect(page.getByText('You have no package enquiries yet.')).toBeVisible();
  await page.goto(reviewUrl);
  onStage('reviewing the package enquiry');
  const request = page.getByRole('link', { name: 'Request this holiday' });
  await request.click();
  await page.waitForURL(
    (url) => url.pathname === '/account/enquiries' && url.searchParams.has('plan'),
  );
  const draft = JSON.parse(new URL(page.url()).searchParams.get('plan'));
  assert.deepEqual(draft, privateEntry.plan);
  assert.deepEqual(draft.stops[0].requestedRoom, {
    names: quote.hotel.terms.roomNames,
    board: quote.hotel.mealType,
  });
  for (const [index, segments] of quote.flight.segments.entries()) {
    assert.deepEqual(draft.requestedFlights[index], {
      origin: segments[0].origin,
      destination: segments.at(-1).destination,
      departure: segments[0].departure,
      arrival: segments.at(-1).arrival,
      services: segments.map((segment) => segment.airline + ' ' + segment.flightNumber),
    });
  }
  onStage('saving the reviewed holiday to the traveller account');
  const sent = page.waitForResponse(
    (reply) =>
      reply.url() === api + '/users/me/holiday-enquiries' && reply.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  const saved = await sent;
  assert.ok(saved.ok());
  const enquiry = (await saved.json()).data;
  assert.deepEqual(enquiry.plan, draft);
  await page.getByText(/Awaiting reply/).waitFor();
  await page.reload();
  await page.getByText('Itinerary details').click();
  await expect(page.getByText('Requested room and board', { exact: false })).toContainText(
    quote.hotel.terms.roomNames[0],
  );
  for (const leg of draft.requestedFlights)
    await expect(page.getByText(leg.services[0], { exact: false })).toBeVisible();

  await onEnquirySaved(enquiry);

  onStage('incompatible return flight and recovery link');
  const other = await page.request.post(api + '/flights/search', {
    data: { ...quote.flight.criteria, returnDate: date(43) },
  });
  assert.ok(other.ok());
  const mismatch = new URL(reviewUrl);
  mismatch.searchParams.set('offerId', (await other.json()).data.offers[0].offerId);
  const rejected = page.waitForResponse(
    (reply) => reply.url() === api + '/holidays/review' && reply.request().method() === 'POST',
  );
  await page.goto(mismatch.href);
  const mismatchResponse = await rejected;
  assert.equal(mismatchResponse.status(), 409);
  assert.equal((await mismatchResponse.json()).code, 'HOLIDAY_ITINERARY_MISMATCH');
  onStage('displaying the mismatched return flight');
  await expect(
    page.getByRole('alert').filter({ hasText: 'Choose return flights that match' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Request this holiday' })).toHaveCount(0);
  onStage('returning from the error to the selected holiday');
  await page.getByRole('link', { name: 'Back to your holiday' }).click();
  await expect(page.getByRole('heading', { name: 'Your holiday' })).toBeVisible();

  onStage('expired combined price and refresh');
  const expiryPage = await page.context().newPage();
  try {
    await expiryPage.clock.install();
    const repriced = expiryPage.waitForResponse(
      (reply) =>
        reply.url() === api + '/holidays/review' &&
        reply.request().method() === 'POST' &&
        reply.ok(),
    );
    await expiryPage.goto(reviewUrl, { waitUntil: 'domcontentloaded' });
    const fresh = (await (await repriced).json()).data;
    await expiryPage.getByText('£250.00', { exact: true }).waitFor();
    const browserNow = await expiryPage.evaluate(() => Date.now());
    await expiryPage.clock.fastForward(
      Math.max(1, Date.parse(fresh.expiresAt) - browserNow + 1000),
    );
    await expect(expiryPage.getByText('This price has expired.')).toBeVisible();
    await expect(
      expiryPage.getByRole('button', { name: 'Recheck hotel and flight prices' }),
    ).toBeVisible();
  } finally {
    await expiryPage.close();
  }

  console.log(
    'PASS signed-in combined price, saved room and return flights, account reload, price expiry and mismatch recovery',
  );
}
