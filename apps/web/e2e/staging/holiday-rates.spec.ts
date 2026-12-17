import {
  apiErrorSchema,
  apiResponseSchema,
  dateOnlySchema,
  flightSearchRequestSchema,
  flightSearchResponseSchema,
  formatMinorAmount,
  hotelSearchResponseSchema,
} from '@hotel/contracts';
import { expect, test } from '@playwright/test';

import { clearPackageAirports } from '../browser/holiday-search-helpers';

const expected = process.env.E2E_TBO_AIR_EXPECTED;
test.use({ timezoneId: 'Asia/Karachi' });

test('prices a Hurghada holiday and checks the Gatwick return search with TBO Air', async ({
  page,
}) => {
  test.skip(!expected, 'Set E2E_TBO_AIR_EXPECTED to fares or authentication-failed to check Air.');
  expect(['fares', 'authentication-failed']).toContain(expected);
  const date = dateOnlySchema.parse(
    process.env.E2E_TBO_HOTEL_CHECK_IN ??
      new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
  );
  const checkOut = new Date(Date.parse(date) + 2 * 86_400_000).toISOString().slice(0, 10);
  const hotel = 'JAZ Aquamarine';
  await page.goto('/');
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  await form.getByRole('combobox', { name: 'Destination or hotel name' }).fill(hotel);
  await form
    .getByRole('group', { name: 'Hotels', exact: true })
    .getByRole('option')
    .filter({ has: page.getByText(hotel, { exact: true }), hasText: 'Hurghada' })
    .click();
  await clearPackageAirports(page);
  await form.getByRole('combobox', { name: 'Departure airport' }).fill('LGW');
  await page.getByRole('option', { name: /Gatwick/ }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await form.getByLabel('Number of nights').selectOption('2');
  await form.getByRole('button', { name: /Departure date/ }).click();
  await page.getByLabel('Preferred departure date').fill(date);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const [rooms] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname.endsWith('/hotels/search') && url.searchParams.get('hotelId') === '1287473'
      );
    }),
    form.getByRole('button', { name: 'Search', exact: true }).click(),
  ]);
  const search = new URL(rooms.url()).searchParams;
  expect(search.get('nationality')).toBe(process.env.E2E_VISITOR_COUNTRY ?? 'PK');
  expect(search.get('checkIn')).toBe(date);
  expect(search.get('checkOut')).toBe(checkOut);
  expect(rooms.ok()).toBe(true);
  const inventory = apiResponseSchema(hotelSearchResponseSchema).parse(await rooms.json()).data;
  expect(inventory.metadata?.source).toBe('live');
  expect(inventory.hotels[0]?.hotel.name).toBe(hotel);
  const rates = inventory.hotels[0]!.rates;
  expect(rates.length).toBeGreaterThan(0);
  const card = page.getByRole('article', { name: hotel, exact: true });
  const preview = card.locator('img').first();
  await card.scrollIntoViewIfNeeded();
  await expect(preview).toBeVisible();
  await expect
    .poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  const [flight] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/flights/search'),
    ),
    card.getByRole('link', { name: 'View deal', exact: true }).click(),
  ]);
  expect(flightSearchRequestSchema.parse(flight.request().postDataJSON())).toMatchObject({
    origin: 'LGW',
    destination: 'HRG',
    departureDate: date,
    returnDate: checkOut,
    adults: 2,
    children: 0,
    infants: 0,
  });
  const url = new URL(page.url());
  expect(url.pathname).toBe('/holidays/1287473');
  expect(url.searchParams.has('nationality')).toBe(false);
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  await expect(summary.getByRole('combobox', { name: 'Room and board' })).toBeVisible();
  if (expected === 'authentication-failed') {
    expect(flight.status()).toBe(503);
    expect(apiErrorSchema.parse(await flight.json()).code).toBe('FLIGHT_AUTHENTICATION_FAILED');
    await expect(summary).toContainText('could not sign in to the airline supplier');
    await expect(summary.getByRole('button', { name: 'Retry flight search' })).toBeVisible();
    await expect(summary).toContainText(
      formatMinorAmount(
        Math.min(...rates.map((rate) => rate.price.totalAmount)),
        rates[0]!.price.currency,
        'en-GB',
      ),
    );
    await summary.getByRole('link', { name: 'Continue with hotel only' }).click();
    await expect(page).toHaveURL(
      (next) =>
        next.pathname === '/hotels/1287473' &&
        next.searchParams.get('checkIn') === date &&
        next.searchParams.get('checkOut') === checkOut &&
        !next.searchParams.has('nationality'),
    );
    const options = page.getByRole('region', { name: 'Choose room and board basis' });
    await expect(options.getByRole('link', { name: 'Add flights' }).first()).toBeVisible();
    console.log(
      'TBO Air authentication failure confirmed before fares. Hotel rates remain available.',
    );
    return;
  }
  expect(flight.ok()).toBe(true);
  const fares = apiResponseSchema(flightSearchResponseSchema).parse(await flight.json()).data;
  expect(fares.environment).toBe('staging');
  expect(fares.offers.length).toBeGreaterThan(0);
  await expect(summary.getByRole('link', { name: 'Change flights' })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Flight results' }).getByRole('article').first(),
  ).toBeVisible();
});
