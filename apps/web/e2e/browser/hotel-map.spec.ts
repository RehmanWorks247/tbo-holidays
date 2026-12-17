import { expect, test } from '@playwright/test';

test('changes the map layer, expands the map and updates the selected price without losing the pin', async ({
  page,
}) => {
  const tiles: string[] = [];
  await page.route(
    /^https:\/\/(tile\.openstreetmap\.org|gibs\.earthdata\.nasa\.gov|wmts\.terrascope\.be)\//,
    (route) => {
      tiles.push(new URL(route.request().url()).hostname);
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
      });
    },
  );
  const rooms = encodeURIComponent(JSON.stringify([{ adults: 2, childrenAges: [] }]));
  await page.goto('/preview/hotels?product=hotel-flights&priceView=perPerson&rooms=' + rooms);
  await page.getByRole('button', { name: 'Show on map' }).click();
  const dialog = page.getByRole('dialog');
  const name = 'Servigroup Pueblo Benidorm';
  const pin = dialog.getByRole('button', { name: new RegExp(name) });
  await pin.click();
  const card = dialog.getByRole('link', { name: 'View deal at ' + name });
  await expect(card).toContainText('Flights included');
  await expect(card).toContainText('£375 pp');
  await expect(dialog.getByRole('link', { name: /Open Street View near/ })).toHaveAttribute(
    'href',
    'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=38.542%2C-0.111',
  );
  expect(tiles).toContain('tile.openstreetmap.org');
  expect(tiles).not.toContain('gibs.earthdata.nasa.gov');
  const satellite = dialog.getByRole('button', { name: 'Satellite', exact: true });
  await satellite.click();
  await expect.poll(() => tiles.includes('gibs.earthdata.nasa.gov')).toBe(true);
  await expect(satellite).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: 'Close map' })).toBeVisible();
  const filter = dialog.getByRole('button', { name: 'Filters', exact: true });
  if (await filter.isVisible()) await filter.click();
  await dialog.getByRole('switch', { name: 'Show total price' }).click();
  const show = dialog.getByRole('button', { name: 'Show on map' });
  if (await show.isVisible()) await show.click();
  await expect(card).toBeVisible();
  await expect(card).toContainText('£750');
  await expect(pin).toHaveText('£750');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(satellite).toHaveAttribute('aria-pressed', 'true');
  await dialog
    .getByRole('group', { name: 'Map type' })
    .getByRole('button', { name: 'Map', exact: true })
    .click();
  await expect(satellite).toHaveAttribute('aria-pressed', 'false');
});

test('maps the entire search on demand, selects a hotel off the first page and filters the list', async ({
  page,
}) => {
  let mapRequests = 0;
  let tileRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/hotels/search/map?')) mapRequests++;
  });
  await page.route('https://tile.openstreetmap.org/**', (route) => {
    tileRequests++;
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    });
  });
  await page.goto('/hotels?currency=GBP&pageSize=5');
  const name = 'Qiblatain Crescent House';
  const open = page.getByRole('button', { name: 'View map' });
  await expect(open).toBeVisible();
  await expect(page.locator('article')).toHaveCount(5);
  await expect(page.locator('article').filter({ hasText: name })).toHaveCount(0);
  expect(mapRequests).toBe(0);
  expect(tileRequests).toBe(0);
  await open.click();

  const map = page.getByRole('dialog');
  await expect(map.getByRole('heading', { name: '57 hotels found' })).toBeVisible();
  const picker = map.getByRole('combobox', { name: 'Choose a hotel on the map' });
  await expect(picker.locator('option')).toHaveCount(58);
  expect(mapRequests).toBe(1);
  await expect.poll(() => tileRequests).toBeGreaterThan(0);
  const layer = map.getByRole('region', { name: 'Interactive hotel map' });
  await layer
    .getByRole('button', { name: /hotels nearby/ })
    .first()
    .click();
  const preview = map.getByRole('link', { name: /View deal at/ });
  const initial = await preview.getAttribute('href');
  await map.getByRole('button', { name: 'Next nearby hotel' }).click();
  await expect(preview).not.toHaveAttribute('href', initial!);
  await picker.selectOption({ label: name });
  await expect(preview).toContainText(name);
  await expect(preview).toHaveAttribute('href', /\/hotels\/mock-madinah-06\?/);
  await expect(layer.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
  await map.getByRole('button', { name: 'Close hotel preview' }).click();
  await expect(preview).toHaveCount(0);
  await map.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await map.getByRole('button', { name: 'Fit all hotels' }).click();
  expect(mapRequests).toBe(1);
  const filter = map.getByRole('button', { name: 'Filters', exact: true });
  if (await filter.isVisible()) await filter.click();
  await map.getByPlaceholder('Search by hotel name').fill(name);
  await expect(map.getByRole('heading', { name: '1 hotel found' })).toBeVisible();
  const show = map.getByRole('button', { name: 'Show on map' });
  if (await show.isVisible()) await show.click();
  await layer.getByRole('button', { name }).click();
  await expect(preview).toContainText(name);
  expect(mapRequests).toBe(1);
  await map.getByRole('button', { name: 'Close map' }).click();
  await expect(page.locator('article')).toHaveCount(1);
  await expect(page.locator('article')).toContainText(name);
});

