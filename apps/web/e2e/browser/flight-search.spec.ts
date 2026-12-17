import { expect, test } from '@playwright/test';

test('finds a flight with the selected travellers and cabin and carries it to fare review', async ({
  page,
}) => {
  const day = '2030-09-18';
  const offerId = 'b1f480f0-a943-46b4-b772-e3bce003886b';
  const calls: unknown[] = [];
  await page.route('**/api/v1/flights/search*', async (route) => {
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-headers': 'content-type',
          'access-control-allow-methods': 'POST',
          'access-control-allow-origin': '*',
        },
      });
    calls.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        requestId: 'test',
        data: {
          expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          offers: [
            {
              offerId,
              segments: [
                [
                  {
                    origin: 'LHR',
                    destination: 'JED',
                    departure: day + 'T11:20:00+01:00',
                    arrival: day + 'T19:45:00+03:00',
                    airline: 'Example Air',
                    flightNumber: 'EX10',
                    cabinClass: 'business',
                    fareClass: 'V',
                    checkedBaggage: '30 kg',
                    cabinBaggage: '7 kg',
                  },
                ],
              ],
              price: {
                currency: 'GBP',
                baseAmount: 10000,
                taxAmount: 2000,
                markupAmount: 0,
                feeAmount: 0,
                discountAmount: 0,
                totalAmount: 12000,
              },
              refundable: false,
              isLcc: false,
            },
          ],
        },
      },
    });
  });
  await page.goto('/');
  await page.locator('footer').getByRole('link', { name: 'Search flights', exact: true }).click();
  const form = page.getByRole('form', { name: 'Search flights', exact: true });
  const origin = form.getByRole('combobox', { name: 'From', exact: true });
  await origin.fill('Heathrow');
  await expect(form.locator('datalist option[value="LHR"]')).toHaveCount(1);
  await origin.fill('lhr');
  await form.getByRole('combobox', { name: 'To', exact: true }).fill('JED');
  await form.getByLabel('Depart', { exact: true }).fill(day);
  const party = form.getByRole('button', { name: /Travellers and cabin/ });
  await expect(party).toContainText('1 traveller');
  await party.click();
  await page.getByRole('button', { name: 'Add child', exact: true }).click();
  await page.getByLabel('Cabin', { exact: true }).selectOption('business');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(party).toContainText('2 travellers · Business');
  await form.getByRole('button', { name: 'Search flights' }).click();
  await expect(page.getByRole('heading', { name: '1 flight option', exact: true })).toBeVisible();
  expect(calls).toContainEqual({
    origin: 'LHR',
    destination: 'JED',
    departureDate: day,
    adults: 1,
    children: 1,
    infants: 0,
    cabinClass: 'business',
    currency: 'GBP',
  });
  const results = page.getByRole('region', { name: 'Flight results' });
  await expect(results).toContainText('£120.00');
  await expect(results).toContainText('Cabin · Business · Fare class V');
  await expect(results).toContainText('Checked baggage · 30 kg');
  await expect(results).toContainText('Cabin baggage · 7 kg');
  await expect(results).toContainText('11:20');
  await expect(results).toContainText('19:45');
  const reviewLink = results.getByRole('link', { name: 'Review fare' });
  const href = new URL((await reviewLink.getAttribute('href'))!, page.url());
  expect(href.pathname).toBe('/flights/review');
  expect(href.searchParams.get('offerId')).toBe(offerId);
  expect(href.searchParams.get('returnTo')).toContain('/flights?origin=LHR');
  await results.getByLabel('Refundable fares').check();
  await expect(results).toContainText('No flights match');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('signed-out fare review keeps passenger details protected', async ({ page }) => {
  const reviewPath = '/flights/review?offerId=b1f480f0-a943-46b4-b772-e3bce003886b';
  await page.goto(reviewPath);
  await expect
    .poll(async () => {
      const url = new URL(page.url());
      if (url.pathname.startsWith('/sign-in')) return true;
      return page.getByRole('heading', { name: 'Sign-in is not available yet' }).isVisible();
    })
    .toBe(true);
  await expect(page.getByRole('form', { name: 'Flight booking details' })).toHaveCount(0);
});
