import { expect, test } from '@playwright/test';

for (const product of ['hotels', 'holidays']) {
  test(`${product} gallery expands a single cover without leaving the results`, async ({
    page,
  }) => {
    const first = 'https://photos.example.test/entrance.jpg';
    const second = 'https://photos.example.test/rooms.jpg';
    const third = 'https://photos.example.test/garden.jpg';
    const broken = 'https://photos.example.test/broken.jpg';
    const hotel = {
      id: '123456',
      name: 'Marina Courtyard',
      city: 'Dubai',
      countryCode: 'AE',
      source: 'live',
      images: [first],
      facilities: [],
    };
    const reply = (data: unknown) => ({ json: { requestId: 'gallery-test', data } });
    let details = 0;
    await page.route('**/api/v1/hotels/destinations', (route) =>
      route.fulfill(
        reply({ source: 'live', destinations: [{ id: '42', name: 'Dubai', countryCode: 'AE' }] }),
      ),
    );
    await page.route('**/api/v1/hotels/search?**', (route) =>
      route.fulfill(reply({ hotels: [{ hotel, rates: [] }] })),
    );
    await page.route('**/api/v1/hotels/' + hotel.id, (route) => {
      details++;
      return route.fulfill(reply({ ...hotel, images: [first, broken, second, third] }));
    });
    await page.route('**/api/v1/flights/search*', (route) =>
      route.fulfill(reply({ expiresAt: new Date(Date.now() + 600000).toISOString(), offers: [] })),
    );
    await page.route('https://photos.example.test/*', (route) =>
      route.request().url() === broken
        ? route.fulfill({ status: 404 })
        : route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="green"/></svg>',
          }),
    );

    const year = new Date().getFullYear() + 1;
    const date = year + '-02-02';
    const query = new URLSearchParams({ destination: '42', currency: 'GBP' });
    if (product === 'hotels') {
      query.set('checkIn', date);
      query.set('checkOut', year + '-02-09');
      query.set('rooms', JSON.stringify([{ adults: 2, childrenAges: [] }]));
    } else {
      query.set('date', date);
      query.set('rooms', '2');
      query.set('nights', '7');
      query.set('departureAirports', 'LGW');
    }

    await page.goto('/' + product + '?' + query);
    const card = page.getByRole('article', { name: hotel.name });
    const open = card.getByRole('button', { name: 'See all photos of ' + hotel.name });
    await expect(open).toBeVisible();
    const search = page.url();
    await expect(card.getByText('1 / 1')).toBeVisible();
    expect(details).toBe(0);

    await open.click();
    const modal = page.getByRole('dialog', { name: hotel.name });
    const image = modal.getByRole('img');
    await expect(modal.getByText('Hotel photos · 1 of 4')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(image).toHaveAttribute('src', second);
    await expect(modal.getByText('Hotel photos · 2 of 3')).toBeVisible();
    await page.keyboard.press('End');
    await expect(image).toHaveAttribute('src', third);
    await modal.getByRole('button', { name: 'Next photo of ' + hotel.name }).click();
    await expect(image).toHaveAttribute('src', first);
    await modal.getByRole('button', { name: 'Show photo 3' }).click();
    await expect(image).toHaveAttribute('src', third);
    const touch = { pointerId: 7, pointerType: 'touch', isPrimary: true, clientY: 100 };
    await image.dispatchEvent('pointerdown', { ...touch, clientX: 82 });
    await image.dispatchEvent('pointerup', { ...touch, clientX: 178 });
    await expect(image).toHaveAttribute('src', second);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(card.getByText('2 / 3')).toBeVisible();
    await expect(page).toHaveURL(search);
    await open.click();
    await expect(image).toHaveAttribute('src', second);
    await modal.getByRole('button', { name: 'Close photo gallery' }).click();
    expect(details).toBe(1);
  });
}
