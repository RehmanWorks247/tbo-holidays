import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { createDevelopmentIdentity, localOrigin } from '../apps/web/e2e/clerk-development.mjs';

const { chromium } = createRequire(new URL('../apps/web/package.json', import.meta.url))(
  '@playwright/test',
);
const { PrismaClient } = createRequire(new URL('../apps/api/package.json', import.meta.url))(
  '@prisma/client',
);

async function verify() {
  const web = localOrigin(process.env.CLERK_E2E_WEB_ORIGIN || 'http://localhost:3116');
  const api = localOrigin(process.env.CLERK_E2E_API_ORIGIN || 'http://localhost:4116');
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert(
    ['postgres:', 'postgresql:'].includes(databaseUrl.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname) &&
      !/(^|[_-])prod(?:uction)?([_-]|$)/i.test(databaseUrl.pathname.slice(1)),
    'Use the same local development PostgreSQL database as the API.',
  );
  const database = new PrismaClient({ datasourceUrl: databaseUrl.href });
  const browser = await chromium.launch({
    ...(process.env.CLERK_E2E_BROWSER_CHANNEL
      ? { channel: process.env.CLERK_E2E_BROWSER_CHANNEL }
      : {}),
  });
  let identity;
  let stage = 'initialization';
  try {
    const context = await browser.newContext({ locale: 'en-GB' });
    const page = await context.newPage();
    page.setDefaultTimeout(40_000);
    identity = await createDevelopmentIdentity(context);
    stage = 'package search and sign-in redirect';
    await page.goto(web, { waitUntil: 'domcontentloaded' });
    const search = page.getByRole('form', { name: 'Search flights and hotels' });
    const location = search.getByRole('combobox', { name: 'Destination or hotel name' });
    await location.fill('Makkah Clock Royal Tower');
    await search
      .getByRole('group', { name: 'Hotels', exact: true })
      .getByRole('option', { name: /Makkah Clock Royal Tower.*On request/ })
      .click();
    const origin = search.getByRole('combobox', { name: 'Departure airport' });
    await origin.click();
    await page.getByRole('option', { name: 'Any departure airport', exact: true }).click();
    await origin.fill('MAN');
    await page.getByRole('option', { name: /Manchester/ }).click();
    await origin.fill('EDI');
    await page.getByRole('option', { name: /Edinburgh/ }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await search.getByLabel('Number of nights').selectOption('5');
    await search.getByRole('button', { name: /Departure date/ }).click();
    const departure = new Date(Date.now() + 70 * 86_400_000).toISOString().slice(0, 10);
    await page.getByLabel('Preferred departure date').fill(departure);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await search.getByRole('button', { name: 'Search', exact: true }).click();
    await page.waitForURL(
      (url) => url.pathname === '/holidays' && url.searchParams.has('departureAirports'),
      { waitUntil: 'commit' },
    );
    await page.getByRole('link', { name: 'Enquire about this hotel' }).click();
    await page.waitForURL((url) => url.searchParams.has('plan'), { waitUntil: 'commit' });
    const draft = JSON.parse(new URL(page.url()).searchParams.get('plan'));
    assert.equal(new URL(page.url()).pathname, '/holidays');
    assert.equal(draft.stops[0].city, 'Makkah');
    assert.equal(draft.stops[0].countryCode, 'SA');
    assert.equal(draft.stops[0].hotelName, 'Makkah Clock Royal Tower, A Fairmont Hotel');
    assert.equal(draft.stops[0].hotelId, undefined);
    assert.equal(draft.stops[0].nights, 5);
    assert.equal(draft.departure, departure);
    assert.equal(draft.airport, 'MAN');
    assert.deepEqual(draft.additionalAirports, ['EDI']);
    await page.getByRole('link', { name: 'Request a package' }).click();
    await page.waitForURL((url) => url.pathname === '/sign-in', { waitUntil: 'commit' });
    stage = 'development registration and return';
    await identity.registerFromSignIn(page, '/account/enquiries');
    stage = 'authenticated enquiry submission';
    const path = api + '/api/v1/users/me/holiday-enquiries';
    const write = page.waitForResponse(
      (res) => res.url() === path && res.request().method() === 'PUT',
    );
    await page.getByRole('button', { name: 'Send enquiry' }).click();
    assert((await write).ok(), 'The API did not accept the enquiry.');
    await page.getByText(/Awaiting reply/).waitFor();
    stage = 'account reload and database confirmation';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(/Awaiting reply/).waitFor();
    const clerkId = await identity.findClerkId();
    assert(clerkId, 'The new user must exist in the development instance.');
    const user = await database.user.findUnique({
      where: { clerkId },
      select: { holidayEnquiries: { select: { plan: true } } },
    });
    assert(
      user && user.holidayEnquiries.length === 1,
      'Expected exactly one persisted test enquiry.',
    );
    assert.deepEqual(
      user.holidayEnquiries[0].plan,
      draft,
      'The saved enquiry must match the reviewed itinerary.',
    );
  } catch {
    throw new Error('Development enquiry acceptance failed during ' + stage + '.');
  } finally {
    try {
      if (identity) {
        const clerkId = await identity.findClerkId();
        if (clerkId) await database.user.deleteMany({ where: { clerkId } });
      }
    } finally {
      try {
        await identity?.remove();
      } finally {
        await Promise.all([browser.close(), database.$disconnect()]);
      }
    }
  }
}
try {
  await verify();
  console.log(
    'PASS development sign-up, OTP, protected itinerary return, authenticated enquiry, reload, database verification and test-account cleanup.',
  );
} catch (error) {
  // Provider errors and browser stacks can include URLs, tokens and identifiers.
  const allowed = /^Development enquiry acceptance failed during [a-z -]+\.$/;
  console.error(
    allowed.test(error.message)
      ? error.message
      : 'Development acceptance setup or cleanup failed. Check local origins, database, browser installation and matched development credentials.',
  );
  process.exitCode = 1;
}
