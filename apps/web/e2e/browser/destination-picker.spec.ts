import { expect, type Page, test } from '@playwright/test';

import { expectHolidayResults, openSearchEditor } from './holiday-search-helpers';

async function delayHotelLookup(page: Page) {
  let releaseLookup = () => {};
  const held = new Promise<void>((resolve) => {
    releaseLookup = resolve;
  });
  const isHotelLookup = (url: URL) =>
    url.pathname.endsWith('/hotels/suggestions') &&
    url.searchParams.get('query') === 'mock-dubai-01';
  await page.route(isHotelLookup, async (route) => {
    await held;
    await route.continue();
  });
  const requested = page.waitForRequest((request) => isHotelLookup(new URL(request.url())));
  return { requested, releaseLookup };
}

test('browse a country, find an exact hotel by keyboard, and clear the search', async ({
  page,
}) => {
  await page.goto('/hotels');
  await openSearchEditor(page);
  const form = page.getByRole('form', { name: 'Find your hotel' });
  const field = page.getByRole('combobox', { name: 'Destination or hotel name' });
  await field.click();
  const list = page.getByRole('listbox', { name: 'Destination suggestions' });
  const makkah = list
    .getByRole('group', { name: 'Destinations' })
    .getByRole('option', { name: /Makkah/ });
  await expect(makkah).toBeVisible();
  await expect(makkah.locator('img')).toBeVisible();
  await expect(makkah).toHaveAccessibleDescription(/typical daytime high in Makkah/);
  const firstHotel = list.getByRole('group', { name: 'Hotels' }).getByRole('option').first();
  await expect(firstHotel).toHaveAccessibleName(/Sample hotel/);
  await expect(firstHotel.locator('img')).toBeVisible();
  await field.fill('Saudi');
  await expect(list.getByRole('group', { name: 'Destinations', exact: true })).toBeVisible();
  await list.getByRole('option', { name: /Saudi Arabia Country/ }).click();
  await form.getByRole('button', { name: 'Search hotels' }).click();
  await expect(page).toHaveURL(/destination=country%3ASA/);
  await expect(page.getByText('Uhud Amber Residence', { exact: true }).first()).toBeVisible();

  await openSearchEditor(page);
  await field.fill('Palm Azure');
  await expect(list.getByRole('group', { name: 'Hotels' })).toBeVisible();
  await field.press('ArrowDown');
  await expect(field).toHaveAttribute('aria-activedescendant', /.+/);
  await field.press('Enter');
  await expect(field).toHaveValue('The Palm Azure Resort, Dubai');
  await form.getByRole('button', { name: 'Search hotels' }).click();
  await expect(page).toHaveURL(/hotelId=mock-dubai-01/);
  await expect(
    page
      .getByRole('article')
      .filter({ has: page.getByRole('link', { name: 'The Palm Azure Resort', exact: true }) }),
  ).toHaveCount(1);
  await page.reload();
  await openSearchEditor(page);
  await expect(field).toHaveValue('The Palm Azure Resort, Dubai');
  await form.getByRole('button', { name: 'Clear destination' }).click();
  await expect(field).toHaveValue('');
  await field.fill('No such destination zx');
  await expect(list.getByRole('option')).toHaveCount(0);
  await expect(page.getByText(/No matches. Try another country/)).toBeVisible();
  await field.press('Escape');
  await expect(field).toHaveAttribute('aria-expanded', 'false');
});

