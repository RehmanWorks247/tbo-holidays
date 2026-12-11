import { expect, test } from '@playwright/test';

import {
  clearPackageAirports,
  expectHolidayResults,
  openSearchEditor,
} from './holiday-search-helpers';

test('compares the chosen airports and flexible sample dates, then opens a matching real enquiry', async ({
  page,
}) => {
  await page.goto('/');
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  const destination = form.getByRole('combobox', { name: 'Destination or hotel name' });
  await destination.fill('Dubai');
  // Both a catalogue city and a manually entered destination are supported for package searches.
  await destination.press('Escape');
  const airport = form.getByRole('combobox', { name: 'Departure airport' });
  await clearPackageAirports(page);
  await airport.fill('EDI');
  await page.getByRole('option', { name: /Edinburgh/ }).click();
  await airport.fill('MAN');
  await page.getByRole('option', { name: /Manchester/ }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(airport).toHaveValue('Edinburgh + 1');
  await form.getByLabel('Number of nights').selectOption('3');
  await form.getByRole('button', { name: /Departure date/ }).click();
  await page.getByRole('button', { name: 'Flexible dates' }).click();
  const year = new Date().getUTCFullYear() + 2;
  await page.getByLabel('Preferred departure date').fill(year + '-08-24');
  await page.getByLabel('Date flexibility').selectOption('7');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await form.getByRole('button', { name: /^Rooms/ }).click();
  await page.getByRole('button', { name: 'Add children to room 1' }).click();
  await page
    .getByRole('combobox', { name: /Age of child 1 in room 1|Child 1 age/i })
    .selectOption('8');
  await page
    .getByRole('button', { name: /Done|Close guests/i })
    .first()
    .click();
  await form.getByRole('button', { name: 'Search', exact: true }).click();
  await expectHolidayResults(page);
  await expect(page.locator('article').first()).toContainText('3 nights');
  await page.getByLabel('Compare flexible departure dates').selectOption(year + '-08-23');
  await page.getByLabel('Compare your departure airports').selectOption('MAN');
  await page.getByRole('link', { name: 'Plan a real package enquiry' }).click();
  await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
  await expect(page.getByText('Manchester or Edinburgh')).toBeVisible();
  await expect(page.getByText(/Flexible by 7 days/)).toBeVisible();
  await expect(page.getByText(/Room 1.*Child ages 8/)).toBeVisible();
  await expect(page.getByText(new RegExp('23 Aug ' + year + ' – 26 Aug ' + year))).toBeVisible();
  await page.getByRole('link', { name: 'Request a package' }).click();
  const plan = JSON.parse(new URL(page.url()).searchParams.get('plan')!);
  expect(plan).toMatchObject({
    airport: 'MAN',
    additionalAirports: ['EDI'],
    departure: year + '-08-23',
    flexibility: 7,
    stops: [{ city: 'Dubai', nights: 3 }],
    rooms: [{ adults: 2, childrenAges: [8] }],
  });
});

test('keeps an undated non-sample search editable until the traveller supplies its date', async ({
  page,
}) => {
  await page.goto('/');
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  const where = form.getByRole('combobox', { name: 'Destination or hotel name' });
  await where.fill('Kuala Lumpur');
  await where.press('Escape');
  await form.getByLabel('Number of nights').selectOption('12');
  await form.getByRole('button', { name: 'Search', exact: true }).click();
  const query = await expectHolidayResults(page);
  expect(query.get('nights')).toBe('12');
  expect(query.has('date')).toBe(false);
  await page.getByRole('link', { name: 'Ask about this holiday' }).click();
  await expect(page.getByLabel('First destination')).toHaveValue('Kuala Lumpur');
  await expect(page.getByLabel('Nights in first city')).toHaveValue('12');
  await expect(page.getByLabel('Departure date')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Add another destination' })).toBeVisible();
});

test('keeps a selected catalogue hotel and its city on an undated package enquiry', async ({
  page,
}) => {
  await page.goto('/');
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  const destination = form.getByRole('combobox', { name: 'Destination or hotel name' });
  await destination.fill('Coral Coast');
  await page.getByRole('option', { name: /Coral Coast Family Resort/ }).click();
  await form.getByRole('button', { name: 'Search', exact: true }).click();
  const params = await expectHolidayResults(page);
  expect(params.get('hotelId')).toBe('mock-dubai-06');
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByRole('article')).toContainText('Coral Coast Family Resort');
  await page.reload();
  await openSearchEditor(page);
  await expect(destination).toHaveValue('Coral Coast Family Resort, Dubai');
});
