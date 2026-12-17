import { expect, test } from '@playwright/test';

test('updates the deal controls and keeps the room and party through checkout', async ({
  page,
}) => {
  await page.goto(
    '/preview/hotels/dubai-palm?product=hotel-flights&departureAirport=any&checkIn=2030-01-31&nights=7&rooms=' +
      encodeURIComponent(JSON.stringify([{ adults: 2, childrenAges: [] }])),
  );
  const controls = page.getByRole('group', { name: 'Edit holiday search' });
  await controls.getByRole('button', { name: 'How long, 7 nights' }).click();
  await page
    .getByLabel('How long', { exact: true })
    .getByRole('button', { name: '8 nights', exact: true })
    .click();
  await controls.getByRole('combobox', { name: 'Board basis' }).selectOption('Breakfast included');
  await controls.getByRole('button', { name: /^Rooms,/ }).click();
  await page.getByRole('button', { name: 'Add another room' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  await expect(summary).toContainText('4 guests · 2 rooms');
  await expect(summary).toContainText('1 Feb 2030 – 9 Feb 2030');
  await page.reload();
  await expect(controls.getByRole('combobox', { name: 'Board basis' })).toHaveValue(
    'Breakfast included',
  );
  await expect(summary).toContainText('4 guests · 2 rooms');
  await summary.getByRole('link', { name: 'Continue to rooms' }).click();
  await page.getByRole('link', { name: /Continue with Classic Room/ }).click();
  const params = new URL(page.url()).searchParams;
  expect(params.get('dealBoard')).toBe('Breakfast included');
  expect(params.get('nights')).toBe('8');
  expect(JSON.parse(params.get('rooms')!)).toHaveLength(2);
  await expect(page.getByRole('complementary', { name: 'Your booking summary' })).toContainText(
    '9 Feb 2030',
  );
});

test('filters fixture flights and keeps the chosen group price through checkout', async ({
  page,
}) => {
  const search = new URLSearchParams({
    product: 'hotel-flights',
    destination: 'dubai',
    nights: '3',
    checkIn: '2027-02-16',
    rooms: JSON.stringify([
      { adults: 2, childrenAges: [] },
      { adults: 1, childrenAges: [6] },
    ]),
  });
  await page.goto('/preview/hotels?' + search);
  const filters = page.getByRole('button', { name: /^Filters/ });
  if (await filters.isVisible()) await filters.click();
  await page.getByLabel('Outbound departure time').selectOption('morning');
  await expect(page.getByRole('radio', { name: /Morning departure/ })).toBeChecked();
  await page.getByLabel('Return departure time').selectOption('evening');
  await expect(page.getByText('No sample flights match both times.')).toBeVisible();
  await expect(page.locator('article')).toHaveCount(0);
  await page.getByLabel('Outbound departure time').selectOption('afternoon');
  await expect(page.getByRole('radio', { name: /Later return/ })).toBeChecked();
  await expect(page.locator('article')).toContainText('£2,242');
  await expect(page).toHaveURL(/flightId=evening/);
  await page.getByRole('link', { name: 'View holiday' }).click();
  await expect(page.getByRole('region', { name: 'Your sample return flights' })).toContainText(
    '20:50',
  );
  const selectedRoom = page.getByRole('article').first();
  await expect(selectedRoom).toContainText('£2,242');
  await selectedRoom.getByRole('link', { name: /Continue with/ }).click();
  const summary = page.getByRole('complementary', { name: 'Your booking summary' });
  await expect(summary).toContainText('£642');
  await expect(summary).toContainText('£1,600');
  await expect(summary).toContainText('£2,242');
  await expect(summary).toContainText('20:50');
  await page.getByRole('radio', { name: 'Shuttle, £26 return' }).check();
  await expect(summary).toContainText('£2,268');
  await page.getByRole('button', { name: 'Continue to passengers' }).click();
  const travellers = page.getByRole('textbox', { name: 'First name', exact: true });
  await expect(travellers).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    await travellers.nth(i).fill('Fixture ' + (i + 1));
    await page.getByLabel('Surname', { exact: true }).nth(i).fill('Guest');
  }
  await page.getByLabel('Contact number').fill('+447700900123');
  await page.getByLabel('Email address').fill('fixture@example.invalid');
  const hotelRequest = page.getByLabel('Special request for the hotel');
  await hotelRequest.selectOption('Quiet room');
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(page.getByText('Quiet room (subject to availability)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pay £2,268 today' })).toBeDisabled();
  await expect(page.getByRole('radio', { name: 'Pay in full' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Low deposit' })).toBeDisabled();
  await expect(page.getByRole('radio', { name: 'Standard deposit' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /PayPal/i })).toBeDisabled();
  await page.getByRole('button', { name: 'Amend passenger details' }).click();
  await expect(travellers.nth(3)).toHaveValue('Fixture 4');
  await expect(hotelRequest).toHaveValue('Quiet room');
  await hotelRequest.selectOption('');
  await travellers.first().fill('Updated');
  await page.getByRole('button', { name: 'Continue to payment' }).click();
  await expect(page.getByText('Mr Updated Guest', { exact: true })).toBeVisible();
  await expect(page.getByText('Hotel request', { exact: true })).toHaveCount(0);
});

test('changing sample destination keeps compatible UK departures in the result and hotel detail', async ({
  page,
}) => {
  const search = new URLSearchParams({
    product: 'hotel-flights',
    destination: 'dubai',
    departureAirport: 'LHR',
    additionalAirports: 'MAN,EDI',
    checkIn: '2027-02-16',
    nights: '3',
  });
  await page.goto('/preview/hotels?' + search);
  const form = page.getByRole('form', { name: 'Preview hotel and flights search' });
  const destination = form.getByRole('combobox', { name: 'Destination or hotel name' });
  await expect(destination).toHaveValue('Dubai');
  await destination.click();
  await expect(destination).toHaveAttribute('aria-expanded', 'true');
  await destination.fill('London');
  await page
    .getByRole('group', { name: 'Destinations', exact: true })
    .getByRole('option', { name: /^London\b/ })
    .click();
  await expect(form.getByRole('status')).toContainText('London Heathrow removed');
  const airport = form.getByRole('combobox', { name: 'Departure airport' });
  await expect(airport).toHaveValue('Manchester + 1');
  await airport.fill('GLA');
  await expect(page.getByText('No matching airports.')).toBeVisible();
  await airport.press('Escape');
  await form.getByRole('button', { name: 'Search hotel and flights' }).click();
  await expect(page).toHaveURL(/destination=london/);
  expect(new URL(page.url()).searchParams.get('departureAirport')).toBe('MAN');
  expect(new URL(page.url()).searchParams.get('additionalAirports')).toBe('EDI');
  await expect(page.getByRole('article')).toContainText('London Garden House');
  await page.getByRole('link', { name: 'View holiday' }).click();
  await expect(page.getByRole('region', { name: 'Your sample return flights' })).toContainText(
    'Manchester',
  );
});

test('keeps a different airport, flight and length of stay through room selection', async ({
  page,
}) => {
  const search = new URLSearchParams({
    product: 'hotel-flights',
    departureAirport: 'london',
    destination: 'dubai',
    checkIn: '2030-01-08',
    nights: '7',
    rooms: JSON.stringify([{ adults: 2, childrenAges: [] }]),
  });
  await page.goto('/preview/hotels/dubai-palm?' + search);
  const alternatives = page.getByRole('region', { name: 'Alternative flights' });
  await alternatives.getByRole('button', { name: /^5 nights/ }).click();
  const toggle = alternatives.getByRole('button', { name: 'Flight filters' });
  if (await toggle.isVisible()) await toggle.click();
  await alternatives.getByRole('checkbox', { name: 'London Gatwick (LGW)' }).check();
  await alternatives.getByRole('checkbox', { name: '08:35' }).check();
  await expect(alternatives.getByRole('listitem')).toHaveCount(1);
  await alternatives
    .getByRole('button', { name: 'Continue with the 08:35 flight from London Gatwick' })
    .click();
  const itinerary = page.getByRole('region', { name: 'Your sample return flights' });
  await expect(itinerary).toContainText('London Gatwick');
  await expect(itinerary).toContainText('08:35');
  const room = page.getByRole('article').first();
  await expect(room).toContainText('£1,315');
  await room.getByRole('link', { name: /Continue with/ }).click();
  const booking = page.getByRole('complementary', { name: 'Your booking summary' });
  await expect(booking).toContainText('£1,315');
  await expect(booking).toContainText('London Gatwick');
  await expect(booking).toContainText('08:35');
  const params = new URL(page.url()).searchParams;
  expect(params.get('nights')).toBe('5');
  expect(params.get('flightId')).toBe('early');
  expect(params.get('departureAirport')).toBe('LGW');
});

test('pages sample alternatives and narrows inbound times without reloading the deal', async ({
  page,
}) => {
  const params = new URLSearchParams({
    product: 'hotel-flights',
    departureAirport: 'any',
    checkIn: '2030-01-08',
    nights: '7',
    rooms: JSON.stringify([{ adults: 2, childrenAges: [] }]),
  });
  await page.goto('/preview/hotels/dubai-palm?' + params);
  const alternatives = page.getByRole('region', { name: 'Alternative flights' });
  const flights = alternatives.getByRole('listitem');
  await expect(flights).toHaveCount(10);
  await expect(flights.first()).toContainText('Selected');
  await expect(flights.first()).toContainText('7h');
  await alternatives.getByRole('button', { name: 'Next flight page' }).click();
  await expect(flights).toHaveCount(5);
  await expect(flights.first()).toContainText('+£30 pp');
  const toggle = alternatives.getByRole('button', { name: 'Flight filters' });
  if (await toggle.isVisible()) await toggle.click();
  await alternatives.getByRole('checkbox', { name: '09:50' }).check();
  await expect(flights).toHaveCount(5);
  await expect(flights.first()).toContainText('08:35');
  await expect(flights.first()).toContainText('+£20 pp');
  await expect(alternatives.getByRole('button', { name: 'Next flight page' })).toHaveCount(0);
  await alternatives.getByRole('button', { name: 'Clear filters' }).click();
  await expect(flights).toHaveCount(10);
  await expect(flights.first()).toContainText('Selected');
  await alternatives.getByRole('checkbox', { name: 'Hide overnight flights' }).check();
  // In January, the 13:35 and 19:35 departures both reach Dubai on the next day.
  await expect(alternatives.getByRole('status')).toContainText('5 sample itineraries');
  await expect(flights.first()).toContainText('08:35');
});

test('keeps the chosen calendar date, duration and alternative flight through room checkout', async ({
  page,
}) => {
  const returnSearch = 'departureAirports=LON&nights=3&rooms=2&sort=POPULAR';
  const search = new URLSearchParams({
    product: 'hotel-flights',
    departureAirport: 'london',
    checkIn: '2030-01-08',
    rooms: JSON.stringify([{ adults: 2, childrenAges: [] }]),
    nights: '3',
    room: 'single-balcony',
    returnSearch,
  });
  await page.goto('/preview/hotels/makkah-courtyard-stay?' + search);
  await page.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('button', { name: /^Sunday, 3 February 2030/ }).click();
  await page.getByRole('button', { name: 'Total price', exact: true }).click();
  await page.getByRole('link', { name: 'Change flights', exact: true }).click();
  await page.getByRole('button', { name: /^5 nights/ }).click();
  await page
    .getByRole('button', { name: /Continue with the 08:35 flight/ })
    .first()
    .click();
  await page.reload();
  const summary = page.getByRole('complementary', { name: 'Your holiday', exact: true });
  await expect(summary).toContainText('3 Feb 2030 (5 nights)');
  await expect(summary).toContainText('£1,120 total');
  await expect(summary).toContainText('08:35');
  await expect(page.getByRole('link', { name: 'Back to holiday results' })).toHaveAttribute(
    'href',
    '/holidays?' + returnSearch,
  );
  await page.getByRole('link', { name: /Continue with Classic Room/ }).click();
  const checkout = page.getByRole('complementary', { name: 'Your booking summary' });
  await expect(checkout).toContainText('£1,120');
  await expect(checkout).toContainText('08:35');
  await expect(page).toHaveURL(/checkIn=2030-02-03/);
  await expect(checkout.getByRole('link', { name: 'Change hotel' })).toHaveAttribute(
    'href',
    '/holidays?' + returnSearch,
  );
  await checkout.getByRole('link', { name: 'Hotel details' }).click();
  await expect(summary).toContainText('£1,120 total');
  await expect(page.getByRole('link', { name: 'Back to holiday results' })).toHaveAttribute(
    'href',
    '/holidays?' + returnSearch,
  );
});
