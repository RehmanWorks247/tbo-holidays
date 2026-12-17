import type { Hotel } from '@hotel/contracts';
import { expect, type Page, test } from '@playwright/test';

import { mockNoRoomRates } from './holiday-search-helpers';

const property: Hotel = {
  id: '2345',
  name: 'Example Hotel',
  source: 'live',
  images: ['/images/hotels/city-hotel.jpg', '/images/hotels/beach-resort.jpg'],
  facilities: ['Pool', 'Restaurant'],
  description: 'The hotel overlooks the marina.',
  address: '8 Marina Street',
  city: 'Dubai',
  countryCode: 'AE',
  latitude: 25.08,
  longitude: 55.14,
  reviewScore: 8.7,
  reviewCount: 124,
};

async function openHotel(page: Page, hotel: Hotel) {
  await mockNoRoomRates(page);
  await page.route('**/api/v1/hotels/' + hotel.id, (route) =>
    route.fulfill({ json: { requestId: 'property-test', data: hotel } }),
  );
  await page.route('https://www.openstreetmap.org/export/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '' }),
  );
  await page.goto('/holidays/' + hotel.id + '?departureAirports=MAN&rooms=2&nights=7');
  return page.getByRole('complementary', { name: 'Your chosen hotel' });
}

test('opens hotel details, photos, location and review totals without losing the deal', async ({
  page,
}) => {
  const card = await openHotel(page, property);
  const dealUrl = page.url();
  await expect(card).toContainText('8 Marina Street');
  const opener = card.getByRole('button', { name: 'Hotel details' });
  await opener.click();
  const hotel = page.getByRole('dialog', { name: property.name });
  await expect(hotel).toContainText('The hotel overlooks the marina.');
  await expect(hotel.getByRole('listitem')).toHaveText(['Pool', 'Restaurant']);
  await hotel.getByRole('button', { name: 'Photos' }).click();
  await hotel.getByRole('button', { name: 'Next hotel photo' }).click();
  await expect(hotel.getByRole('img', { name: 'Example Hotel 2' })).toBeVisible();
  await hotel.getByRole('button', { name: 'Map', exact: true }).click();
  const map = hotel.getByTitle('Map showing ' + property.name);
  const marker = new URL((await map.getAttribute('src'))!).searchParams.get('marker');
  expect(marker).toBe('25.08,55.14');
  await hotel.getByRole('button', { name: 'Reviews' }).click();
  await expect(hotel).toContainText('8.7/10');
  await expect(hotel).toContainText('124 reviews');
  await page.keyboard.press('Escape');
  await expect(hotel).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page).toHaveURL(dealUrl);
});

test('offers address lookup and honest review information for incomplete hotel records', async ({
  page,
}) => {
  const card = await openHotel(page, {
    id: property.id,
    name: property.name,
    images: [],
    facilities: [],
    address: '1 Main Street',
  });
  await expect(card.getByRole('button', { name: /View photos/ })).toHaveCount(0);
  await card.getByRole('button', { name: 'View map' }).click();
  const hotel = page.getByRole('dialog', { name: property.name });
  await expect(hotel.locator('iframe')).toHaveCount(0);
  const search = hotel.getByRole('link', { name: 'Find the address on OpenStreetMap' });
  expect(new URL((await search.getAttribute('href'))!).searchParams.get('query')).toBe(
    '1 Main Street',
  );
  await hotel.getByRole('button', { name: 'Reviews' }).click();
  await expect(hotel).toContainText('Guest ratings and reviews are currently unavailable');
});
