import {
  apiResponseSchema,
  dateOnlySchema,
  formatMinorAmount,
  hotelSchema,
  hotelSearchResponseSchema,
  type HotelSearchSuggestion,
  hotelSearchSuggestionsResponseSchema,
} from '@hotel/contracts';
import { expect, type Locator, type Response, test } from '@playwright/test';

const checkIn = dateOnlySchema.parse(
  process.env.E2E_TBO_HOTEL_CHECK_IN ??
    new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
);
const rooms = JSON.stringify([{ adults: 2, childrenAges: [] }]);
function addDays(days: number) {
  return new Date(Date.parse(checkIn) + days * 86_400_000).toISOString().slice(0, 10);
}

async function checkLinks(
  card: Locator,
  hotel: HotelSearchSuggestion,
  start: number,
  nights: number,
) {
  const stay = card.getByRole('link', { name: /View rooms/ });
  const holiday = card.getByRole('link', { name: 'Check flights + hotel' });
  await expect(stay).toHaveAttribute('href', new RegExp('^/hotels/' + hotel.id + '\\?'));
  await expect(holiday).toHaveAttribute('href', new RegExp('^/holidays/' + hotel.id + '\\?'));
  for (const [link, expected] of [
    [stay, { checkIn: addDays(start), checkOut: addDays(start + nights), rooms }],
    [
      holiday,
      { date: addDays(start), nights: String(nights), rooms: '2', departureAirports: 'LON' },
    ],
  ] as const) {
    const url = new URL((await link.getAttribute('href'))!, card.page().url());
    expect(url.searchParams.has('nationality')).toBe(false);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      hotelId: hotel.id,
      destination: hotel.destinationId,
      ...expected,
    });
  }
}

test('hotel picks load four property photos and compare the selected stay only on request', async ({
  page,
}) => {
  const searches: string[] = [];
  const details = new Map<string, Response>();
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/hotels/search'))
      searches.push(url.searchParams.get('hotelId') ?? '');
  });
  page.on('response', (response) => {
    const id = new URL(response.url()).pathname.match(/\/hotels\/(\d+)$/)?.[1];
    if (id) details.set(id, response);
  });
  const featured = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname.endsWith('/hotels/suggestions') &&
      url.searchParams.get('featured') === 'hotels' &&
      url.searchParams.get('limit') === '4'
    );
  });
  await page.goto('/');
  await page.locator('#saved-destinations').scrollIntoViewIfNeeded();
  const response = await featured;
  expect(response.ok()).toBe(true);
  const { data } = apiResponseSchema(hotelSearchSuggestionsResponseSchema).parse(
    await response.json(),
  );
  expect(data.source).toBe('live');
  const hotels = data.suggestions.filter((hit) => hit.type === 'hotel');
  expect(hotels).toHaveLength(4);
  expect(hotels.map((h) => h.name)).toContain('Hilton Dubai Jumeirah');
  const ids = hotels.map((h) => h.id).sort();
  expect(new Set(ids).size).toBe(4);

  const section = page.getByRole('region', { name: 'Hotel picks for two' });
  const cardFor = (name: string) => section.getByRole('article', { name, exact: true });
  await expect(section.getByRole('article')).toHaveCount(4);
  await expect(section.getByRole('link', { name: 'All hotels' })).toHaveAttribute(
    'href',
    '/hotels',
  );
  const date = section.getByLabel('Check-in', { exact: true });
  const length = section.getByLabel('Stay length');
  await date.fill(checkIn);
  await length.selectOption('2');
  for (const hotel of hotels) {
    const card = cardFor(hotel.name);
    await card.scrollIntoViewIfNeeded();
    const image = card.locator('img');
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    const current = new URL(await image.evaluate((img: HTMLImageElement) => img.currentSrc));
    const source = current.searchParams.get('url') ?? current.href;
    const detail = details.get(hotel.id);
    const images = detail
      ? apiResponseSchema(hotelSchema).parse(await detail.json()).data.images
      : [];
    expect(
      [hotel.image, ...images].includes(source),
      hotel.name + ' should use its own photo',
    ).toBe(true);
    await checkLinks(card, hotel, 0, 2);
  }
  await expect(page.locator('[name="nationality" i]')).toHaveCount(0);
  await expect(page.getByRole('searchbox', { name: 'Search countries' })).toHaveCount(0);
  await expect(section).not.toContainText(/nationality|Hotel from/i);
  expect(searches).toEqual([]);

  const responses = hotels.map((h) =>
    page.waitForResponse(
      (r) => {
        const url = new URL(r.url());
        return url.pathname.endsWith('/hotels/search') && url.searchParams.get('hotelId') === h.id;
      },
      { timeout: 100_000 },
    ),
  );
  await section.getByRole('button', { name: 'Show hotel prices' }).click();
  for (const result of await Promise.all(responses)) {
    const requested = new URL(result.url()).searchParams;
    const hotel = hotels.find((h) => h.id === requested.get('hotelId'))!;
    expect(Object.fromEntries(requested)).toMatchObject({
      checkIn,
      checkOut: addDays(2),
      rooms,
      destination: hotel.destinationId,
      nationality: process.env.E2E_VISITOR_COUNTRY ?? 'GB',
    });
    expect(result.ok(), hotel.name + ' availability HTTP ' + result.status()).toBe(true);
    const inventory = apiResponseSchema(hotelSearchResponseSchema).parse(await result.json()).data;
    expect(inventory.metadata?.source).toBe('live');
    const card = cardFor(hotel.name);
    if (!inventory.hotels.length) {
      await expect(card).toContainText('No rooms for these dates');
      continue;
    }
    expect(inventory.hotels.map((row) => row.hotel.id)).toEqual([hotel.id]);
    const rates = inventory.hotels[0]!.rates;
    expect(rates.length).toBeGreaterThan(0);
    const cheapest = rates.reduce((best, r) =>
      r.price.totalAmount < best.price.totalAmount ? r : best,
    );
    const { price, averagePerTraveller } = cheapest;
    const total = formatMinorAmount(price.totalAmount, price.currency, 'en-GB');
    if (averagePerTraveller !== undefined) {
      await expect(card).toContainText(
        'Hotel from ' +
          formatMinorAmount(averagePerTraveller, price.currency, 'en-GB') +
          ' per person',
      );
      await expect(card).toContainText(total + ' total for two');
    } else await expect(card).toContainText('Hotel from ' + total + ' total');
    console.log(hotel.name + ' · ' + checkIn + ' · 2 nights · ' + total + ' for two');
  }
  expect([...searches].sort()).toEqual(ids);
  await date.fill(addDays(1));
  await expect(section).not.toContainText(/Hotel from|No rooms for these dates/);
  await length.selectOption('3');
  await expect(section.getByRole('button', { name: 'Show hotel prices' })).toBeEnabled();
  for (const hotel of hotels) await checkLinks(cardFor(hotel.name), hotel, 1, 3);
  expect([...searches].sort()).toEqual(ids);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