test('switch to a package before hotel lookup finishes and restore its exact property from a shared URL', async ({
  page,
}) => {
  const checkIn = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const checkOut = new Date(Date.now() + 34 * 86_400_000).toISOString().slice(0, 10);
  const query = new URLSearchParams({
    destination: 'dubai',
    hotelId: 'mock-dubai-01',
    currency: 'GBP',
    checkIn,
    checkOut,
    nationality: 'GB',
    rooms: JSON.stringify([{ adults: 2, childrenAges: [] }]),
  });
  const { requested, releaseLookup } = await delayHotelLookup(page);
  await page.goto('/hotels?' + query);
  await requested;
  await openSearchEditor(page);
  await page.getByRole('tab', { name: 'Flights + hotel' }).click();
  const packageForm = page.getByRole('form', { name: 'Search flights and hotels' });
  try {
    await expect(
      packageForm.getByRole('combobox', { name: 'Destination or hotel name' }),
    ).not.toHaveValue('The Palm Azure Resort, Dubai');
  } finally {
    releaseLookup();
  }
  await expect(
    packageForm.getByRole('combobox', { name: 'Destination or hotel name' }),
  ).toHaveValue('The Palm Azure Resort, Dubai');
  await packageForm.locator('button[type="submit"]').click();
  const params = await expectHolidayResults(page);
  expect(Object.fromEntries(params)).toMatchObject({
    destination: 'dubai',
    destinationLabel: 'Dubai',
    hotelId: 'mock-dubai-01',
    hotelName: 'The Palm Azure Resort',
    nights: '4',
  });
});

test('keep a new package enquiry destination when an earlier hotel lookup returns', async ({
  page,
}) => {
  const googleRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('/hotels/places/'))
      googleRequests.push(request.method());
  });
  const { requested, releaseLookup } = await delayHotelLookup(page);
  await page.goto('/hotels?destination=dubai&hotelId=mock-dubai-01&currency=GBP');
  await requested;
  await openSearchEditor(page);
  await page.getByRole('tab', { name: 'Flights + hotel' }).click();
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  try {
    await form
      .getByRole('combobox', { name: 'Destination or hotel name' })
      .fill('Al Noor Test Valley');
  } finally {
    releaseLookup();
  }
  const choice = form.getByRole('option', {
    name: /Al Noor Test Valley.*Search this destination/,
  });
  await choice.click();
  await form.locator('button[type="submit"]').click();
  const params = await expectHolidayResults(page);
  expect(params.get('destination')).toBe('Al Noor Test Valley');
  expect(params.has('hotelId')).toBe(false);
  expect(googleRequests).toEqual([]);
});

test('select a real worldwide city and a named enquiry hotel without a supplier ID', async ({
  page,
}) => {
  await page.goto('/hotels?currency=GBP');
  await openSearchEditor(page);
  await page.getByRole('tab', { name: 'Flights + hotel' }).click();
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  const field = form.getByRole('combobox', { name: 'Destination or hotel name' });
  await field.fill('Tokyo');
  const city = form
    .getByRole('group', { name: 'Destinations' })
    .getByRole('option', { name: /^Tokyo .*Japan/ })
    .first();
  await expect(city).toHaveAccessibleDescription(/typical daytime high in Tokyo/);
  await expect(form.getByRole('link', { name: 'GeoNames' })).toBeVisible();
  await field.press('ArrowDown');
  await field.press('Enter');
  await expect(field).toHaveValue(/Tokyo/);
  await field.fill('Conrad Tokyo');
  const property = form
    .getByRole('group', { name: 'Hotels' })
    .getByRole('option', { name: /Conrad Tokyo.*Tokyo.*Japan.*On request/ });
  await property.click();
  await expect(field).toHaveValue('Conrad Tokyo, Tokyo');
  await form.locator('button[type="submit"]').click();
  const params = await expectHolidayResults(page);
  expect(Object.fromEntries(params)).toMatchObject({
    destinationLabel: 'Tokyo',
    hotelName: 'Conrad Tokyo',
    destinationCountryCode: 'JP',
  });
  expect(params.has('hotelId')).toBe(false);
});

test('submits an exact hotel during name lookup and keeps the results scoped to its ID', async ({
  page,
}) => {
  const { requested, releaseLookup } = await delayHotelLookup(page);
  await page.goto('/hotels?destination=dubai&hotelId=mock-dubai-01&currency=GBP');
  await requested;
  await openSearchEditor(page);
  await page.getByRole('tab', { name: 'Flights + Hotel' }).click();
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  try {
    await form.getByRole('button', { name: 'Search', exact: true }).click();
    const params = await expectHolidayResults(page);
    expect(params.get('hotelId')).toBe('mock-dubai-01');
    expect(params.get('destination')).toBe('dubai');
  } finally {
    releaseLookup();
  }
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toContainText('The Palm Azure Resort');
});
