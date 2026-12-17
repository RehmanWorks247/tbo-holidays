import { expect, test } from '@playwright/test';

test.use({ timezoneId: 'Asia/Karachi', locale: 'en-GB' });

for (const product of ['hotels', 'holidays']) {
  test(`${product} results request local rates and skip broken gallery photos`, async ({
    page,
  }) => {
    // The Hotels route also needs a seeded ID for its server-rendered page.
    const hotel = {
      id: product === 'hotels' ? 'mock-dubai-01' : '123456',
      name: 'Marina Courtyard',
      city: 'Dubai',
      countryCode: 'AE',
      source: 'live',
      images: [],
      facilities: [],
    };
    const broken = 'https://photos.example.test/missing.jpg';
    const working = 'https://photos.example.test/garden.jpg';
    const reply = (data: unknown) => ({ json: { requestId: 'hotel-photos', data } });
    const countries = new Set<string | null>();
    let details = 0;
    let failed = 0;
    await page.route('**/api/v1/hotels/destinations', (route) =>
      route.fulfill(
        reply({ source: 'live', destinations: [{ id: '42', name: 'Dubai', countryCode: 'AE' }] }),
      ),
    );
    await page.route('**/api/v1/hotels/search?**', (route) => {
      countries.add(new URL(route.request().url()).searchParams.get('nationality'));
      return route.fulfill(reply({ hotels: [{ hotel, rates: [] }] }));
    });
    await page.route('**/api/v1/hotels/' + hotel.id, (route) => {
      details++;
      return route.fulfill(reply({ ...hotel, images: [broken, working] }));
    });
    await page.route('**/api/v1/flights/search*', (route) =>
      route.fulfill(reply({ expiresAt: new Date(Date.now() + 600000).toISOString(), offers: [] })),
    );
    await page.route(broken, (route) => {
      failed++;
      return route.fulfill({ status: 404 });
    });
    await page.route(working, (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="green"/></svg>',
      }),
    );

    const year = new Date().getFullYear() + 1;
    const date = year + '-01-22';
    const query = new URLSearchParams({ destination: '42', nationality: 'US', currency: 'GBP' });
    if (product === 'hotels') {
      query.set('checkIn', date);
      query.set('checkOut', year + '-01-29');
      query.set('rooms', JSON.stringify([{ adults: 2, childrenAges: [] }]));
    } else {
      query.set('date', date);
      query.set('rooms', '2');
      query.set('nights', '7');
      query.set('departureAirports', 'LGW');
    }

    await page.goto('/' + product + '?' + query);
    const card = page.getByRole('article', { name: hotel.name });
    const preview = card.getByRole('link', { name: 'View ' + hotel.name });
    await preview.scrollIntoViewIfNeeded();
    await expect(preview.locator('img')).toHaveAttribute('src', working);
    await expect(preview.locator('img')).toHaveJSProperty('naturalWidth', 100);
    expect(failed).toBeGreaterThan(0);
    expect(countries).toEqual(new Set(['PK']));
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(card.locator('a[href*="nationality" i]')).toHaveCount(0);

    await preview.click();
    await expect(page).toHaveURL((url) => url.pathname === '/' + product + '/' + hotel.id);
    const cover = page.getByRole('button', { name: 'View photos of ' + hotel.name });
    await expect(cover.locator('img')).toHaveAttribute('src', working);
    await cover.click();
    const gallery = page.getByRole('region', { name: 'Hotel photo gallery' });
    await expect(gallery.locator('img')).toHaveAttribute('src', working);
    await expect(gallery.locator('img')).toHaveJSProperty('naturalWidth', 100);
    expect(details).toBe(1);
    expect(countries).toEqual(new Set(['PK']));
  });
}
