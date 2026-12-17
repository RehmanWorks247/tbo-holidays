import type { HotelRate, RoomOccupancy } from '@hotel/contracts';
import { expect, test } from '@playwright/test';

test('opens the Hotels tab with the shared stay, updates room options and retains changes after reload', async ({
  page,
}, testInfo) => {
  // The regular browser suite uses this seeded catalogue property for server-rendered hotel reads.
  const hotelId = 'mock-dubai-01';
  const hotel = {
    id: hotelId,
    name: 'The Palm Azure Resort',
    city: 'Dubai',
    countryCode: 'AE',
    source: 'mock',
    facilities: [],
    images: ['/images/hotels/palm-resort.jpg'],
  };
  const year = new Date().getFullYear() + 1;
  const checkIn = year + '-01-22';
  const editedDate = year + '-01-23';
  const rooms: RoomOccupancy[] = [{ adults: 2, childrenAges: [] }];
  const fromHolidays = new URLSearchParams({
    date: checkIn,
    departureAirports: '',
    rooms: '2',
    nights: '7',
    destination: 'dubai',
    destinationLabel: 'Dubai',
    destinationCountryCode: 'AE',
  });
  const query = new URLSearchParams({
    destination: 'dubai',
    hotelId,
    checkIn,
    checkOut: year + '-01-29',
    currency: 'GBP',
    rooms: JSON.stringify(rooms),
    fromHolidays: fromHolidays.toString(),
    fromHolidayDeal: hotelId,
  });
  const requests: URLSearchParams[] = [];
  await page.route('**/api/v1/hotels/search?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    requests.push(params);
    const rates: HotelRate[] = [
      { name: 'Double room with terrace', board: 'All inclusive', amount: 15800 },
      { name: 'Double room with sea view', board: 'Breakfast included', amount: 17800 },
      { name: 'Double room with pool view', board: 'All inclusive', amount: 18400 },
      { name: 'Two-bedroom suite', board: 'Breakfast included', amount: 20400 },
    ].map(({ name, board, amount }) => ({
      rateId: crypto.randomUUID(),
      roomName: name,
      mealType: board,
      refundable: false,
      terms: {
        roomNames: [name],
        amenities: ['Air conditioning'],
        promotions: [],
        rateConditions: [],
        supplements: [],
      },
      price: {
        currency: 'GBP',
        baseAmount: amount,
        totalAmount: amount,
        taxAmount: 0,
        feeAmount: 0,
        markupAmount: 0,
        discountAmount: 0,
      },
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    }));
    return route.fulfill({
      json: { requestId: 'hotel-tab-browser', data: { hotels: [{ hotel, rates }] } },
    });
  });

  await page.goto('/hotels/' + hotelId + '?' + query + '#rooms');
  const editor = page.getByRole('group', { name: 'Edit hotel stay' });
  const nights = editor.getByRole('combobox', { name: 'Number of nights' });
  const board = editor.getByRole('combobox', { name: 'Board basis' });
  const panel = page.getByRole('region', { name: 'Choose room and board basis' });
  await expect(panel.getByRole('heading', { name: 'Choose room and board basis' })).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Holiday deal navigation' })
      .locator('[aria-current="page"]'),
  ).toHaveText('Hotels');
  await expect(editor.getByRole('combobox', { name: 'Departure airport' })).toHaveCount(0);
  await expect(nights).toHaveValue('7');
  await expect(editor.getByRole('button', { name: /^Rooms,/ })).toHaveText(/1 Room, 2 Adults/);
  await expect
    .poll(() =>
      requests.some(
        (p) =>
          p.get('checkIn') === checkIn &&
          p.get('checkOut') === year + '-01-29' &&
          p.get('rooms') === JSON.stringify(rooms),
      ),
    )
    .toBe(true);
  await expect(page.getByText('Double room with sea view', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('group', { name: 'Departure calendar' })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Show total price' })).toHaveCount(0);
  expect(requests.map((request) => request.get('checkIn'))).toEqual([checkIn]);
  await expect(panel.getByRole('article')).toHaveCount(3);
  await panel.getByRole('button', { name: 'Show more' }).click();
  await expect(panel.getByRole('article')).toHaveCount(4);
  await panel.getByRole('article').first().getByRole('button', { name: 'Facilities' }).click();
  await expect(page.getByRole('dialog')).toContainText('Air conditioning');
  await page.keyboard.press('Escape');
  await testInfo.attach('Hotel tab and available rooms', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });

  await editor.getByRole('button', { name: /^Check-in date/ }).click();
  await page
    .getByRole('dialog', { name: 'Choose check-in date' })
    .getByRole('button', { name: /23 January/ })
    .click();
  await nights.selectOption('1');
  await board.selectOption('All inclusive');
  await expect(page.getByText('Double room with sea view', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Double room with terrace', { exact: true }).first()).toBeVisible();
  await testInfo.attach('Hotel stay controls', {
    body: await editor.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });

  await editor.getByRole('button', { name: /^Rooms,/ }).click();
  await page.getByRole('button', { name: 'Add children to room 1' }).click();
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeDisabled();
  await page.getByLabel('Age of child 1 in room 1').selectOption('7');
  await page.getByRole('button', { name: 'Add another room' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const editedRooms = [
    { adults: 2, childrenAges: [7] },
    { adults: 2, childrenAges: [] },
  ];
  await expect
    .poll(() =>
      requests.some(
        (p) =>
          p.get('checkIn') === editedDate &&
          p.get('checkOut') === year + '-01-24' &&
          p.get('rooms') === JSON.stringify(editedRooms),
      ),
    )
    .toBe(true);
  await page.reload();
  await expect(nights).toHaveValue('1');
  await expect(board).toHaveValue('All inclusive');
  await expect(editor.getByRole('button', { name: /^Check-in date/ })).toContainText(
    '23 Jan ' + year,
  );
  await expect(editor.getByRole('button', { name: /^Rooms,/ })).toContainText('2 Rooms, 5 Guests');
});

test('keeps the sample hotel check-in across tabs and carries the chosen room price to checkout', async ({
  page,
}, testInfo) => {
  const params = new URLSearchParams({
    product: 'hotel',
    destination: 'dubai',
    checkIn: '2030-02-01',
    nights: '7',
    rooms: JSON.stringify([{ adults: 2, childrenAges: [] }]),
  });
  await page.goto('/preview/hotels/dubai-palm?' + params);
  const nav = page.getByRole('navigation', { name: 'Holiday deal navigation' });
  const editor = page.getByRole('group', { name: 'Edit hotel stay' });
  const rooms = page.getByRole('region', { name: 'Choose room and board basis' });
  await expect(nav.locator('[aria-current="page"]')).toHaveText('Hotels');
  await expect(rooms.getByRole('article')).toHaveCount(3);
  await page
    .getByRole('button', { name: 'View room photo for Classic Room with Balcony/Terrace' })
    .click();
  await expect(page.getByRole('dialog')).toContainText('Illustrative room photo');
  await page.keyboard.press('Escape');
  await editor.getByRole('combobox', { name: 'Number of nights' }).selectOption('3');
  await editor.getByRole('combobox', { name: 'Board basis' }).selectOption('Breakfast included');
  await nav.getByRole('link', { name: 'Flights + Hotel' }).click();
  await expect(page.getByRole('complementary', { name: 'Your holiday' })).toContainText(
    '1 Feb 2030 – 4 Feb 2030',
  );
  await nav.getByRole('link', { name: 'Hotels', exact: true }).click();
  await expect(editor.getByRole('combobox', { name: 'Number of nights' })).toHaveValue('3');
  await expect(editor.getByRole('combobox', { name: 'Board basis' })).toHaveValue(
    'Breakfast included',
  );
  await expect(editor.getByRole('button', { name: /^Check-in date/ })).toContainText('1 Feb 2030');
  await testInfo.attach('Sample Hotels tab', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const selected = rooms.getByRole('article').first();
  const total = (await selected.getByText(/^£[\d,]+ total/).innerText()).match(/£[\d,]+/)![0];
  await selected.getByRole('link', { name: /Continue with Classic Room/ }).click();
  const summary = page.getByRole('complementary', { name: 'Your booking summary' });
  await expect(summary).toContainText('Classic Room with Balcony/Terrace');
  await expect(summary).toContainText(total);
  await expect(summary).toContainText('4 Feb 2030');
});