test('zooming into a catalogue cluster retrieves only the visible hotels and preserves the holiday link', async ({
  page,
}) => {
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('https://wmts.terrascope.be/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
    }),
  );
  const hotel = {
    id: '123456',
    name: 'Marina Place',
    latitude: 25.078,
    longitude: 55.13,
    city: 'Dubai',
  };
  const data = { source: 'live', total: 2400 };
  const reply = (body: object) => ({ json: { requestId: 'map-test', data: { ...data, ...body } } });
  await page.route('**/api/v1/hotels/destinations', (route) =>
    route.fulfill(reply({ destinations: [] })),
  );
  await page.route('**/api/v1/hotels/catalog?*', (route) =>
    route.fulfill(
      reply({
        hotels: [{ ...hotel, images: [], facilities: [] }],
        page: 1,
        pageSize: 20,
        totalPages: 120,
        syncing: false,
      }),
    ),
  );
  const requests: URLSearchParams[] = [];
  await page.route('**/api/v1/hotels/catalog/map?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    return route.fulfill(
      reply(
        params.has('north')
          ? { hotels: [hotel], clusters: [], located: 1, total: 1 }
          : {
              hotels: [],
              located: 2399,
              clusters: [
                {
                  latitude: 25.078,
                  longitude: 55.13,
                  south: 25.077,
                  north: 25.079,
                  west: 55.128,
                  east: 55.132,
                  count: 100,
                },
                {
                  latitude: 25.3,
                  longitude: 55.3,
                  south: 25.2,
                  north: 25.4,
                  west: 55.2,
                  east: 55.4,
                  count: 2299,
                },
              ],
            },
      ),
    );
  });
  await page.goto('/holidays?destination=Dubai&rooms=2&nights=4');
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  const map = page.getByRole('dialog');
  await expect(map).toContainText('2,399 on map');
  await map.getByRole('button', { name: 'Zoom in to see 100 hotels' }).click();
  await map.getByRole('button', { name: hotel.name, exact: true }).click();
  await expect(map.getByRole('link', { name: 'View deal at ' + hotel.name })).toHaveAttribute(
    'href',
    '/holidays/123456?destination=Dubai&rooms=2&nights=4',
  );
  await expect(map.getByRole('link', { name: 'View deal at ' + hotel.name })).not.toContainText(
    'From',
  );
  expect(requests.at(-1)?.get('query')).toBe('Dubai');
  expect(Number(requests.at(-1)?.get('south'))).toBeLessThan(hotel.latitude);
  expect(Number(requests.at(-1)?.get('north'))).toBeGreaterThan(hotel.latitude);
  const imagery = page.waitForRequest('https://wmts.terrascope.be/**');
  await map.getByRole('button', { name: 'Satellite' }).click();
  expect(Number(new URL((await imagery).url()).searchParams.get('tilematrix'))).toBe(14);
  await expect(map.getByRole('button', { name: hotel.name })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(map.getByRole('link', { name: /ESA WorldCover/ })).toBeVisible();
  const filters = map.getByRole('button', { name: 'Filters', exact: true });
  if (await filters.isVisible()) await filters.click();
  await expect(map.getByRole('switch')).toHaveCount(0);
  await map.getByRole('button', { name: '4-star hotel' }).click();
  await expect.poll(() => requests.some((query) => query.get('stars') === '4')).toBe(true);
  await map.getByPlaceholder('Search by hotel name').fill('Marina');
  const show = map.getByRole('button', { name: 'Show on map' });
  if (await show.isVisible()) await show.click();
  await expect
    .poll(() =>
      requests.some((query) => query.get('name') === 'Marina' && query.get('stars') === '4'),
    )
    .toBe(true);
  await expect(map.getByRole('button', { name: 'Satellite' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
