import {
  apiResponseSchema,
  currencySchema,
  dateOnlySchema,
  formatMinorAmount,
  hotelSearchResponseSchema,
  hotelSearchSuggestionsResponseSchema,
} from '@hotel/contracts';
import { expect, type Page, type Response, test } from '@playwright/test';

const hotelName = process.env.E2E_TBO_HOTEL_NAME?.trim();
const city = process.env.E2E_TBO_HOTEL_CITY?.trim();
const expectedCurrency = currencySchema.optional().parse(process.env.E2E_TBO_HOTEL_CURRENCY);
const configuredCheckIn = dateOnlySchema.optional().parse(process.env.E2E_TBO_HOTEL_CHECK_IN);
const nights = 2;

async function chooseCheckIn(page: Page, checkIn: Date) {
  const dateLabel = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
  const monthLabel = new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const calendar = page.getByRole('dialog', { name: 'Check-in' });
  const today = new Date();
  const monthsAhead =
    (checkIn.getUTCFullYear() - today.getUTCFullYear()) * 12 +
    checkIn.getUTCMonth() -
    today.getUTCMonth();
  for (let i = 0; i < monthsAhead; i++)
    await calendar.getByRole('button', { name: 'Go to the next month' }).click();
  const targetMonth = calendar.getByRole('grid', { name: monthLabel.format(checkIn) });
  await targetMonth.getByRole('button', { name: dateLabel.format(checkIn), exact: true }).click();
}

