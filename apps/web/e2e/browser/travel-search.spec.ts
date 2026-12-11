import { expect, test } from '@playwright/test';

import { clearPackageAirports, openSearchEditor } from './holiday-search-helpers';

test('remembers a hotel tab click while the first page scripts are loading', async ({ page }) => {
  let resumeScripts!: () => void;
  const scriptsReady = new Promise<void>((resolve) => {
    resumeScripts = resolve;
  });
  await page.route('**/_next/static/**/*.js', async (route) => {
    await scriptsReady;
    await route.continue();
  });
  try {
    await page.goto('/', { waitUntil: 'commit' });
    await page.getByRole('tab', { name: 'Hotels', exact: true }).click();
  } finally {
    resumeScripts();
  }
  await expect(page.getByRole('form', { name: 'Find your hotel' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Hotels', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('switch products in place and carry the stay and airport through both tabs', async ({
  page,
}) => {
  await page.goto('/');
  const base = page.url();
  const flights = page.getByRole('tab', { name: 'Flights + hotel' });
  const hotels = page.getByRole('tab', { name: 'Hotels', exact: true });
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  await expect(flights).toHaveAttribute('aria-selected', 'true');
  await form.getByRole('combobox', { name: 'Destination or hotel name' }).fill('Dubai');
  await page
    .getByRole('group', { name: 'Destinations', exact: true })
    .getByRole('option', { name: /^Dubai\b/ })
    .click();
  const airport = form.getByRole('combobox', { name: 'Departure airport' });
  await clearPackageAirports(page);
  await airport.fill('EDI');
  await page.getByRole('option', { name: /Edinburgh/ }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await form.getByLabel('Number of nights').selectOption('9');
  await form.getByRole('button', { name: /Rooms.*Adults/ }).click();
  await page.getByRole('button', { name: 'Add adults to room 1' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await flights.press('End');
  await expect(hotels).toBeFocused();
  await expect(hotels).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(base);
  const hotelForm = page.getByRole('form', { name: 'Find your hotel' });
  await expect(hotelForm.getByRole('combobox', { name: 'Destination or hotel name' })).toHaveValue(
    'Dubai',
  );
  await expect(hotelForm.getByLabel('Length of stay')).toHaveValue('9');
  await expect(hotelForm.getByRole('button', { name: /3 adults/i })).toBeVisible();
  await hotelForm.getByLabel('Length of stay').selectOption('5');
  await hotelForm.getByRole('button', { name: /^Check-in/ }).click();
  await page.locator('[role="gridcell"] button:not(:disabled)').first().click();
  await hotels.press('ArrowLeft');
  await expect(flights).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(base);
  await expect(airport).toHaveValue(/Edinburgh/);
  await expect(form.getByRole('combobox', { name: 'Destination or hotel name' })).toHaveValue(
    'Dubai',
  );
  await expect(form.getByLabel('Number of nights')).toHaveValue('5');
  await expect(form.getByRole('button', { name: /Rooms.*3 Adults/i })).toBeVisible();
  await expect(form.getByRole('button', { name: /Departure date/ })).not.toContainText('Any date');
});

test('navigation opens the product on the current search and supports direct links', async ({
  page,
}) => {
  await page.goto('/#hotels-only');
  const hotels = page.getByRole('tab', { name: 'Hotels', exact: true });
  const flights = page.getByRole('tab', { name: 'Flights + hotel' });
  await expect(hotels).toHaveAttribute('aria-selected', 'true');
  const original = page.url();
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  if (!(await nav.isVisible())) await page.getByRole('button', { name: 'Open navigation' }).click();
  await nav.getByRole('link', { name: 'Flights + hotel' }).click();
  await expect(page).toHaveURL(original);
  await expect(flights).toHaveAttribute('aria-selected', 'true');
  await page.goto('/help');
  await page.locator('footer').getByRole('link', { name: 'Flights + hotel' }).click();
  await expect(page).toHaveURL(/\/#flights-and-hotels$/);
  await expect(flights).toHaveAttribute('aria-selected', 'true');
});

test('keep result filters when editing a hotel search after switching products', async ({
  page,
}, info) => {
  await page.goto('/hotels?destination=dubai&currency=GBP');
  const mobile = info.project.name === 'mobile';
  if (mobile)
    await page
      .getByRole('button', { name: /^Filters(?: \d+)?$/i })
      .first()
      .click();
  const transfers = page.locator(mobile ? '#mobile-transfers' : '#desktop-transfers');
  await transfers.click();
  await expect(transfers).toBeChecked();
  if (mobile)
    await page
      .getByRole('button', { name: /show.*(hotel|result)|apply|done/i })
      .last()
      .click();
  await expect(page).toHaveURL(/transfersIncluded/);
  await openSearchEditor(page);
  await page.getByRole('tab', { name: 'Flights + hotel' }).click();
  await page.getByRole('tab', { name: 'Hotels', exact: true }).click();
  const search = page.getByRole('form', { name: 'Find your hotel' });
  await search.getByRole('button', { name: /^Check-in/ }).click();
  await page.locator('[role="gridcell"] button:not(:disabled)').first().click();
  await search.getByRole('button', { name: 'Search hotels' }).click();
  await expect(page).toHaveURL(/checkIn=/);
  expect(JSON.parse(new URL(page.url()).searchParams.get('filters')!)).toMatchObject({
    transfersIncluded: true,
  });
});
