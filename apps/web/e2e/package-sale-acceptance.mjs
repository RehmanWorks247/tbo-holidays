import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect } from '@playwright/test';

import { createDevelopmentIdentity } from './clerk-development.mjs';

async function submit(page, url, button) {
  const response = page.waitForResponse(
    (reply) => reply.url() === url && reply.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: button, exact: true }).click();
  const reply = await response;
  assert.equal(reply.status(), 200);
  return (await reply.json()).data;
}

export async function verifyPackageSale({
  browser,
  page,
  services,
  enquiry,
  clerkId,
  customerEmail,
  cleanups,
  onStage,
}) {
  const { web, api } = services;
  const quoteReference = 'BROWSER-PRIVATE-QUOTE';
  const confirmationReference = 'BROWSER-PRIVATE-CONFIRMATION';
  const travellerReference = 'TRIP-EXAMPLE-250';
  const settlementReference = 'BROWSER-PRIVATE-SETTLEMENT';
  const privateReferences = [quoteReference, confirmationReference, settlementReference];
  const contactEmail = 'package-traveller@example.test';
  onStage('genuine development staff sign-in and isolated admin role');
  const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/London' });
  cleanups.push(() => context.close());
  const staff = await createDevelopmentIdentity(context);
  cleanups.push(() => staff.remove());
  const operator = await context.newPage();
  operator.setDefaultTimeout(45_000);
  await operator.goto(web + '/account');
  await operator.waitForURL((url) => url.pathname === '/sign-in');
  await staff.registerFromSignIn(operator, '/account');
  await operator.locator('#profile-first').waitFor();
  const adminClerkId = await staff.findClerkId();
  assert.ok(adminClerkId && adminClerkId !== clerkId);
  await services.provisionOperator(adminClerkId);

  onStage('staff quoting the requested package and disclosing supplier terms');
  await operator.goto(web + '/admin/packages');
  await expect(operator.getByText('Enquiry ' + enquiry.id)).toBeVisible();
  await operator.getByText('Prepare a TBO package offer', { exact: true }).click();
  await operator.getByLabel('Private TBO quote reference').fill(quoteReference);
  const currency = operator.getByLabel('Quote currency');
  await expect(currency).toHaveValue('');
  assert.equal(await currency.evaluate((select) => select.validity.valueMissing), true);
  await currency.selectOption('GBP');
  await operator.getByLabel('Supplier net price for the group').fill('215.00');
  await operator.getByLabel('Agency markup for the group').fill('35.00');
  await operator.getByLabel('Flight coverage').selectOption('included');
  const { plan } = enquiry;
  const stop = plan.stops[0];
  const flights = plan.requestedFlights.map(
    (leg) =>
      `${leg.services.join(', ')} ${leg.origin} to ${leg.destination}, ${leg.departure} to ${leg.arrival}`,
  );
  const inclusions = `${stop.nights} nights from ${plan.departure} for two adults at ${stop.hotelName}. ${stop.requestedRoom.names.join(', ')}, ${stop.requestedRoom.board}. ${flights.join('. ')}. One cabin bag per traveller.`;
  await operator.getByLabel('Included in this package').fill(inclusions);
  await operator
    .getByLabel('Exclusions and local charges')
    .fill('Local city tax payable at the hotel.');
  await operator
    .getByLabel('Cancellation terms')
    .fill('The test supplier must confirm the settlement before a refund.');
  const expires = await operator.evaluate(() => {
    const date = new Date(Date.now() + 12 * 3_600_000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  await operator.getByLabel('Offer expiry in your local time').fill(expires);
  await operator.getByRole('checkbox', { name: /I checked the complete package/ }).check();
  const offer = await submit(
    operator,
    api + '/admin/package-offers/' + enquiry.id + '/quote',
    'Publish package offer',
  );
  assert.equal(offer.totalAmount, 25000);
  assert.equal(offer.supplierReference, quoteReference);
  assert.equal(offer.status, 'offered');
  onStage('new quote notification to the verified traveller');
  await services.checkPackageEmail(
    offer.id,
    'package-offer',
    customerEmail,
    undefined,
    privateReferences,
  );
  onStage('traveller checking the published offer and requesting a reservation');
  await page
    .getByRole('navigation', { name: 'Your account' })
    .getByRole('link', { name: 'Package offers' })
    .click();
  const detailApi = api + '/users/me/package-offers/' + offer.id;
  const opened = page.waitForResponse((reply) => reply.url() === detailApi && reply.ok());
  await page.getByRole('link', { name: 'View package offer' }).click();
  const publicOffer = (await (await opened).json()).data.offer;
  assert.equal(publicOffer.totalAmount, 25000);
  for (const field of [
    'supplierReference',
    'confirmationReference',
    'supplierAccountId',
    'netAmount',
    'markupAmount',
  ])
    assert.equal(Object.hasOwn(publicOffer, field), false);
  await expect(page.getByText('Test package offer')).toBeVisible();
  await expect(page.getByText(inclusions, { exact: true })).toBeVisible();
  await expect(page.getByText('Local city tax payable at the hotel.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Request booking' })).toBeDisabled();
  await page.getByLabel('Email for booking updates').fill(contactEmail);
  await page.getByRole('checkbox', { name: /I accept this package/ }).check();
  const requested = await submit(page, detailApi + '/request', 'Request booking');
  assert.equal(requested.status, 'requested');
  await expect(page.getByText('Booking requested', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
  onStage('booking request acknowledgement in the traveller’s chosen inbox');
  await services.checkPackageEmail(
    offer.id,
    'package-request',
    contactEmail,
    undefined,
    privateReferences,
  );

  onStage('staff recording the complete supplier reservation');
  await operator.getByLabel('Show enquiries').selectOption('requested');
  await operator.getByLabel('Private TBO booking confirmation').fill(confirmationReference);
  await operator.getByLabel('Reference to share with the traveller').fill(travellerReference);
  await operator.getByRole('checkbox', { name: /I verified that TBO confirmed/ }).check();
  const confirmed = await submit(
    operator,
    api + '/admin/package-offers/' + offer.id + '/outcome',
    'Record supplier outcome',
  );
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.confirmationReference, confirmationReference);
  onStage('supplier confirmation with the public reference in the chosen inbox');
  await services.checkPackageEmail(
    offer.id,
    'package-outcome',
    contactEmail,
    undefined,
    privateReferences,
    ['Booking reference: ' + travellerReference],
  );
  const details = page.waitForResponse((reply) => reply.url() === detailApi && reply.ok());
  await page.reload();
  const publicDetails = await (await details).text();
  assert.ok(privateReferences.every((reference) => !publicDetails.includes(reference)));
  await expect(page.getByText('Supplier booking confirmed')).toBeVisible();
  await expect(page.getByText('Booking reference · ' + travellerReference)).toBeVisible();
  onStage('staff issuing a verified travel PDF and notifying the traveller');
  await operator.getByLabel('Show enquiries').selectOption('all');
  await operator.getByText('Issue a traveller document', { exact: true }).click();
  await operator.getByLabel('Document type').selectOption('itinerary');
  const title = 'Travel itinerary for this reservation';
  await operator.getByLabel('Title for the traveller').fill(title);
  const fixture = fileURLToPath(
    new URL('../../api/test/fixtures/package-itinerary.pdf', import.meta.url),
  );
  await operator.getByLabel('Supplier-issued PDF (up to 5 MB)').setInputFiles(fixture);
  await operator.getByRole('checkbox', { name: /I checked this customer copy/ }).check();
  const adminDocuments = api + '/admin/package-offers/' + offer.id + '/documents';
  const uploadResponse = operator.waitForResponse(
    (r) => r.url() === adminDocuments && r.request().method() === 'POST',
  );
  await operator.getByRole('button', { name: 'Issue document', exact: true }).click();
  const issued = await uploadResponse;
  assert.equal(issued.status(), 201);
  const document = (await issued.json()).data;
  await expect(operator.getByText(title, { exact: true })).toBeVisible();
  const notice = await services.checkPackageEmail(
    offer.id,
    'package-document',
    contactEmail,
    undefined,
    privateReferences,
  );
  onStage('traveller following the document email to download the issued PDF');
  await page.goto(notice.preview);
  const documentsLink = page.getByRole('link', { name: 'View package documents' });
  await expect(documentsLink).toHaveAttribute('href', notice.url);
  await documentsLink.evaluate((link) => link.removeAttribute('target'));
  await documentsLink.click();
  await page.waitForURL(notice.url);
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download itinerary', exact: true }).click();
  const download = await downloaded;
  assert.equal(download.suggestedFilename(), 'itinerary-' + document.id + '.pdf');
  const downloadedItinerary = join(services.evidenceDirectory, 'package-itinerary.pdf');
  await download.saveAs(downloadedItinerary);
  assert.deepEqual(await readFile(downloadedItinerary), await readFile(fixture));
  onStage('staff withdrawing the document and verifying that traveller access ends');
  await operator.getByRole('button', { name: 'Withdraw document', exact: true }).click();
  const withdrawalResponse = operator.waitForResponse(
    (r) => r.url() === adminDocuments + '/' + document.id && r.request().method() === 'DELETE',
  );
  await operator.getByRole('button', { name: 'Confirm withdrawal', exact: true }).click();
  assert.equal((await withdrawalResponse).status(), 200);
  await expect(operator.getByText('No documents have been issued.', { exact: true })).toBeVisible();
  const withdrawnGet = page.waitForResponse(
    (r) => r.url() === detailApi + '/documents/' + document.id && r.request().method() === 'GET',
  );
  await page.getByRole('button', { name: 'Download itinerary', exact: true }).click();
  assert.equal((await withdrawnGet).status(), 404);
  await expect(
    page.getByText('The document could not be downloaded. Refresh your package and try again.'),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText('Your travel team will add your issued documents here.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download itinerary', exact: true })).toHaveCount(
    0,
  );
  console.log(
    'PASS staff issued the PDF, traveller downloaded matching bytes, and staff withdrawal removed access',
  );

  onStage('traveller paying the confirmed package through simulated hosted checkout');
  await page.getByRole('button', { name: 'Pay £250.00' }).click();
  await page.waitForURL((url) => url.origin === 'https://checkout.stripe.com');
  await expect(page.getByRole('heading', { name: 'Simulated hosted checkout' })).toBeVisible();
  await page.getByRole('button', { name: 'Pay test £250.00' }).click();
  await expect(page).toHaveURL(web + '/account/packages/' + offer.id);
  await expect(page.getByText('Payment received', { exact: true })).toBeVisible();
  await expect(page.getByText('Amount received · £250.00')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
  const confirmationCard = page
    .getByRole('button', { name: 'Print package confirmation' })
    .locator('..');
  await confirmationCard.screenshot({ path: join(services.evidenceDirectory, 'package-paid.png') });
  onStage('confirmed package payment receipt through the email simulator');
  await services.checkPackageEmail(
    offer.id,
    'package-payment',
    contactEmail,
    '250.00',
    privateReferences,
  );
  console.log(
    'PASS staff offer, customer acceptance, supplier confirmation, hosted package payment and accepted receipt',
  );

  onStage('verified final supplier settlement and customer refund');
  await operator.reload();
  await operator.getByText('Approve a verified final refund').click();
  await operator
    .getByLabel('Original private TBO booking confirmation')
    .fill(confirmationReference);
  await operator
    .getByLabel('Verified TBO cancellation or settlement reference')
    .fill(settlementReference);
  await operator.getByLabel('Final customer refund').fill('200.00');
  await operator
    .getByRole('checkbox', { name: /I verified the final supplier settlement/ })
    .check();
  await submit(
    operator,
    api + '/admin/package-offers/' + offer.id + '/refund',
    'Approve customer refund',
  );
  await services.checkPackageEmail(
    offer.id,
    'package-refund',
    contactEmail,
    '200.00',
    privateReferences,
  );
  await page.reload();
  await expect(page.getByText('Amount refunded · £200.00')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText(settlementReference);
  await confirmationCard.screenshot({
    path: join(services.evidenceDirectory, 'package-refund.png'),
  });
  console.log('PASS customer refund amount, durable worker and accepted refund notification');
}