test('select an imported hotel, add dates, and view its supplier room rates', async ({ page }) => {
  if (!hotelName) throw new Error('Set E2E_TBO_HOTEL_NAME to an exact imported property name.');
  const checkIn = configuredCheckIn
    ? new Date(configuredCheckIn + 'T00:00:00Z')
    : new Date(Date.now() + 30 * 86_400_000);
  const checkOut = new Date(checkIn.getTime() + nights * 86_400_000);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Hotels', exact: true }).click();
  const form = page.getByRole('form', { name: 'Find your hotel' });
  const where = form.getByRole('combobox', { name: 'Destination or hotel name' });
  const query = hotelName.slice(0, 80);
  const [suggestions] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname.endsWith('/hotels/suggestions') && url.searchParams.get('query') === query
      );
    }),
    where.fill(query),
  ]);
  expect(suggestions.ok()).toBe(true);
  const { data } = apiResponseSchema(hotelSearchSuggestionsResponseSchema).parse(
    await suggestions.json(),
  );
  expect(data.source).toBe('live');
  const matching = data.suggestions.filter(
    (hit) =>
      hit.type === 'hotel' && hit.name === hotelName && (!city || hit.destinationName === city),
  );
  expect(matching, 'Supply a unique property and its city if names overlap').toHaveLength(1);
  const selected = matching[0]!;
  const option = form
    .getByRole('group', { name: 'Hotels', exact: true })
    .getByRole('option')
    .filter({
      has: page.getByText(selected.name, { exact: true }),
      hasText: selected.destinationName,
    });
  await option.click();
  await expect(where).toHaveValue(`${selected.name}, ${selected.destinationName}`);
  await form.getByRole('combobox', { name: 'Length of stay' }).selectOption(String(nights));
  await form.getByRole('button', { name: /^Check-in/ }).click();
  await chooseCheckIn(page, checkIn);
  await form.getByRole('button', { name: /^Rooms/ }).click();
  await expect(page.locator('input[name=nationality]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => {
        const url = new URL(r.url());
        return (
          url.pathname.endsWith('/hotels/search') && url.searchParams.get('hotelId') === selected.id
        );
      },
      {
        timeout: 100_000,
      },
    ),
    form.getByRole('button', { name: 'Search hotels', exact: true }).click(),
  ]);
  await expect(page.getByRole('searchbox', { name: 'Search countries' })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has('nationality')).toBe(false);
  const requested = new URL(response.url()).searchParams;
  expect(requested.get('hotelId')).toBe(selected.id);
  expect(requested.get('nationality')).toBe(process.env.E2E_VISITOR_COUNTRY ?? 'GB');
  expect(requested.get('destination')).toBe(selected.destinationId);
  expect(requested.get('checkIn')).toBe(checkIn.toISOString().slice(0, 10));
  expect(requested.get('checkOut')).toBe(checkOut.toISOString().slice(0, 10));
  const currency = currencySchema.parse(requested.get('currency'));
  if (expectedCurrency) expect(currency).toBe(expectedCurrency);
  expect(response.ok(), `Hotel availability returned HTTP ${response.status()}`).toBe(true);
  const result = apiResponseSchema(hotelSearchResponseSchema).parse(await response.json()).data;
  expect(result.metadata?.source).toBe('live');
  expect(result.hotels.map((entry) => entry.hotel.id)).toEqual([selected.id]);
  expect(
    result.hotels[0]!.rates.length,
    'This hotel needs at least one available staging room for the test stay',
  ).toBeGreaterThan(0);

  const resultCard = page.getByRole('article', { name: selected.name, exact: true });
  const preview = resultCard.locator('img').first();
  await resultCard.scrollIntoViewIfNeeded();
  await expect(preview).toBeVisible();
  await expect
    .poll(() => preview.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);

  // The property may reuse the inventory or fetch fresher offers for this exact stay.
  let roomResponse = response;
  const recordRoomResponse = (candidate: Response) => {
    const url = new URL(candidate.url());
    if (
      url.pathname.endsWith('/hotels/search') &&
      ['hotelId', 'destination', 'checkIn', 'checkOut', 'nationality', 'rooms', 'currency'].every(
        (key) => url.searchParams.get(key) === requested.get(key),
      )
    )
      roomResponse = candidate;
  };
  page.on('response', recordRoomResponse);
  await resultCard.getByRole('link', { name: selected.name, exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/hotels/' + selected.id);
  await expect(page.getByRole('heading', { level: 1, name: selected.name })).toBeVisible();
  const rooms = page.getByRole('region', { name: 'Choose room and board basis' });
  const stagingNotice = rooms.getByRole('note').filter({ hasText: /TBO staging/ });
  await expect(stagingNotice).toBeVisible();
  const stagingDisabled = (await stagingNotice.innerText()).includes('Hotel booking is disabled');
  if (!stagingDisabled)
    await expect(stagingNotice).toContainText('Any booking confirmation is for testing only');
  const cards = rooms.getByRole('article');
  await expect(cards.first().getByRole('link', { name: 'Add flights' })).toBeVisible();
  page.off('response', recordRoomResponse);
  expect(roomResponse.ok()).toBe(true);
  const inventory = apiResponseSchema(hotelSearchResponseSchema).parse(
    await roomResponse.json(),
  ).data;
  expect(inventory.hotels.map((row) => row.hotel.id)).toEqual([selected.id]);
  const { rates } = inventory.hotels[0]!;
  const byId = new Map(rates.map((rate) => [rate.rateId, rate]));
  expect(byId.size).toBe(rates.length);
  const more = rooms.getByRole('button', { name: 'Show more', exact: true });
  await expect(cards).toHaveCount(Math.min(3, rates.length));
  for (let shown = 3; shown < rates.length; shown += 3) {
    await more.click();
    await expect(cards).toHaveCount(Math.min(shown + 3, rates.length));
  }
  await expect(more).toHaveCount(0);
  const seen = new Set<string>();
  for (const card of await cards.all()) {
    const packageHref = await card.getByRole('link', { name: 'Add flights' }).getAttribute('href');
    const id = new URL(packageHref!, page.url()).searchParams.get('dealRoom');
    const rate = byId.get(id ?? '');
    if (!id || !rate || seen.has(id))
      throw new Error('A displayed room must identify one distinct API offer.');
    seen.add(id);
    const name = rate.terms?.roomNames.join(' + ') || rate.roomName;
    await expect(card.getByRole('heading', { name, exact: true })).toBeVisible();
    // A board label such as "Room Only" may also appear in the rate inclusions.
    if (rate.mealType)
      await expect(
        card.getByText(rate.mealType.replaceAll('_', ' '), { exact: true }).first(),
      ).toBeVisible();
    expect(rate.price.currency).toBe(currency);
    const total = formatMinorAmount(rate.price.totalAmount, currency, 'en-GB');
    await expect(card.getByText(total + ' total', { exact: true })).toBeVisible();
    if (stagingDisabled) {
      await expect(
        card.getByRole('button', { name: 'Booking disabled in staging' }),
      ).toBeDisabled();
      await expect(card.getByRole('link', { name: /^Continue with / })).toHaveCount(0);
    } else {
      const proceed = card.getByRole('link', { name: 'Continue with ' + name, exact: true });
      await expect(proceed).toBeVisible();
      const checkout = new URL((await proceed.getAttribute('href'))!, page.url());
      expect(checkout.pathname).toBe('/checkout');
      expect(checkout.searchParams.get('rateId')).toBe(id);
      expect(checkout.searchParams.get('check')).toBe('1');
    }
  }
  expect(seen.size).toBe(rates.length);
  await page.goto('/');
  const recent = page.getByRole('region', { name: 'Recently viewed hotels' });
  const revisit = recent.getByRole('link').filter({ hasText: selected.name });
  await expect(revisit).toBeVisible();
  const previous = new URL((await revisit.getAttribute('href'))!, page.url());
  expect(previous.pathname).toBe('/hotels/' + selected.id);
  for (const key of ['checkIn', 'checkOut', 'currency', 'rooms', 'destination'])
    expect(previous.searchParams.get(key)).toBe(requested.get(key));
  expect(previous.searchParams.has('nationality')).toBe(false);
  await revisit.click();
  await expect(rooms.getByRole('article').first()).toBeVisible();
  if (process.env.E2E_SHOPPING_PREVIEW === 'true') {
    const chosen = page.getByRole('complementary', { name: 'Your chosen hotel' });
    await chosen.getByRole('button', { name: 'Save ' + selected.name, exact: true }).click();
    await expect(
      chosen.getByRole('button', { name: 'Unsave ' + selected.name, exact: true }),
    ).toBeVisible();
    await page.getByRole('banner').getByRole('link', { name: 'Saved hotels', exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/shortlist');
    await page.reload();
    const saved = page.getByRole('article').filter({ hasText: selected.name });
    await expect(saved.getByRole('link', { name: 'View hotel' })).toBeVisible();
    await saved
      .getByRole('button', { name: 'Remove ' + selected.name + ' from saved hotels' })
      .click();
    await expect(page.getByRole('heading', { name: 'Find somewhere you’ll love' })).toBeVisible();
  }
  await page.goto('/');
  await recent.getByRole('button', { name: 'Clear all' }).click();
  await expect(recent).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Hotels', exact: true })).toBeVisible();
  await expect(recent).toHaveCount(0);
  console.log(
    `${selected.name}, ${selected.destinationName}, ${requested.get('checkIn')} to ${requested.get('checkOut')}. Verified ${rates.length} ${currency} room rates.`,
  );
  for (const { roomName, price } of rates)
    console.log(
      `  ${roomName} — ${formatMinorAmount(price.totalAmount, price.currency, 'en-GB')} for the stay`,
    );
});
