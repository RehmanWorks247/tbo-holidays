import { expect, test } from '@playwright/test';

test.beforeEach(async ({ request }) => {
  const response = await request.get('http://localhost:4115/api/v1/hotels/destinations');
  expect((await response.json()).data.source).toBe('mock');
});

test('review, edit and reopen a two-city itinerary from the homepage', async ({ page }) => {
  await page.goto('/');
  await page.locator('footer').getByRole('link', { name: 'Plan a two-city trip' }).click();
  await expect(page).toHaveURL(/\/holidays\?planner=1$/);
  const planner = page.getByRole('form', { name: 'Plan your holiday' });
  await planner.getByRole('combobox', { name: 'Departure airport' }).fill('MAN');
  await page.getByRole('option', { name: /Manchester/ }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const year = new Date().getUTCFullYear() + 2;
  await page.getByLabel('Departure date').fill(year + '-08-28');
  await page.getByLabel('Nights in first city').fill('5');
  await page.getByLabel('Include airport transfers').check();
  await page.getByRole('button', { name: 'Review itinerary' }).click();
  await expect(page.getByRole('heading', { name: 'Your itinerary' })).toBeVisible();
  await expect(
    page.getByText(new RegExp('28 Aug ' + year + ' – 2 Sep(?:t)? ' + year + ' · 5 nights')),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Browse hotels in Madinah' })).toContainText(
    'Madinah',
  );
  const hotelLink = await page
    .getByRole('link', { name: 'Browse hotels in Madinah' })
    .getAttribute('href');
  const leg = new URL(hotelLink!, page.url()).searchParams;
  expect(leg.get('checkIn')).toBe(year + '-09-02');
  expect(leg.get('checkOut')).toBe(year + '-09-05');
  expect(JSON.parse(leg.get('rooms')!)).toEqual([{ adults: 2, childrenAges: [] }]);
  const savedUrl = page.url();
  await page.reload();
  await expect(page.getByText(/Airport transfers requested/)).toBeVisible();
  await page.getByRole('button', { name: 'Edit itinerary' }).click();
  await page.getByRole('button', { name: 'Remove second destination' }).click();
  await page.getByLabel('First destination').fill('Dubai');
  await page
    .getByRole('group', { name: 'Destinations', exact: true })
    .getByRole('option', { name: /^Dubai\b/ })
    .click();
  await page.getByRole('button', { name: 'Review itinerary' }).click();
  await expect(page.getByRole('link', { name: 'Browse hotels in Dubai' })).toBeVisible();
  await page.goto(savedUrl);
  await page.getByRole('link', { name: 'Request a package' }).click();
  await expect(page).toHaveURL(/\/account\/enquiries\?plan=/);
  await expect(page.getByRole('button', { name: 'Send enquiry' })).toHaveCount(0);
});

test('apply hotel filters, sort, compare and inspect map locations', async ({ page }, info) => {
  await page.goto('/hotels?destination=dubai');
  const mobile = info.project.name === 'mobile';
  const filter = page.locator(mobile ? '#mobile-transfers' : '#desktop-transfers');
  if (mobile)
    await page
      .getByRole('button', { name: /^Filters(?: \d+)?$/i })
      .first()
      .click();
  const budget = page
    .getByRole('button', { name: 'Per traveller', exact: true })
    .filter({ visible: true });
  await budget.click();
  await expect(budget).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/per-traveller/);
  await filter.click();
  await expect(filter).toBeChecked();
  if (mobile)
    await page
      .getByRole('button', { name: /show.*(hotel|result)|apply|done/i })
      .last()
      .click();
  await expect(page).toHaveURL(/transfersIncluded/);
  await expect(page.locator('article').first()).toContainText('for the whole stay');
  await page.getByRole('combobox', { name: 'Sort hotels' }).selectOption('price-asc');
  await expect(page).toHaveURL(/sort=price-asc/);
  const hotelChoices = page.getByRole('checkbox', { name: /^Compare / });
  await expect(hotelChoices.nth(1)).toBeVisible();
  await hotelChoices.nth(0).check();
  await hotelChoices.nth(1).check();
  await page.getByRole('button', { name: /Compare hotels/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Compare your hotels');
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveCount(3);
  await expect(page.getByRole('rowheader', { name: 'Average per traveller' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  const secondName = await page.locator('article h2 a').nth(1).innerText();
  const secondUrl = await page.locator('article h2 a').nth(1).getAttribute('href');
  await page.getByRole('button', { name: 'View map' }).click();
  const map = page.getByRole('dialog');
  const pin = map
    .getByRole('region', { name: 'Interactive hotel map' })
    .getByRole('button')
    .first();
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(map.getByRole('link', { name: /View deal at/ })).toContainText(' pp');
  await map
    .getByRole('combobox', { name: 'Choose a hotel on the map' })
    .selectOption({ label: secondName });
  await expect(map.getByRole('link', { name: 'View deal at ' + secondName })).toHaveAttribute(
    'href',
    secondUrl!,
  );
  await page.keyboard.press('Escape');
  await page.locator('article h2 a').first().click();
  await expect(page).toHaveURL(/\/hotels\/[^?]+\?/);
  await expect(page.getByRole('main')).toContainText(/room/i);
});

test('explore a sample room and reach the payment boundary', async ({ page }) => {
  await page.goto('/preview/hotels?product=hotel-flights');
  await page.locator('article h2 a, article h3 a').first().click();
  await expect(page).toHaveURL(/\/preview\/hotels\/[^?]+\?/);
  const rooms = page.getByRole('region', { name: 'Choose room and board basis' });
  await rooms
    .getByRole('link', { name: /^Continue with/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/preview\/checkout\?/);
  await page.getByRole('button', { name: 'Continue to passengers' }).click();
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(page.getByRole('heading', { name: 'Passenger details' })).toBeVisible();
  const firstNames = page.getByLabel('First name', { exact: true });
  for (let i = 0; i < (await firstNames.count()); i++) {
    await firstNames.nth(i).fill('Sample');
    await page.getByLabel('Surname', { exact: true }).nth(i).fill('Traveller');
  }
  await page.getByLabel('Contact number').fill('+447700900123');
  await page.getByLabel('Email address').fill('sample@example.invalid');
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(
    page.getByRole('heading', { name: 'Choose a payment method', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pay £/ })).toBeDisabled();
  await expect(page.getByText(/no payment is taken/i)).toBeVisible();
});
