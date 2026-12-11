import { apiResponseSchema, hotelSearchSuggestionsResponseSchema } from '@hotel/contracts';
import { expect, test } from '@playwright/test';

import { clearPackageAirports, expectHolidayResults } from './holiday-search-helpers';

const realStorefront = process.env.E2E_REAL_LOCATION_WEB_URL;
const january = new Date().getUTCFullYear() + 1 + '-01-14';

test('shows a sourced photo and seasonal highs, then updates departures after a destination change', async ({
  page,
}) => {
  await page.goto('/');
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  const where = form.getByRole('combobox', { name: 'Destination or hotel name' });
  const airport = form.getByRole('combobox', { name: 'Departure airport' });
  const destinations = page.getByRole('group', { name: 'Destinations', exact: true });
  const dubai = destinations.getByRole('option', { name: /^Dubai United Arab Emirates$/ });
  async function selectMonth(value: string) {
    await form.getByRole('button', { name: /Departure date/ }).click();
    await page.getByLabel('Preferred departure date').fill(value);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await where.fill('Dubai');
  }
  await selectMonth(january);
  await expect(dubai).toHaveAccessibleDescription(
    /January typical daytime high in Dubai, 23 degrees Celsius/i,
  );
  await expect(page.getByRole('group', { name: 'Hotels', exact: true })).toBeVisible();
  await expect
    .poll(() =>
      dubai
        .locator('img')
        .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    )
    .toBe(true);
  await where.press('Escape');
  await selectMonth(january.replace('-01-', '-07-'));
  await expect(dubai).toHaveAccessibleDescription(
    /July typical daytime high in Dubai, 39 degrees Celsius/i,
  );
  await dubai.click();
  await clearPackageAirports(page);
  await airport.fill('heath');
  await page.getByRole('option', { name: /London Heathrow LHR/ }).click();
  await airport.fill('man');
  await page.getByRole('option', { name: 'Manchester MAN' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await where.fill('London');
  await destinations.getByRole('option', { name: 'London United Kingdom', exact: true }).click();
  await expect(airport).toHaveValue(/Manchester/);
  await expect(
    form.getByRole('status').filter({ hasText: /London Heathrow.*removed/ }),
  ).toBeVisible();
  await airport.fill('LHR');
  await expect(page.getByRole('option', { name: /Heathrow/ })).toHaveCount(0);
  await airport.fill('EDI');
  await page.getByRole('option', { name: 'Edinburgh EDI' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await form.getByRole('button', { name: 'Search', exact: true }).click();
  await expectHolidayResults(page);
  await expect(page.getByLabel('Compare your departure airports')).toHaveValue('MAN');
  await page.getByLabel('Compare your departure airports').selectOption('EDI');
  await page.getByRole('link', { name: 'Plan a real package enquiry' }).click();
  await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
  const plan = JSON.parse(new URL(page.url()).searchParams.get('plan')!);
  expect(plan).toMatchObject({
    airport: 'EDI',
    additionalAirports: ['MAN'],
    stops: [{ city: 'London' }],
  });
});

test('searches a worldwide city, chooses a real hotel, and preserves its preferred departure and identity', async ({
  page,
}) => {
  await page.goto(realStorefront || '/');
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  const where = form.getByRole('combobox', { name: 'Destination or hotel name' });
  await where.fill('Quetta');
  const satellite = page.getByTitle('Satellite view around Quetta', { exact: true });
  await expect(satellite).toBeVisible();
  const sheetUrl = await satellite.evaluate((element) => {
    return getComputedStyle(element).backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
  });
  expect(sheetUrl).toMatch(/\/satellite\/[a-f0-9]{12}\.webp$/);
  const sheet = await page.request.get(sheetUrl!);
  expect(sheet.status()).toBe(200);
  expect(sheet.headers()['content-type']).toContain('image/webp');
  await where.fill('Nairobi');
  const kenya = page
    .getByRole('group', { name: 'Destinations', exact: true })
    .getByRole('option', { name: /^Nairobi.*Kenya/ })
    .first();
  await expect(kenya).toHaveAccessibleDescription(
    /typical daytime high in Nairobi, \d+ degrees Celsius/,
  );
  await kenya.click();
  await expect(where).toHaveValue(/Nairobi/);
  await where.fill('Tokyo');
  await page
    .getByRole('group', { name: 'Destinations', exact: true })
    .getByRole('option', { name: /^Tokyo\b.*Japan/ })
    .first()
    .click();
  const airport = form.getByRole('combobox', { name: 'Departure airport' });
  await airport.fill('LHR');
  await expect(
    page
      .getByRole('group', { name: 'Published departures for Tokyo' })
      .getByRole('option', { name: 'London Heathrow LHR' }),
  ).toBeVisible();
  await airport.press('Escape');
  await where.fill('Burj Al Arab');
  const burj = page
    .getByRole('group', { name: 'Hotels', exact: true })
    .getByRole('option', { name: /Jumeirah Burj Al Arab.*Dubai.*On request/i });
  await expect(burj).toContainText(/enquir|on request/i);
  await burj.click();
  await clearPackageAirports(page);
  await airport.fill('glas');
  await expect(
    page
      .getByRole('group', { name: 'Published departures for Dubai' })
      .getByRole('option', { name: 'Glasgow GLA' }),
  ).toBeVisible();
  await airport.press('ArrowDown');
  await airport.press('Enter');
  await airport.fill('NCL');
  await page.getByRole('option', { name: 'Newcastle NCL' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await form.getByRole('button', { name: /Departure date/ }).click();
  await page.getByLabel('Preferred departure date').fill(january);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await form.getByRole('button', { name: 'Search', exact: true }).click();
  await expectHolidayResults(page);
  await page.getByRole('link', { name: 'Enquire about this hotel' }).click();
  await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Requested hotel · Jumeirah Burj Al Arab')).toBeVisible();
  await expect(page.getByText('Glasgow or Newcastle')).toBeVisible();
  const enquiry = await page.getByRole('link', { name: 'Request a package' }).getAttribute('href');
  const plan = JSON.parse(new URL(enquiry!, page.url()).searchParams.get('plan')!);
  expect(plan).toMatchObject({
    airport: 'GLA',
    additionalAirports: ['NCL'],
    departure: january,
    stops: [{ city: 'Dubai', countryCode: 'AE', hotelName: 'Jumeirah Burj Al Arab' }],
  });
  expect(plan.stops[0]).not.toHaveProperty('hotelId');
});

if (realStorefront) {
  test('hotel shopping keeps an actual supplier property selected when switching products', async ({
    page,
  }) => {
    await page.goto(realStorefront + '/#hotels-only');
    const form = page.getByRole('form', { name: 'Find your hotel' });
    const where = form.getByRole('combobox', { name: 'Destination or hotel name' });
    const featured = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname.endsWith('/hotels/suggestions') &&
        url.searchParams.get('featured') === 'hotels'
      );
    });
    await where.click();
    const response = await featured;
    expect(response.ok()).toBe(true);
    const { data } = apiResponseSchema(hotelSearchSuggestionsResponseSchema).parse(
      await response.json(),
    );
    const hotel = data.suggestions.find((hit) => hit.type === 'hotel');
    if (data.source !== 'live' || !hotel) throw Error('A supplier catalogue hotel is required.');
    const hotels = form.getByRole('group', { name: 'Hotels', exact: true });
    await hotels.getByRole('option').filter({ hasText: hotel.name }).first().click();
    await page.getByRole('tab', { name: 'Flights + hotel' }).click();
    await expect(page.getByRole('combobox', { name: 'Destination or hotel name' })).toHaveValue(
      `${hotel.name}, ${hotel.destinationName}`,
    );
    await page.getByRole('tab', { name: 'Hotels', exact: true }).click();
    await form.getByRole('button', { name: 'Search hotels' }).click();
    await expect(page).toHaveURL(/\/hotels\?/);
    const search = new URL(page.url()).searchParams;
    expect(search.get('hotelId')).toBe(hotel.id);
    expect(search.get('destination')).toBe(hotel.destinationId);
  });
}
