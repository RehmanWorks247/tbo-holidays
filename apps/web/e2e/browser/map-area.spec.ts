import { expect, test } from '@playwright/test';

test('opens a holiday map link, counts the visible area and returns to the full search', async ({
  page,
}) => {
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    }),
  );
  const query = '?nights=7&rooms=2&date=2027-12-04&flexibility=0&sort=POPULAR';
  await page.goto('/holidays/maps/' + query);

  const dialog = page.getByRole('dialog');
  const count = dialog.getByRole('heading', { name: /holidays? found$/ });
  const map = dialog.getByRole('region', { name: 'Interactive hotel map' });
  const pins = map.getByRole('button');
  const all = '9 holidays found';
  await expect(count).toHaveText(all);
  await expect(pins.first()).toBeVisible();
  const prices = await pins.allTextContents();
  expect(prices.length).toBeLessThanOrEqual(25);
  for (const price of prices) expect(price).toMatch(/^£[\d,]+(?:\.\d{2})? pp$/);

  await map
    .getByRole('button', { name: /hotels nearby/ })
    .first()
    .click();
  await dialog.getByRole('button', { name: 'Zoom to nearby hotels' }).click();
  await expect(count).toHaveText(/^[1-8] holidays? found$/);
  await expect(pins.first()).toBeVisible();
  expect(await pins.count()).toBeLessThanOrEqual(25);

  await dialog.getByRole('button', { name: 'Fit all hotels' }).click();
  await expect(count).toHaveText(all);
  // The centre of the sample destinations lies between the European and Gulf hotels.
  const zoom = dialog.getByRole('button', { name: 'Zoom in', exact: true });
  for (let step = 0; step < 3; step++) await zoom.click();
  await expect(count).toHaveText('0 holidays found');
  await expect(pins).toHaveCount(0);
  const empty = dialog.getByRole('status').filter({ hasText: 'No hotels in this area.' });
  await empty.getByRole('button', { name: 'Reset view' }).click();
  await expect(count).toHaveText(all);
  await expect(pins.first()).toBeVisible();

  await dialog.getByRole('button', { name: 'Close map' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL((url) => url.pathname === '/holidays' && url.search === query);
  await expect(page.getByRole('heading', { name: all })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(9);
});

test('checks area prices in one batch and never repeats a price lookup when the map moves', async ({
  page,
}) => {
  const query = '?nights=7&rooms=2&date=2027-12-04&flexibility=0&sort=POPULAR';
  const hotel = { id: '101', name: 'Seaside Villa', latitude: 36.8, longitude: 8.5, starRating: 4 };
  const reply = (data: object) => ({
    json: { requestId: 'area-test', data: { source: 'live', ...data } },
  });
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    }),
  );
  await page.route('**/api/v1/hotels/destinations', (route) =>
    route.fulfill(reply({ destinations: [] })),
  );
  await page.route('**/api/v1/hotels/catalog?*', (route) =>
    route.fulfill(
      reply({
        hotels: [{ ...hotel, images: [], facilities: [] }],
        total: 3000,
        page: 1,
        pageSize: 20,
        totalPages: 150,
        syncing: false,
      }),
    ),
  );
  let movements = 0;
  const requests: unknown[] = [];
  await page.route('**/api/v1/hotels/catalog/map?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.has('north')).toBe(true);
    movements++;
    const count = movements === 1 ? 645 : 111;
    return route.fulfill(
      reply({
        total: count,
        located: count,
        starCounts: { 4: count },
        hotels: [],
        clusters: [
          {
            representativeId: hotel.id,
            count,
            latitude: hotel.latitude,
            longitude: hotel.longitude,
            south: 36.7,
            north: 36.9,
            west: 8.4,
            east: 8.6,
          },
        ],
      }),
    );
  });
  await page.route('**/api/v1/hotels/search/map/prices', (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 2) {
      return route.fulfill({
        status: 422,
        json: {
          code: 'SUPPLIER_CURRENCY_MISMATCH',
          message: 'Only EUR is available.',
          details: { availableCurrency: 'EUR' },
        },
      });
    }
    return route.fulfill(
      reply({
        total: 1,
        located: 1,
        clusters: [],
        hotels: [
          {
            ...hotel,
            price: { currency: requests.length === 1 ? 'GBP' : 'EUR', totalAmount: 39800 },
            averagePerTraveller: 19900,
          },
        ],
      }),
    );
  });
  await page.goto('/holidays/maps' + query);
  const dialog = page.getByRole('dialog').first();
  await expect(dialog.getByRole('heading', { name: '645 hotels found' })).toBeVisible();
  expect(requests).toHaveLength(0);
  await page.getByRole('button', { name: 'Check prices in this area' }).click();
  await expect(page.getByRole('searchbox', { name: 'Search countries' })).toHaveCount(0);
  const pin = dialog.getByRole('button', { name: /Seaside Villa/ });
  await expect(pin).toHaveText('£199 pp');
  expect(requests).toMatchObject([
    {
      hotelIds: ['101'],
      checkIn: '2027-12-04',
      checkOut: '2027-12-11',
      rooms: [{ adults: 2, childrenAges: [] }],
      nationality: 'GB',
    },
  ]);
  await pin.click();
  const deal = dialog.getByRole('link', { name: 'View deal at Seaside Villa' });
  await expect(deal).toContainText('£199 pp');
  const filters = dialog.getByRole('button', { name: 'Filters', exact: true });
  if (await filters.isVisible()) await filters.click();
  await dialog.getByRole('switch', { name: 'Show total price' }).click();
  const show = dialog.getByRole('button', { name: 'Show on map' });
  if (await show.isVisible()) await show.click();
  await expect(pin).toHaveText('£398');
  await expect(deal).toContainText('£398');
  await dialog.getByRole('button', { name: 'Close hotel preview' }).click();
  await dialog.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: '111 hotels found' })).toBeVisible();
  await expect(pin).toHaveText('£398');
  expect(requests).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Check prices in this area' }).click();
  await expect(dialog.getByRole('button', { name: 'Check prices in EUR' })).toBeVisible();
  expect(requests).toHaveLength(2);
  await dialog.getByRole('button', { name: 'Check prices in EUR' }).click();
  await expect(pin).toHaveText('€398');
  expect(requests.at(-1)).toMatchObject({ currency: 'EUR' });
});
