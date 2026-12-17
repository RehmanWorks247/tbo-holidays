import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, expect } from '@playwright/test';

import { checkoutServices } from './checkout-services.mjs';
import { createDevelopmentIdentity } from './clerk-development.mjs';
import { verifyFlightSale } from './flight-sale-acceptance.mjs';
import { verifyHolidayReview } from './holiday-review-acceptance.mjs';
import { verifyHotelCancellation } from './hotel-cancellation-acceptance.mjs';
import { verifyPackageSale } from './package-sale-acceptance.mjs';

const cleanups = [];
let stage = 'configuration';
let page;

let releasing;
function release() {
  releasing ??= (async () => {
    while (cleanups.length) {
      const dispose = cleanups.pop();
      try {
        await dispose();
      } catch {
        process.exitCode = 1;
        console.error('An isolated acceptance resource requires cleanup.');
      }
    }
  })();
  return releasing;
}
const interrupt = async () => {
  await release();
  process.exit(1);
};
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);

async function run() {
  const hotelsOnly = process.argv.includes('--hotels');
  if (hotelsOnly) assert.notEqual(process.env.TEST_CHECKOUT_GATEWAY, 'paypal');
  const localEnv = fileURLToPath(new URL('../.env.local', import.meta.url));
  if (existsSync(localEnv)) process.loadEnvFile(localEnv);
  if (
    !process.env.CLERK_SECRET_KEY?.startsWith('sk_test_') ||
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith('pk_test_')
  )
    throw new Error('Development Clerk keys are required');

  stage = 'starting isolated application and provider simulations';
  const services = await checkoutServices(cleanups, (name) => {
    stage = name;
    if (hotelsOnly) console.log('Starting ' + name);
  });
  const { web, api } = services;
  const interactive = services.directPaypal && process.argv.includes('--interactive');
  let clerkId;
  stage = 'Chromium launch';
  const browser = await chromium.launch({
    channel: process.env.E2E_CHROME_CHANNEL || 'chrome',
    headless: !interactive && process.env.E2E_HEADED !== 'true',
  });
  cleanups.push(() => browser.close());
  const context = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/London' });
  stage = 'development identity initialization';
  const customer = await createDevelopmentIdentity(context);
  cleanups.push(() => customer.remove());

  page = await context.newPage();
  page.setDefaultTimeout(45000);
  if (process.env.CHECKOUT_ACCEPTANCE_DIAGNOSTICS === 'true') {
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      const url = new URL(frame.url());
      const route = ['/hotels', '/hotels/100', '/sign-in', '/sign-up', '/checkout'].find(
        (path) => path === url.pathname,
      );
      if (route) console.log('Browser reached ' + route);
    });
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.hostname.endsWith('.clerk.accounts.dev') && url.pathname.startsWith('/v1/')) {
        if (response.request().method() === 'POST')
          console.log('Development authentication POST ' + response.status());
      }
    });
  }
  const date = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const hostedOrigin = services.directPaypal
    ? 'https://www.sandbox.paypal.com'
    : 'https://checkout.stripe.com';
  const hostedId = (url) =>
    services.directPaypal ? url.searchParams.get('token') : url.pathname.split('/').at(-1);
  // Chromium never leaves the test harness for a hosted-provider checkout page.
  await context.route(hostedOrigin + '/**', async (route) => {
    const url = new URL(route.request().url());
    const id = hostedId(url);
    if (
      !id ||
      !route.request().isNavigationRequest() ||
      !(services.directPaypal
        ? url.pathname === '/checkoutnow'
        : /^\/c\/pay\/cs_test_[a-z0-9-]+$/.test(url.pathname))
    )
      return route.abort();
    if (route.request().method() === 'POST') {
      const returnUrl = await services.submitHostedPayment(id, clerkId);
      return route.fulfill({ status: 303, headers: { location: returnUrl } });
    }
    if (route.request().method() !== 'GET') return route.abort();
    const amount = await services.unpaidAmount(id, clerkId);
    await route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body:
        '<!doctype html><title>Checkout simulation</title><h1>Simulated hosted checkout</h1>' +
        '<form method="post"><button>Pay test ' +
        amount +
        '</button></form>',
    });
  });

  stage = 'search and room selection';
  await page.goto(web, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.Clerk?.loaded);
  const hotelSearch = page.getByRole('form', { name: 'Find your hotel' });
  await page.getByRole('tab', { name: 'Hotels', exact: true }).click();
  await expect(hotelSearch).toBeVisible();
  await hotelSearch
    .getByRole('combobox', { name: 'Destination or hotel name' })
    .fill('Fixture Courtyard');
  await page
    .getByRole('group', { name: 'Hotels', exact: true })
    .getByRole('option', { name: /Fixture Courtyard/ })
    .click();
  await hotelSearch.getByLabel('Length of stay').selectOption('2');
  await hotelSearch.getByRole('button', { name: /^Check-in/ }).click();
  await page.getByRole('button', { name: 'Go to the next month' }).click();
  const now = new Date();
  const arrival = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 10));
  const arrivalLabel = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'full',
    timeZone: 'UTC',
  }).format(arrival);
  await page.getByRole('button', { name: arrivalLabel, exact: true }).click();
  await hotelSearch.getByRole('button', { name: /^Rooms,/ }).click();
  await page.getByRole('button', { name: 'Remove an adult from room 1' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const [availability] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/hotels/search')),
    hotelSearch.getByRole('button', { name: 'Search hotels' }).click(),
  ]);
  assert.equal(new URL(availability.url()).searchParams.get('nationality'), 'GB');
  await page.waitForURL((url) => url.pathname === '/hotels');
  const searchUrl = new URL(page.url());
  const search = searchUrl.searchParams;
  assert.equal(search.get('checkIn'), arrival.toISOString().slice(0, 10));
  assert.equal(
    search.get('checkOut'),
    new Date(arrival.getTime() + 2 * 86_400_000).toISOString().slice(0, 10),
  );
  assert.equal(search.has('nationality'), false);
  assert.deepEqual(JSON.parse(search.get('rooms')), [{ adults: 1, childrenAges: [] }]);
  await page.getByRole('link', { name: 'Fixture Courtyard', exact: true }).click();
  await page
    .getByRole('region', { name: 'Choose room and board basis' })
    .getByRole('link', { name: /^Continue with / })
    .first()
    .click();
  await page.waitForURL((url) => url.pathname === '/sign-in', { waitUntil: 'commit' });
  assert.ok(new URL(page.url()).searchParams.get('redirect_url')?.includes('/checkout?rateId='));

  stage = 'genuine Clerk development session and checkout return';
  await customer.registerFromSignIn(page, '/checkout');
  clerkId = await customer.findClerkId();
  assert.ok(clerkId);
  console.log('PASS development Clerk identity returned to the selected room checkout');

  stage = 'saving lead guest details to the signed-in account';
  const reviewUrl = page.url();
  await page.goto(web + '/account', { waitUntil: 'domcontentloaded' });
  await page.locator('#profile-first').fill('Checkout');
  await page.locator('#profile-last').fill('Traveller');
  const testPhone = '+447700900123';
  await page.locator('#profile-phone').fill(testPhone);
  const profileSaved = page.waitForResponse(
    (response) => response.url() === api + '/users/me' && response.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  assert.equal((await profileSaved).status(), 200);

  let operator;
  const modes = hotelsOnly ? ['Limit', 'SavedCard', 'NewCard'] : ['Limit'];
  let ref;
  for (const [index, mode] of modes.entries()) {
    if (hotelsOnly) console.log('Testing TBO Hotel ' + mode);
    services.selectHotelFunding(mode);
    stage = 'supplier precheck and terms acceptance';
    const checked = page.waitForResponse(
      (response) =>
        response.url() === api + '/hotels/recheck' && response.request().method() === 'POST',
    );
    if (index === 0) {
      await page.goto(reviewUrl, { waitUntil: 'domcontentloaded' });
    } else {
      // Obtain a fresh rate for each booking so no supplier token can be reused.
      search.set(
        'checkIn',
        new Date(arrival.getTime() + index * 5 * 86_400_000).toISOString().slice(0, 10),
      );
      search.set(
        'checkOut',
        new Date(arrival.getTime() + (index * 5 + 2) * 86_400_000).toISOString().slice(0, 10),
      );
      await page.goto(searchUrl.href, { waitUntil: 'domcontentloaded' });
      await page.getByRole('link', { name: 'Fixture Courtyard', exact: true }).click();
      await page
        .getByRole('region', { name: 'Choose room and board basis' })
        .getByRole('link', { name: /^Continue with / })
        .first()
        .click();
    }
    assert.equal((await checked).status(), 201);
    await expect(page.getByText('Fixture city tax', { exact: false })).toBeVisible();
    const accept = page.getByRole('button', { name: 'Accept price and continue' });
    await expect(accept).toBeDisabled();
    await page.getByRole('checkbox', { name: /I have reviewed/ }).check();
    await accept.click();

    stage = 'guest form and hosted checkout redirect';
    const form = page.getByRole('form', { name: 'Guest details' });
    await form.waitFor();
    const checkoutUrl = page.url();
    const contactEmail = 'checkout-traveller@example.test';
    await form.getByLabel('Email address').fill(contactEmail);
    await form.getByRole('button', { name: 'Use my saved details' }).click();
    await expect(form.getByLabel('Contact number')).toHaveValue(testPhone);
    await expect(form.getByLabel('First name')).toHaveValue('Checkout');
    await expect(form.getByLabel('Surname')).toHaveValue('Traveller');
    await expect(form.getByLabel('Email address')).toHaveValue(contactEmail);
    await form.getByLabel('Title', { exact: true }).selectOption('Ms');
    await form.getByLabel(/Special request for the hotel/).selectOption('Quiet room');
    await form.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(
      page.getByText('Quiet room (subject to availability)', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: /PayPal/ })).toBeDisabled();
    await expect(page.getByRole('radio', { name: 'Low deposit', exact: true })).toBeDisabled();
    await expect(page.getByRole('radio', { name: 'Standard deposit', exact: true })).toBeDisabled();
    await expect(page.getByRole('radio', { name: 'Pay in full' })).toBeChecked();
    ref = new URL(checkoutUrl).searchParams.get('bookingId');
    assert.ok(ref);
    const bookingUrl = web + '/booking/' + ref;
    const pay = page.getByRole('button', { name: 'Pay £120.00 today' });
    if (services.directPaypal) {
      await expect(page.getByText('Online payment is not available yet')).toBeVisible();
      await expect(pay).toBeDisabled();
      console.log('PASS direct PayPal hotel checkout is unavailable');
    } else {
      const payment = page.waitForResponse(
        (response) =>
          response.url() === api + '/payments/checkout' && response.request().method() === 'POST',
      );
      await pay.click();
      assert.equal((await payment).status(), 201);
      await page.waitForURL((url) => url.origin === hostedOrigin);
      await page.getByRole('heading', { name: 'Simulated hosted checkout' }).waitFor();
      await expect(page.getByRole('button', { name: 'Pay test £120.00' })).toBeVisible();
      console.log(
        'PASS supplier-checked room, accepted terms, saved profile on checkout, hosted checkout redirect',
      );

      const sessionId = hostedId(new URL(page.url()));
      stage = 'resuming the original payment with locked guest details';
      await page.goto(checkoutUrl, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Resume Stripe Checkout' }).waitFor();
      await expect(form).toHaveCount(0);
      await page.getByRole('button', { name: 'Resume Stripe Checkout' }).click();
      await page.waitForURL((url) => url.origin === hostedOrigin);
      assert.equal(hostedId(new URL(page.url())), sessionId);
      await expect(page.getByRole('button', { name: 'Pay test £120.00' })).toBeVisible();
      console.log('PASS resumed the original unpaid hosted checkout with locked guest details');

      stage = 'verified payment callback, BullMQ fulfillment and trip return';
      await page.getByRole('button', { name: 'Pay test £120.00' }).click();
      await page.waitForURL(
        (url) =>
          url.origin === web &&
          url.pathname.startsWith('/booking/') &&
          url.searchParams.get('payment') === 'returned',
      );
      const finishUrl = page.url();
      await expect(page.getByText('Test payment received', { exact: true }).first()).toBeVisible({
        timeout: 45000,
      });
      await expect(page.getByText('Booking confirmed', { exact: true })).toBeVisible({
        timeout: 45000,
      });
      await expect(page.getByText('Confirmation reference:', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Download hotel voucher' })).toBeVisible();
      assert.equal(new URL(finishUrl).pathname, '/booking/' + ref);
      await expect(page.getByRole('link', { name: 'Email the travel team' })).toHaveAttribute(
        'href',
        'mailto:travel-team@example.test?subject=' + encodeURIComponent('Hotel booking ' + ref),
      );
      console.log(
        'PASS verified test payment notification, isolated queue worker, TBO confirmation and returned trip status',
      );
      stage = 'customer voucher, receipt, My trips and booking emails';
      const evidence = fileURLToPath(
        new URL(
          hotelsOnly
            ? '../../../test-results/hotel-e2e/' + mode + '/'
            : '../../../test-results/booking-acceptance/',
          import.meta.url,
        ),
      );
      await mkdir(evidence, { recursive: true });
      for (const [type, button, title] of [
        ['receipt', 'Download payment receipt', 'Payment receipt'],
        ['voucher', 'Download hotel voucher', 'Hotel booking confirmation'],
      ]) {
        const downloaded = page.waitForEvent('download');
        await page.getByRole('button', { name: button }).click();
        const document = await downloaded;
        assert.equal(document.suggestedFilename(), type + '-' + ref + '.html');
        const content = await readFile(await document.path(), 'utf8');
        for (const detail of [
          title,
          ref,
          'Fixture Courtyard',
          'Checkout Traveller',
          search.get('checkIn') + ' to ' + search.get('checkOut'),
          'BOOKING_CONFIRMED',
          'PAYMENT_SUCCEEDED',
          '£120.00',
          'Fixture city tax',
          'TBO staging',
        ]) {
          assert.ok(content.includes(detail), 'Missing customer document detail: ' + detail);
        }
        await document.saveAs(join(evidence, 'hotel-' + type + '.html'));
      }
      await page
        .getByRole('navigation', { name: 'Your account' })
        .getByRole('link', { name: 'My trips' })
        .click();
      await page.getByRole('button', { name: 'Upcoming', exact: true }).click();
      const trip = page
        .getByRole('article')
        .filter({ has: page.getByRole('heading', { name: 'Fixture Courtyard' }) });
      for (const detail of ['£120.00', 'Booking confirmed', 'Test payment received'])
        await expect(trip).toContainText(detail);
      await trip.getByRole('link', { name: 'View booking' }).click();
      await expect(page).toHaveURL(bookingUrl);
      await expect(page.getByText(contactEmail, { exact: true })).toBeVisible();
      await expect(
        page.getByText('Requested quiet room (subject to hotel availability)', { exact: true }),
      ).toBeVisible();
      // Capture the booking card without account controls or guest contact details.
      await page
        .getByText('Booking confirmed', { exact: true })
        .locator('..')
        .screenshot({
          path: join(evidence, 'hotel-confirmation.png'),
        });
      const confirmation = await services.checkHotelEmails(ref, contactEmail);
      const emailPage = await context.newPage();
      try {
        await emailPage.goto(confirmation.preview);
        const link = emailPage.getByRole('link', { name: 'View your booking' });
        await expect(link).toHaveAttribute('href', bookingUrl);
        const destination =
          (await link.getAttribute('target')) === '_blank'
            ? emailPage.waitForEvent('popup')
            : Promise.resolve(emailPage);
        await link.click();
        const reopened = await destination;
        await expect(reopened).toHaveURL(bookingUrl);
        await expect(reopened.getByText('Booking confirmed', { exact: true })).toBeVisible();
        if (reopened !== emailPage) await reopened.close();
      } finally {
        await emailPage.close();
      }
      console.log(
        'PASS customer receipt and voucher, confirmed £120.00 trip and confirmation email link from the test inbox',
      );
      if (hotelsOnly) {
        if (!operator) {
          stage = 'staff registration and isolated admin role';
          const staffContext = await browser.newContext({
            locale: 'en-GB',
            timezoneId: 'Europe/London',
          });
          cleanups.push(() => staffContext.close());
          const staff = await createDevelopmentIdentity(staffContext);
          cleanups.push(() => staff.remove());
          operator = await staffContext.newPage();
          operator.setDefaultTimeout(45000);
          await operator.goto(web + '/account');
          await operator.waitForURL((url) => url.pathname === '/sign-in');
          await staff.registerFromSignIn(operator, '/account');
          await operator.locator('#profile-first').waitFor();
          const staffId = await staff.findClerkId();
          assert.ok(staffId && staffId !== clerkId);
          await services.provisionOperator(staffId);
        }
        stage = 'customer and operator cancellation and refund';
        await verifyHotelCancellation({ page, operator, web, api, ref, evidence });
        stage = 'cancellation and refund emails, database totals and supplier dispatch count';
        await services.verifyRefundedHotel(ref, contactEmail, mode);
        console.log(
          'PASS ' +
            mode +
            ' · one £120 payment, one £110 supplier booking, one cancellation, £20 penalty, £100 refund, four email deliveries',
        );
      }
    }
  }
  if (hotelsOnly) return;
  await verifyFlightSale({
    page,
    web,
    api,
    date,
    services,
    onStage: (name) => {
      stage = name;
    },
  });
  if (services.directPaypal) {
    stage = 'customer and operator permissions for fulfilment';
    await page.goto(web + '/admin/bookings');
    await expect(page.getByText('This area is available to administrators only.')).toBeVisible();
    const staffContext = await browser.newContext();
    cleanups.push(() => staffContext.close());
    const staff = await createDevelopmentIdentity(staffContext);
    cleanups.push(() => staff.remove());
    const operator = await staffContext.newPage();
    await operator.goto(web + '/account');
    await operator.waitForURL((url) => url.pathname === '/sign-in');
    await staff.registerFromSignIn(operator, '/account');
    await operator.locator('#profile-first').waitFor();
    const staffId = await staff.findClerkId();
    assert.ok(staffId && staffId !== clerkId);
    await services.provisionOperator(staffId);
    const operations = operator.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/v1/admin/operations',
    );
    await operator.goto(web + '/admin/bookings');
    assert.equal((await operations).status(), 200);
    const found = await operator.evaluate(
      async ({ apiUrl, bookingId }) => {
        const token = await window.Clerk.session.getToken();
        const response = await fetch(apiUrl + '/admin/bookings', {
          headers: { Authorization: 'Bearer ' + token },
        });
        return response.ok && JSON.stringify((await response.json()).data).includes(bookingId);
      },
      { apiUrl: api, bookingId: ref },
    );
    assert.ok(found);
    console.log(
      'PASS staff dashboard loaded the hotel booking and fulfilment operations; customer role restricted',
    );
    if (interactive) {
      await page.goto(web + '/booking/' + ref);
      await page.bringToFront();
      console.log(
        'Interactive PayPal demo ready. Use the traveller window for checkout and the staff window for operations. Close the test browser to finish.',
      );
      await new Promise((resolve) => browser.once('disconnected', resolve));
    }
  } else
    await verifyHolidayReview({
      page,
      web,
      api,
      date,
      onEnquirySaved: (enquiry) =>
        verifyPackageSale({
          browser,
          page,
          services,
          enquiry,
          clerkId,
          customerEmail: customer.email,
          cleanups,
          onStage: (name) => {
            stage = name;
          },
        }),
      onStage: (name) => {
        stage = name;
      },
    });
}
try {
  await run();
} catch (error) {
  // Only allowlisted step names and booleans can appear in diagnostics.
  const location =
    /(checkout|holiday-review|package-sale|flight-sale|hotel-cancellation)-acceptance\.mjs:(\d+):\d+/.exec(
      error?.stack ?? '',
    );
  if (location) console.error(location[1] + ' browser assertion at line ' + location[2]);
  if (page && !page.isClosed()) {
    const path = new URL(page.url()).pathname;
    const paths = ['/sign-in', '/sign-up', '/account', '/checkout', '/hotels'];
    const route = paths.includes(path) ? path : 'other';
    const inputTypes = [];
    for (const name of ['email', 'password', 'code']) {
      if (
        await page
          .locator('input[name="' + name + '"]')
          .isVisible()
          .catch(() => false)
      )
        inputTypes.push(name);
    }
    console.error(
      'Browser step: ' + route + ', visible fields: ' + (inputTypes.join(',') || 'none'),
    );
    if (process.env.CHECKOUT_ACCEPTANCE_DIAGNOSTICS === 'true') {
      for (const marker of [
        'a[href^="/sign-up"]',
        'email',
        'input[name="code"]',
        'registerFromSignIn',
        'waitForURL',
        'main form button[type=submit]',
      ]) {
        if (error?.message?.includes(marker)) console.error('Waiting for ' + marker);
      }
    }
  }
  // Browser errors can include request URLs, form fields and tokens.
  console.error(
    'FAIL checkout browser acceptance at ' + stage + ' (' + (error?.name || 'error') + ')',
  );
  process.exitCode = 1;
} finally {
  await release();
}
