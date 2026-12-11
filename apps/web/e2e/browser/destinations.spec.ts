import { expect, test } from '@playwright/test';

import { openSearchEditor } from './holiday-search-helpers';

test('restore the traveller’s theme and saved Holy City, then browse its hotels', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/Best Holidays/);
  await page.getByRole('button', { name: 'Save Madinah', exact: true }).click();
  await page.getByRole('button', { name: /appearance/i }).click();
  await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await expect(page.getByRole('button', { name: 'Unsave Madinah' })).toBeVisible();
  await page.getByRole('button', { name: 'Umrah', exact: true }).click();
  await expect(page.locator('main article')).toHaveCount(2);
  await page.getByRole('button', { name: 'Explore Madinah', exact: true }).click();
  const link = page.getByRole('dialog').getByRole('link', { name: 'Browse hotels' });
  await expect(link).toHaveAttribute('href', '/hotels?destination=Madinah&currency=GBP');
  await link.click();
  await page.waitForURL(/\/hotels\?/);
  await openSearchEditor(page);
  await expect(page.getByRole('combobox', { name: 'Destination or hotel name' })).toHaveValue(
    'Madinah',
  );
  await expect(page.getByText('Uhud Amber Residence', { exact: true }).first()).toBeVisible();
});

test('open a five-star collection, keep its filter on search and review a family preset', async ({
  page,
}) => {
  await page.goto('/');
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  if (!(await navigation.isVisible()))
    await page.getByRole('button', { name: 'Open navigation' }).click();
  await navigation.getByRole('link', { name: 'Holiday types' }).click();
  await page.getByRole('link', { name: /Five-star hotels/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Five-star hotels');
  await page.getByRole('link', { name: 'Five-star hotels in Dubai' }).click();
  await expect(page).toHaveURL(/\/hotels\?destination=Dubai/);
  await openSearchEditor(page);
  const fiveStarResults = page.getByRole('img', { name: 'Hotel star rating: 5' }).first();
  await expect(fiveStarResults).toBeVisible();
  expect(JSON.parse(new URL(page.url()).searchParams.get('filters')!)).toEqual({
    starRatings: [5],
  });
  await page
    .getByRole('form')
    .getByRole('button', { name: /^Check-in/ })
    .click();
  await page.locator('[role="gridcell"] button:not(:disabled)').first().click();
  await page
    .getByRole('form')
    .getByRole('button', { name: /^Search(?: hotels)?$/ })
    .click();
  await expect(page).toHaveURL(/checkIn=/);
  await expect(fiveStarResults).toBeVisible();
  await expect
    .poll(() => JSON.parse(new URL(page.url()).searchParams.get('filters') ?? 'null'))
    .toEqual({ starRatings: [5] });
  await page.goto('/holiday-types');
  await page.getByRole('link', { name: /Family holidays/ }).click();
  await page.getByRole('link', { name: 'Plan a family stay in Makkah' }).click();
  await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
  const plan = JSON.parse(new URL(page.url()).searchParams.get('plan')!);
  expect(plan.stops).toEqual([{ city: 'Makkah', nights: 5 }]);
  expect(plan.rooms).toEqual([{ adults: 2, childrenAges: [8] }]);
  await page.goto('/holiday-types/all-inclusive');
  await page.getByRole('link', { name: 'Plan an all-inclusive week in Antalya' }).click();
  await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
  expect(JSON.parse(new URL(page.url()).searchParams.get('plan')!).board).toBe('All inclusive');
});

test('start a solo or next-week itinerary and compare dated hotel prices', async ({ page }) => {
  await page.goto('/holiday-types/solo-trips');
  await page.getByRole('link', { name: 'Plan a solo stay in Madinah' }).click();
  await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
  const solo = JSON.parse(new URL(page.url()).searchParams.get('plan')!);
  expect(solo.rooms).toEqual([{ adults: 1, childrenAges: [] }]);
  await page.goto('/holiday-types/last-minute-stays');
  await page.getByRole('link', { name: 'Plan three nights in Dubai next week' }).click();
  await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
  const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  expect(JSON.parse(new URL(page.url()).searchParams.get('plan')!).departure).toBe(nextWeek);
  let releaseCatalogue!: () => void;
  const catalogueGate = new Promise<void>((resolve) => {
    releaseCatalogue = resolve;
  });
  await page.route('**/api/v1/hotels/destinations', async (route) => {
    await catalogueGate;
    await route.continue();
  });
  await page.goto('/holiday-types/budget-stays', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('combobox', { name: 'Where to?' })).toHaveValue('Dubai');
  const submit = page.getByRole('button', { name: 'Search hotels', exact: true });
  await expect(submit).toBeDisabled();
  releaseCatalogue();
  await expect(submit).toBeEnabled();
  const api = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/hotels/search' && url.searchParams.get('sort') === 'price-asc';
  });
  await page.getByRole('button', { name: 'Search hotels', exact: true }).click();
  await expect(page).toHaveURL(/sort=price-asc/);
  expect(new URL(page.url()).searchParams.get('checkIn')).toBe(nextWeek);
  const rates = (await (await api).json()).data.hotels as {
    rates: { price: { totalAmount: number } }[];
  }[];
  const prices = rates.map(({ rates: offers }) =>
    Math.min(...offers.map((offer) => offer.price.totalAmount)),
  );
  expect(prices.length).toBeGreaterThan(1);
  expect(prices).toEqual([...prices].sort((a, b) => a - b));
  await expect(page.getByRole('combobox', { name: 'Sort hotels' })).toHaveValue('price-asc');
});
