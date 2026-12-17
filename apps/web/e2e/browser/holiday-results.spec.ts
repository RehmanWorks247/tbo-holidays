import {
  type FlightOffer,
  type FlightSearchRequest,
  flightSearchRequestSchema,
  ukPassengerAirports,
} from '@hotel/contracts';
import { expect, type Locator, type Page, type Route, test } from '@playwright/test';

import { expectHolidayResults, mockNoRoomRates, openSearchEditor } from './holiday-search-helpers';

const londonSearch = '/holidays/?departureAirports=LON&nights=7&rooms=2&flexibility=0&sort=POPULAR';

async function mockFlightSearch(page: Page, handler: (route: Route) => Promise<void>) {
  await page.route('**/api/v1/flights/search*', (route) => {
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type',
        },
      });
    return handler(route);
  });
}

function returnOffer(request: FlightSearchRequest, alternativeFareChange = 0): FlightOffer {
  const heathrow = request.origin === 'LHR';
  const airline = heathrow ? 'Second Air' : 'Example Air';
  const totalAmount = heathrow ? 56000 + alternativeFareChange : 50000;
  const checkedBaggage = heathrow ? '1 piece 23 kg' : undefined;
  return {
    offerId: crypto.randomUUID(),
    segments: [
      [
        {
          origin: request.origin,
          destination: request.destination,
          departure: request.departureDate + (heathrow ? 'T13:05:00' : 'T09:00:00'),
          arrival: request.departureDate + 'T20:15:00',
          airline,
          flightNumber: heathrow ? 'EX14' : 'EX12',
          checkedBaggage,
        },
      ],
      [
        {
          origin: request.destination,
          destination: request.origin,
          departure: request.returnDate + 'T11:00:00',
          arrival: request.returnDate + 'T16:00:00',
          airline,
          flightNumber: heathrow ? 'EX15' : 'EX13',
          checkedBaggage,
        },
      ],
    ],
    price: {
      currency: request.currency,
      baseAmount: totalAmount - 10000,
      taxAmount: 10000,
      markupAmount: 0,
      discountAmount: 0,
      feeAmount: 0,
      totalAmount,
    },
    isLcc: false,
    refundable: heathrow,
  };
}

async function showFlightFilters(results: Locator) {
  const toggle = results.getByRole('button', { name: /^Flight filters/ });
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true')
    await toggle.click();
}

test('opens and refreshes a London holiday link, switches products, then searches a whole month', async ({
  page,
}) => {
  await page.goto(londonSearch);
  await page.reload();
  await openSearchEditor(page);
  const tabs = page.getByRole('tablist', { name: 'Travel search' });
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  const form = page.getByRole('form', { name: 'Search flights and hotels' });
  await expect(form.getByRole('combobox', { name: 'Departure airport' })).toHaveValue(
    'Any London Airport',
  );
  await expect(form.getByLabel('Number of nights')).toHaveValue('7');
  await expect(form.getByRole('button', { name: /^Rooms/ })).toContainText(/2 adults/i);
  await expect(form.getByRole('button', { name: /Departure date/ })).toContainText('Any date');
  await tabs.getByRole('tab', { name: 'Hotels', exact: true }).click();
  await expect(page.getByRole('form', { name: 'Find your hotel' })).toBeVisible();
  await tabs.getByRole('tab', { name: 'Flights + Hotel' }).click();
  await form.getByRole('button', { name: /Departure date/ }).click();
  await page.getByRole('button', { name: 'Whole month' }).click();
  await page.getByRole('button', { name: 'Next year' }).click();
  await page.getByRole('button', { name: 'September', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await form.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL(/flexibility=-2/);
  expect((await expectHolidayResults(page)).get('date')).toMatch(/-09-01$/);
  await expect(page.getByRole('article').first()).toBeVisible();
  await openSearchEditor(page);
  await tabs.getByRole('tab', { name: 'Hotels', exact: true }).click();
  const hotels = page.getByRole('form', { name: 'Find your hotel' });
  await expect(hotels.getByRole('button', { name: /^Check-in/ })).toContainText('September');
  await hotels.getByRole('button', { name: 'Search hotels' }).click();
  await expect(page.getByRole('grid', { name: /September/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await tabs.getByRole('tab', { name: 'Flights + Hotel' }).click();
  await expect(form.getByRole('button', { name: /Departure date/ })).toContainText('Sep');
});

test('checks return flights for one listed hotel using the selected departure and every room', async ({
  page,
}) => {
  const date = new Date().getFullYear() + 1 + '-09-10';
  const compareDate = date.slice(0, 8) + '11';
  const returnDate = date.slice(0, 8) + '18';
  const queries: string[] = [];
  const flightSearches: FlightSearchRequest[] = [];
  let alternativeOfferId = '';
  let alternativeFareChange = 0;
  let cheapestRoomExpired = false;
  const hotelSearches: URLSearchParams[] = [];
  const hotel = {
    id: '123',
    name: 'Example Marina Hotel',
    city: 'Dubai',
    countryCode: 'AE',
    starRating: 4,
    facilities: [],
    images: [],
  };
  await page.route('**/api/v1/hotels/123', (route) =>
    route.fulfill({
      json: { requestId: 'browser-test', data: hotel },
    }),
  );
  const stayPrice = {
    currency: 'GBP',
    baseAmount: 60000,
    taxAmount: 0,
    markupAmount: 0,
    feeAmount: 0,
    discountAmount: 0,
    totalAmount: 60000,
  };
  await page.route('**/api/v1/hotels/search?**', (route) => {
    hotelSearches.push(new URL(route.request().url()).searchParams);
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          hotels: [
            {
              hotel,
              rates: [
                {
                  rateId: '055d42da-215a-4389-9836-e18f7349cbae',
                  roomName: 'Double room',
                  mealType: 'Breakfast included',
                  refundable: false,
                  price: stayPrice,
                  expiresAt: new Date(
                    Date.now() + (cheapestRoomExpired ? -60000 : 600000),
                  ).toISOString(),
                },
                {
                  rateId: '39520bc7-bc68-4150-b156-8a5e4fea1486',
                  roomName: 'Balcony room',
                  mealType: 'Half board',
                  refundable: true,
                  price: { ...stayPrice, baseAmount: 68000, totalAmount: 68000 },
                  expiresAt: new Date(Date.now() + 600000).toISOString(),
                },
              ],
            },
          ],
        },
      },
    });
  });
  await page.route('**/api/v1/hotels/destinations', (route) =>
    route.fulfill({
      json: {
        requestId: 'browser-test',
        data: { source: 'live', destinations: [{ id: '42', name: 'Dubai', countryCode: 'AE' }] },
      },
    }),
  );
  await page.route('**/api/v1/hotels/catalog?**', (route) => {
    queries.push(new URL(route.request().url()).searchParams.get('query') ?? '');
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          source: 'live',
          total: 1,
          page: 1,
          pageSize: 20,
          totalPages: 1,
          syncing: false,
          hotels: [hotel],
        },
      },
    });
  });
  await mockFlightSearch(page, (route) => {
    const request = flightSearchRequestSchema.parse(route.request().postDataJSON());
    flightSearches.push(request);
    const offer = returnOffer(request, alternativeFareChange);
    const outbound = offer.segments[0]![0]!;
    const inbound = offer.segments[1]![0]!;
    if (request.origin === 'LHR') {
      // Keep the ID for the selected trip separate from length-of-stay comparisons.
      if (request.departureDate.endsWith('-12') && request.returnDate?.endsWith('-17'))
        alternativeOfferId = offer.offerId;
      outbound.departure += '+01:00';
      outbound.arrival += '+04:00';
      inbound.departure += '+04:00';
      inbound.arrival += '+01:00';
    } else {
      const tomorrow = new Date(Date.parse(request.returnDate!) + 86400000)
        .toISOString()
        .slice(0, 10);
      inbound.departure = request.returnDate + 'T21:00:00';
      inbound.arrival = tomorrow + 'T04:25:00';
    }
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          offers: [offer],
        },
      },
    });
  });
  const query = new URLSearchParams({
    departureAirports: 'MAN,LHR',
    rooms: '2-0-16,1-8',
    date,
    stayDate: compareDate,
    nights: '7',
    destination: '42',
    destinationLabel: 'Dubai',
    destinationCountryCode: 'AE',
    flexibility: '3',
    sort: 'POPULAR',
  });
  await page.goto('/holidays?' + query);
  await expect(page.getByRole('heading', { name: 'Example Marina Hotel' })).toBeVisible();
  expect(queries).toEqual([]);
  expect(hotelSearches[0]?.get('destination')).toBe('42');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(flightSearches).toEqual([]);
  await expect(page.getByRole('button', { name: 'Check return flights' })).toHaveCount(0);
  await page.getByRole('link', { name: 'View deal', exact: true }).click();
  const results = page.getByRole('region', { name: 'Flight results' });
  await expect(results.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Find return flights' })).toHaveCount(0);
  await expect(results).toContainText('EX12');
  await expect(results).toContainText('EX15');
  await showFlightFilters(results);
  const inboundTimes = results.getByRole('group', { name: 'Inbound times' });
  await inboundTimes.getByRole('checkbox', { name: 'Late evening' }).check();
  await expect(results.getByRole('article')).toHaveCount(1);
  await expect(results.getByRole('article')).toContainText('EX12');
  await results.getByRole('button', { name: 'Clear filters' }).click();
  await results.getByRole('checkbox', { name: 'Hide red-eye flights' }).check();
  await expect(results.getByRole('article')).toHaveCount(1);
  await expect(results.getByRole('article')).toContainText('EX14');
  await results.getByRole('button', { name: 'Clear filters' }).click();
  const duration = results.getByRole('slider', { name: 'Maximum journey duration' });
  await duration.press('Home');
  await expect(duration).toHaveAttribute('aria-valuetext', 'Up to 8h each way');
  await expect(results.getByRole('article')).toHaveCount(1);
  await expect(results.getByRole('article')).toContainText('EX14');
  await results.getByRole('button', { name: 'Clear filters' }).click();
  const baggage = results.getByRole('group', { name: 'Checked baggage' });
  await baggage.getByRole('checkbox', { name: '1 piece 23 kg' }).check();
  await expect(results.getByRole('article')).toHaveCount(1);
  await expect(results.getByRole('article')).toContainText('EX14');
  await results.getByRole('button', { name: 'Clear filters' }).click();
  const times = results.getByRole('group', { name: 'Outbound times' });
  await times.getByRole('checkbox', { name: 'Morning', exact: true }).check();
  await expect(results.getByRole('article')).toHaveCount(1);
  await expect(results.getByRole('article')).toContainText('EX12');
  const airlines = results.getByRole('group', { name: 'Airlines' });
  await expect(airlines.getByRole('checkbox', { name: 'Second Air' })).toBeDisabled();
  await results.getByRole('button', { name: 'Clear filters' }).click();
  const airports = results.getByRole('group', { name: /Departure airports?/ });
  await airports.getByRole('checkbox', { name: /London Heathrow/ }).check();
  await expect(results.getByRole('article')).toHaveCount(1);
  await expect(results.getByRole('article')).toContainText('Second Air');
  await expect(results.getByRole('article')).toContainText('EX14');
  await expect(results.getByRole('article')).toContainText('+£60.00');
  await results.getByRole('button', { name: 'Select flight' }).click();
  await expect(page).toHaveURL(/dealOrigin=LHR/);
  const selectedHref = new URL(page.url());
  expect([...new Set(flightSearches.map((r) => r.origin))].sort()).toEqual(['LHR', 'MAN']);
  const selectedStayFlights = flightSearches.filter((request) => request.returnDate === returnDate);
  expect([...new Set(selectedStayFlights.map((request) => request.origin))].sort()).toEqual([
    'LHR',
    'MAN',
  ]);
  for (const request of selectedStayFlights)
    expect(request).toMatchObject({
      destination: 'DXB',
      departureDate: compareDate,
      returnDate,
      adults: 4,
      children: 1,
      infants: 1,
      cabinClass: 'economy',
      currency: 'GBP',
    });
  expect(selectedHref.pathname).toBe('/holidays/123');
  expect(selectedHref.searchParams.get('dealOrigin')).toBe('LHR');
  expect(selectedHref.searchParams.get('dealDate')).toBe(compareDate);
  expect(selectedHref.searchParams.get('rooms')).toBe('2-0-16,1-8');
  expect(selectedHref.searchParams.has('flightArrival')).toBe(false);
  await expect(page.getByRole('complementary', { name: 'Your holiday' })).toContainText('EX14');
  await page.getByRole('link', { name: 'Back to holiday results' }).click();
  await expectHolidayResults(page);
  await expect(results).toHaveCount(0);
  const resultSearches = hotelSearches.filter((q) => !q.has('hotelId'));
  expect(resultSearches.length).toBeGreaterThan(0);
  for (const request of resultSearches) {
    expect(request.get('checkIn')).toBe(compareDate);
    expect(request.get('checkOut')).toBe(returnDate);
    expect(JSON.parse(request.get('rooms')!)).toEqual([
      { adults: 2, childrenAges: [0, 16] },
      { adults: 1, childrenAges: [8] },
    ]);
  }
  expect(hotelSearches.every((q) => q.get('nationality') === 'GB')).toBe(true);
  const dealLink = page.getByRole('link', { name: 'View deal', exact: true });
  await dealLink.click();
  await expect(page).toHaveURL(/\/holidays\/123\?/);
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  await expect(summary).toContainText('£600.00');
  const combinedReview = summary.getByRole('link', {
    name: 'Continue to review flight + hotel prices',
  });
  const roomPicker = summary.getByRole('combobox', { name: 'Room and board' });
  await expect(roomPicker).toHaveValue('055d42da-215a-4389-9836-e18f7349cbae');
  await expect(summary.getByText('Room conditions')).toBeVisible();
  await combinedReview.click();
  await expect(page).toHaveURL(/\/holidays\/review\?/);
  const initialReview = new URL(page.url());
  expect(initialReview.searchParams.get('rateId')).toBe('055d42da-215a-4389-9836-e18f7349cbae');
  expect(initialReview.searchParams.get('offerId')).toBeTruthy();
  expect(
    new URL(initialReview.searchParams.get('returnTo')!, page.url()).searchParams.get('dealRoom'),
  ).toBe(initialReview.searchParams.get('rateId'));
  await page.goBack();
  await expect(roomPicker).toHaveValue(initialReview.searchParams.get('rateId')!);
  const originalResults = await page
    .getByRole('link', { name: 'Back to holiday results' })
    .getAttribute('href');
  const calendar = page.getByRole('group', { name: 'Departure calendar' });
  const day12 = calendar.getByRole('button', { name: /12 September/ });
  await day12.click();
  await page.getByRole('button', { name: '5 nights', exact: true }).click();
  await expect(results.getByRole('article')).toHaveCount(2);
  const lhrCard = results.getByRole('article').filter({ hasText: 'EX14' });
  await lhrCard.getByRole('button', { name: 'Select flight' }).click();
  await expect(summary).toContainText('EX14');
  await expect(results.getByRole('article').filter({ hasText: 'EX12' })).toContainText('−£60.00');
  const alternativeHref = new URL(
    (await lhrCard.getByRole('link', { name: /Continue/ }).getAttribute('href'))!,
    page.url(),
  );
  expect(alternativeHref.pathname).toBe('/holidays/review');
  expect(alternativeHref.searchParams.get('rateId')).toBe('055d42da-215a-4389-9836-e18f7349cbae');
  expect(alternativeHref.searchParams.get('offerId')).toBe(alternativeOfferId);
  const alternativeResume = new URL(alternativeHref.searchParams.get('returnTo')!, page.url());
  await page.goto(alternativeResume.pathname + alternativeResume.search);
  await expect(summary).toContainText('EX14');
  await expect(summary).toContainText('5 nights');
  await expect(summary).toContainText('£560.00 for all passengers');
  const fareHref = new URL(
    (await summary.getByRole('link', { name: 'Continue to fare review' }).getAttribute('href'))!,
    page.url(),
  );
  expect(fareHref.searchParams.get('offerId')).toBe(alternativeOfferId);
  const dealQuery = new URL(fareHref.searchParams.get('returnTo')!, page.url()).searchParams;
  expect(dealQuery.has('dealArrival')).toBe(false);
  expect(dealQuery.has('flightArrival')).toBe(false);
  const roomsHref = new URL(
    (await summary.getByRole('link', { name: 'Choose room and board' }).getAttribute('href'))!,
    page.url(),
  );
  expect(roomsHref.searchParams.get('checkIn')).toBe(date.slice(0, 8) + '12');
  expect(roomsHref.searchParams.get('checkOut')).toBe(date.slice(0, 8) + '17');
  expect(roomsHref.searchParams.get('hotelId')).toBe('123');
  expect(JSON.parse(roomsHref.searchParams.get('rooms')!)).toEqual([
    { adults: 2, childrenAges: [0, 16] },
    { adults: 1, childrenAges: [8] },
  ]);
  cheapestRoomExpired = true;
  await page.reload();
  await expect(summary).toContainText('Your previous room rate is unavailable');
  await expect(roomPicker).toHaveValue('');
  await expect(combinedReview).toHaveCount(0);
  const unpinned = new URL(page.url());
  unpinned.searchParams.delete('dealRoom');
  await page.goto(unpinned.pathname + unpinned.search);
  await expect(roomPicker).toHaveValue('39520bc7-bc68-4150-b156-8a5e4fea1486');
  cheapestRoomExpired = false;
  await page.reload();
  await expect(roomPicker).toHaveValue('055d42da-215a-4389-9836-e18f7349cbae');
  await roomPicker.selectOption('39520bc7-bc68-4150-b156-8a5e4fea1486');
  await expect(summary).toContainText('£680.00');
  const review = new URL((await combinedReview.getAttribute('href'))!, page.url());
  expect(review.pathname).toBe('/holidays/review');
  expect(review.searchParams.get('rateId')).toBe('39520bc7-bc68-4150-b156-8a5e4fea1486');
  expect(review.searchParams.get('offerId')).toBe(alternativeOfferId);
  expect(
    new URL(review.searchParams.get('returnTo')!, page.url()).searchParams.get('dealRoom'),
  ).toBe(review.searchParams.get('rateId'));
  const enquiryHref = await summary
    .getByRole('link', { name: 'Review a flight + hotel enquiry' })
    .getAttribute('href');
  const plan = JSON.parse(new URL(enquiryHref!, page.url()).searchParams.get('plan')!);
  expect(plan).toMatchObject({
    airport: 'LHR',
    departure: date.slice(0, 8) + '12',
    outboundTime: 'Afternoon',
    returnTime: 'Morning',
    stops: [
      {
        city: 'Dubai',
        hotelId: '123',
        nights: 5,
        requestedRoom: { names: ['Balcony room'], board: 'Half board' },
      },
    ],
    requestedFlights: [
      { origin: 'LHR', destination: 'DXB', services: ['Second Air EX14'] },
      { origin: 'DXB', destination: 'LHR', services: ['Second Air EX15'] },
    ],
    rooms: JSON.parse(roomsHref.searchParams.get('rooms')!),
  });
  await expect(page.getByRole('link', { name: 'Back to holiday results' })).toHaveAttribute(
    'href',
    originalResults!,
  );
  await summary.getByRole('link', { name: 'Review a flight + hotel enquiry' }).click();
  const itinerary = page.getByRole('region', { name: 'Itinerary review' });
  await expect(itinerary).toContainText('Second Air EX15');
  await expect(itinerary).toContainText('Balcony room');
  const accountHref = await itinerary
    .getByRole('link', { name: 'Request a package' })
    .getAttribute('href');
  expect(JSON.parse(new URL(accountHref!, page.url()).searchParams.get('plan')!)).toEqual(plan);
  await page.goBack();
  alternativeFareChange = 2000;
  await page.reload();
  await expect(summary).toContainText('Choose a current flight option.');
  await expect(summary.getByRole('link', { name: 'Continue to fare review' })).toHaveCount(0);
  await expect(combinedReview).toHaveCount(0);
});

test('infers the arrival airport from the Kullu hotel despite a stale airport in its link', async ({
  page,
}) => {
  await mockNoRoomRates(page);
  const year = new Date().getFullYear() + 1;
  const departure = year + '-12-24';
  await page.route('**/api/v1/hotels/6181519', (route) =>
    route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          id: '6181519',
          name: 'Kullu Hills Hotel',
          city: 'Kullu,   HIMACHAL PRADESH',
          countryCode: 'IN',
          latitude: 32.244407,
          longitude: 77.176633,
          facilities: [],
          images: [],
        },
      },
    }),
  );
  const searches: FlightSearchRequest[] = [];
  await mockFlightSearch(page, (route) => {
    const request = flightSearchRequestSchema.parse(route.request().postDataJSON());
    searches.push(request);
    if (request.origin === 'STN')
      return route.fulfill({
        status: 422,
        json: {
          code: 'FLIGHT_SPLIT_FARE',
          message: 'Separate fares returned',
          requestId: 'browser-test',
        },
      });
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          offers: request.origin === 'LHR' ? [returnOffer(request)] : [],
        },
      },
    });
  });
  const query = new URLSearchParams({
    departureAirports: 'LON',
    nights: '7',
    rooms: '2',
    flexibility: '0',
    sort: 'POPULAR',
    dealNights: '14',
    dealDate: departure,
    dealArrival: 'DXB',
    dealOrigin: 'LGW',
  });
  await page.goto('/holidays/6181519?' + query);
  const results = page.getByRole('region', { name: 'Flight results' });
  await expect(results).toContainText('Kullu Manali Airport');
  await expect(results.getByRole('article')).toHaveCount(1);
  await expect(results.getByRole('article')).toContainText('EX14');
  await expect(page.getByRole('button', { name: 'Find return flights' })).toHaveCount(0);
  const londonOrigins = ['LCY', 'LGW', 'LHR', 'LTN', 'SEN', 'STN'];
  await expect
    .poll(() => [...new Set(searches.map((r) => r.origin))].sort())
    .toEqual(londonOrigins);
  for (const request of searches)
    expect(request).toMatchObject({
      destination: 'KUU',
      departureDate: departure,
      returnDate: year + 1 + '-01-07',
      adults: 2,
    });
  await expect(results).toContainText('Couldn’t check flights from London Stansted');
  const href = new URL(
    (await results.getByRole('link', { name: /Continue/ }).getAttribute('href'))!,
    page.url(),
  );
  const resume = new URL(href.searchParams.get('returnTo')!, page.url());
  expect(resume.searchParams.has('dealArrival')).toBe(false);
  expect(resume.searchParams.get('dealOrigin')).toBe('LHR');
});

test('opens the selected London hotel from results and reviews its room and a flight from outside London', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'cf-ipcountry': 'IE' });
  const year = new Date().getFullYear() + 1;
  const date = year + '-05-14';
  const checkOut = year + '-05-17';
  const hotel = {
    id: '7654321',
    name: 'Docklands Hotel',
    city: 'London',
    countryCode: 'GB',
    latitude: 51.504,
    longitude: 0.054,
    images: [],
    facilities: [],
    source: 'live',
  };
  const other = { ...hotel, id: '2345678', name: 'West London Hotel', longitude: -0.455 };
  const response = (data: unknown) => ({ json: { requestId: 'london-browser', data } });
  await page.route('**/api/v1/hotels/destinations', (route) =>
    route.fulfill(
      response({
        source: 'live',
        destinations: [{ id: '555', name: 'London', countryCode: 'GB' }],
      }),
    ),
  );
  await page.route('**/api/v1/hotels/catalog?**', (route) =>
    route.fulfill(
      response({
        source: 'live',
        total: 2,
        page: 1,
        totalPages: 1,
        pageSize: 20,
        syncing: false,
        hotels: [other, hotel],
      }),
    ),
  );
  await page.route('**/api/v1/hotels/' + hotel.id, (route) => route.fulfill(response(hotel)));
  const rates: URLSearchParams[] = [];
  const rateId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + 600000).toISOString();
  await page.route('**/api/v1/hotels/search?**', (route) => {
    rates.push(new URL(route.request().url()).searchParams);
    return route.fulfill(
      response({
        hotels: [
          {
            hotel,
            rates: [
              {
                rateId,
                expiresAt,
                roomName: 'River room',
                mealType: 'Breakfast included',
                refundable: true,
                price: {
                  currency: 'GBP',
                  baseAmount: 75000,
                  taxAmount: 0,
                  feeAmount: 0,
                  markupAmount: 0,
                  discountAmount: 0,
                  totalAmount: 75000,
                },
              },
            ],
          },
        ],
      }),
    );
  });
  const searches: FlightSearchRequest[] = [];
  let offerId: string | undefined;
  await mockFlightSearch(page, (route) => {
    const request = flightSearchRequestSchema.parse(route.request().postDataJSON());
    searches.push(request);
    const offers = request.origin === 'EDI' ? [returnOffer(request)] : [];
    if (offers[0] && request.returnDate === checkOut) offerId = offers[0].offerId;
    return route.fulfill(response({ expiresAt, offers }));
  });
  const query = new URLSearchParams({
    date,
    nights: '3',
    rooms: '2-5',
    departureAirports: 'ANY',
    destination: '555',
    destinationLabel: 'London',
    destinationCountryCode: 'GB',
  });
  await page.goto('/holidays?' + query);
  const selected = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: hotel.name }) });
  await selected.getByRole('link', { name: 'View deal', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/holidays/' + hotel.id + '\\?'));
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  await expect(summary).toContainText(hotel.name);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const regional = ['LCY', 'LGW', 'LHR', 'LTN', 'SEN', 'STN'];
  const airports = Object.keys(ukPassengerAirports)
    .filter((code) => !regional.includes(code))
    .sort();
  await expect(
    page
      .getByRole('region', { name: 'Flight results' })
      .getByRole('button', { name: 'Refresh flights' }),
  ).toBeEnabled();
  expect([...new Set(searches.map((request) => request.origin))].sort()).toEqual(airports);
  for (const fare of searches.filter((fare) => fare.returnDate === checkOut))
    expect(fare).toMatchObject({
      destination: 'LCY',
      departureDate: date,
      returnDate: checkOut,
      adults: 2,
      children: 1,
    });
  await expect(summary.getByRole('combobox', { name: 'Room and board' })).toHaveValue(rateId);
  const initial = rates.find(
    (request) => request.get('checkIn') === date && request.get('hotelId') === hotel.id,
  );
  expect(Object.fromEntries(initial!)).toMatchObject({
    hotelId: hotel.id,
    destination: '555',
    checkOut,
    nationality: 'IE',
    rooms: JSON.stringify([{ adults: 2, childrenAges: [5] }]),
  });
  const review = new URL(
    (await summary
      .getByRole('link', { name: 'Continue to review flight + hotel prices' })
      .getAttribute('href'))!,
    page.url(),
  );
  expect(review.pathname).toBe('/holidays/review');
  expect(review.searchParams.get('rateId')).toBe(rateId);
  expect(review.searchParams.get('offerId')).toBe(offerId);
  expect(new URL(review.searchParams.get('returnTo')!, page.url()).pathname).toBe(
    '/holidays/' + hotel.id,
  );
});

test('lists return flights for a suggested date when an undated holiday card opens', async ({
  page,
}) => {
  await mockNoRoomRates(page);
  const hotel = {
    id: '6181519',
    name: 'Kullu Hills Hotel',
    city: 'Kullu, HIMACHAL PRADESH',
    countryCode: 'IN',
    latitude: 32.244407,
    longitude: 77.176633,
    facilities: [],
    images: [],
  };
  await page.route('**/api/v1/hotels/destinations', (route) =>
    route.fulfill({
      json: {
        requestId: 'browser-test',
        data: { source: 'live', destinations: [] },
      },
    }),
  );
  await page.route('**/api/v1/hotels/catalog?**', (route) =>
    route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          source: 'live',
          total: 1,
          page: 1,
          pageSize: 20,
          totalPages: 1,
          syncing: false,
          hotels: [hotel],
        },
      },
    }),
  );
  const searches: FlightSearchRequest[] = [];
  await mockFlightSearch(page, (route) => {
    const request = flightSearchRequestSchema.parse(route.request().postDataJSON());
    searches.push(request);
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          offers: [returnOffer(request)],
        },
      },
    });
  });
  await page.route('**/api/v1/hotels/6181519', (route) =>
    route.fulfill({ json: { requestId: 'browser-test', data: hotel } }),
  );
  await page.goto(londonSearch + '&flightHotel=6181519');
  await expect(page.getByRole('heading', { name: hotel.name })).toBeVisible();
  expect(searches).toHaveLength(0);
  await page.getByRole('link', { name: 'View deal', exact: true }).click();
  const results = page.getByRole('region', { name: 'Flight results' });
  await expect(results.getByRole('article')).toHaveCount(6);
  await expect(page.getByText(/suggested departure/i).first()).toBeVisible();
  const suggested = new Date();
  suggested.setUTCDate(suggested.getUTCDate() + 30);
  const departure = suggested.toISOString().slice(0, 10);
  suggested.setUTCDate(suggested.getUTCDate() + 7);
  const inbound = suggested.toISOString().slice(0, 10);
  expect([...new Set(searches.map((r) => r.origin))].sort()).toEqual([
    'LCY',
    'LGW',
    'LHR',
    'LTN',
    'SEN',
    'STN',
  ]);
  for (const request of searches)
    expect(request).toMatchObject({
      destination: 'KUU',
      departureDate: departure,
      returnDate: inbound,
      adults: 2,
    });
  const offerHref = new URL(
    (await results
      .getByRole('link', { name: /Continue/ })
      .first()
      .getAttribute('href'))!,
    page.url(),
  );
  expect(
    new URL(offerHref.searchParams.get('returnTo')!, page.url()).searchParams.get('dealDate'),
  ).toBe(departure);
});

test('keeps flight search available when the selected hotel has no rooms', async ({ page }) => {
  const hotel = {
    id: '123456',
    name: 'Harbour Hotel',
    source: 'live',
    countryCode: 'AE',
    city: 'Dubai',
    latitude: 25.22,
    longitude: 55.31,
    facilities: [],
    images: [],
  };
  const date = new Date().getFullYear() + 1 + '-03-12';
  await mockNoRoomRates(page);
  await page.route('**/api/v1/hotels/destinations', (route) =>
    route.fulfill({
      json: { requestId: 'destinations', data: { source: 'live', destinations: [] } },
    }),
  );
  await page.route('**/api/v1/hotels/' + hotel.id, (route) =>
    route.fulfill({ json: { requestId: 'property', data: hotel } }),
  );
  const searches: FlightSearchRequest[] = [];
  await mockFlightSearch(page, (route) => {
    const request = flightSearchRequestSchema.parse(route.request().postDataJSON());
    searches.push(request);
    return route.fulfill({
      json: {
        requestId: 'air',
        data: {
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          offers: [returnOffer(request)],
        },
      },
    });
  });
  await page.goto(
    '/holidays?destination=42&hotelId=' +
      hotel.id +
      '&departureAirports=LGW&rooms=2&nights=7&date=' +
      date,
  );
  await expect(
    page.getByRole('heading', { name: 'No rooms available for this stay' }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Check flights and other dates' }).click();
  await expect(
    page.getByRole('region', { name: 'Flight results' }).getByRole('article'),
  ).toHaveCount(1);
  expect(searches[0]).toMatchObject({
    origin: 'LGW',
    destination: 'DXB',
    departureDate: date,
    adults: 2,
  });
  await expect(page.getByText('No room rates for this stay.')).toBeVisible();
});

test('uses the same sorted and filtered sample rooms for the list, map and deal link', async ({
  page,
}) => {
  await page.goto(londonSearch);
  await page.getByLabel('Sort by').selectOption('PRICE_ASC');
  const sidebar = page.getByRole('complementary', { name: 'Filter sample hotels' });
  const showFilters = sidebar.getByRole('button', { name: /^Filters/ });
  if (await showFilters.isVisible()) await showFilters.click();
  await sidebar
    .getByRole('group', { name: 'Board basis' })
    .getByRole('checkbox', { name: /Breakfast included/ })
    .check();
  await sidebar.getByRole('checkbox', { name: 'Free cancellation option' }).check();
  await sidebar.getByRole('button', { name: 'Total price' }).click();
  const card = page.getByRole('article').first();
  await expect(card).toContainText('Free cancellation option');
  const deal = card.getByRole('link', { name: 'View deal' });
  const link = new URL((await deal.getAttribute('href'))!, page.url());
  expect(link.searchParams.get('room')).toBe('flexible-balcony');
  const query = await expectHolidayResults(page);
  expect(query.get('boardBasis')).toBe('Breakfast included');
  expect(query.get('refundable')).toBe('1');
  expect(query.get('sort')).toBe('PRICE_ASC');
  expect(query.get('priceView')).toBe('total');
  await page.route('https://tile.openstreetmap.org/**', (route) => route.abort());
  const hotelName = await card.getByRole('heading').first().innerText();
  await page.reload();
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  const map = page.getByRole('dialog', { name: /holidays? found/ });
  await expect(map).toBeVisible();
  await map
    .getByRole('region', { name: 'Interactive hotel map' })
    .getByRole('button', { name: hotelName })
    .click();
  const mapDeal = map.getByRole('link', { name: 'View deal at ' + hotelName });
  await expect(mapDeal).toHaveAttribute('href', link.pathname + link.search);
  expect(new URL((await mapDeal.getAttribute('href'))!, page.url()).searchParams.get('room')).toBe(
    'flexible-balcony',
  );
});

test('automatically prices the V Luxury Resort and clears the room on an optional country change', async ({
  page,
}) => {
  const hotel = {
    id: '5021318',
    name: 'The V Luxury Resort Sahl Hasheesh',
    city: 'Hurghada',
    countryCode: 'EG',
    latitude: 27.05,
    longitude: 33.9,
    images: [],
    facilities: [],
    source: 'live',
  };
  const checked: URLSearchParams[] = [];
  const response = (data: unknown) => ({ json: { requestId: 'resort-test', data } });
  await page.route('**/api/v1/hotels/5021318', (route) => route.fulfill(response(hotel)));
  await page.route('**/api/v1/hotels/destinations', (route) =>
    route.fulfill(
      response({
        source: 'live',
        destinations: [{ id: '121580', name: 'Hurghada', countryCode: 'EG' }],
      }),
    ),
  );
  await mockFlightSearch(page, (route) =>
    route.fulfill(response({ expiresAt: new Date(Date.now() + 600000).toISOString(), offers: [] })),
  );
  await page.route('**/api/v1/hotels/search?**', (route) => {
    const request = new URL(route.request().url()).searchParams;
    checked.push(request);
    const amount = request.get('nationality') === 'IE' ? 60000 : 50000;
    const rate = {
      rateId: crypto.randomUUID(),
      mealType: 'All inclusive',
      roomName: 'Garden room',
      refundable: false,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      price: {
        currency: 'GBP',
        baseAmount: amount,
        taxAmount: 0,
        feeAmount: 0,
        discountAmount: 0,
        markupAmount: 0,
        totalAmount: amount,
      },
      averagePerTraveller: amount / 2,
    };
    return route.fulfill(response({ hotels: [{ hotel, rates: [rate] }] }));
  });
  const year = new Date().getFullYear() + 1;
  await page.goto(
    '/holidays/l/?date=' + year + '-12-04&boardBasis=&masterId=13208375&rooms=2&nights=7',
  );
  await expect(page.getByRole('heading', { name: hotel.name, level: 1 })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Departure airport' })).toHaveValue(
    'Any airport',
  );
  await expect(page.getByRole('group', { name: 'Departure calendar' })).toBeVisible();
  await expect(page.getByText(/nationality/i)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const open = page.getByRole('button', { name: 'See live prices' });
  await expect(open).toHaveCount(0);
  const calendar = page.getByRole('group', { name: 'Departure calendar' });
  await expect(calendar.locator('[aria-pressed=true]')).toContainText('£250.00');
  expect(Object.fromEntries(checked[0]!)).toMatchObject({
    hotelId: '5021318',
    checkIn: year + '-12-04',
    checkOut: year + '-12-11',
    nationality: 'GB',
    rooms: JSON.stringify([{ adults: 2, childrenAges: [] }]),
  });
  await page.getByRole('combobox', { name: 'Room and board' }).selectOption({ index: 1 });
  await expect(page).toHaveURL(/dealRoom=/);
  await page.getByRole('button', { name: 'Rates for United Kingdom' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Ireland', exact: true }).click();
  await expect(calendar.locator('[aria-pressed=true]')).toContainText('£300.00');
  await expect(page).not.toHaveURL(/dealRoom=/);
  await page.getByRole('link', { name: 'Back to holiday results' }).click();
  await expect
    .poll(() => checked.some((q) => q.get('nationality') === 'IE' && !q.has('hotelId')))
    .toBe(true);
  await expect(open).toHaveCount(0);
});

test('opens the shared Hurghada deal and rechecks the edited airports, nights, board and party', async ({
  page,
}) => {
  const hotel = {
    id: '1237162',
    name: 'Caves Beach Resort',
    city: 'Hurghada',
    countryCode: 'EG',
    latitude: 27.322,
    longitude: 33.706,
    images: [],
    facilities: [],
  };
  const year = new Date().getFullYear() + 1;
  const date = year + '-01-22';
  const hotelSearches: URLSearchParams[] = [];
  const flightSearches: FlightSearchRequest[] = [];
  await page.route('**/api/v1/hotels/1237162', (route) =>
    route.fulfill({
      json: { requestId: 'browser-test', data: hotel },
    }),
  );
  await mockFlightSearch(page, (route) => {
    flightSearches.push(flightSearchRequestSchema.parse(route.request().postDataJSON()));
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: { expiresAt: new Date(Date.now() + 600000).toISOString(), offers: [] },
      },
    });
  });
  const price = {
    currency: 'GBP',
    baseAmount: 50000,
    taxAmount: 0,
    markupAmount: 0,
    discountAmount: 0,
    feeAmount: 0,
    totalAmount: 50000,
  };
  await page.route('**/api/v1/hotels/search?**', (route) => {
    hotelSearches.push(new URL(route.request().url()).searchParams);
    const rates = [
      ['055d42da-215a-4389-9836-e18f7349cbae', 'Breakfast included'],
      ['39520bc7-bc68-4150-b156-8a5e4fea1486', 'All inclusive'],
    ].map(([rateId, mealType]) => ({
      rateId,
      mealType,
      roomName: 'Double room',
      refundable: false,
      price,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    }));
    return route.fulfill({
      json: { requestId: 'browser-test', data: { hotels: [{ hotel, rates }] } },
    });
  });
  await page.goto(
    '/holidays/l/?masterId=449586&date=' + date + '&nights=7&departureAirports=&rooms=2',
  );
  await expect(page).toHaveURL(/\/holidays\/1237162\?/);
  const editor = page.getByRole('group', { name: 'Edit holiday search' });
  const airport = editor.getByRole('combobox', { name: 'Departure airport' });
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  await expect(airport).toHaveValue('Any airport');
  await expect(summary.locator('time').last()).toHaveAttribute('datetime', year + '-01-29');
  const resultsHref = await page
    .getByRole('link', { name: 'Back to holiday results' })
    .getAttribute('href');

  await airport.fill('MAN');
  await page.getByRole('option', { name: /Manchester/ }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(airport).toHaveValue(/Manchester/);
  await editor.getByRole('button', { name: 'How long, 7 nights' }).click();
  await page
    .getByRole('dialog', { name: 'How long' })
    .getByRole('button', { name: '12 nights' })
    .click();
  await expect(summary.locator('time').last()).toHaveAttribute('datetime', year + '-02-03');
  await editor.getByRole('button', { name: /^Rooms,/ }).click();
  await page.getByRole('button', { name: 'Add another room' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(summary).toContainText('4 guests');
  await expect
    .poll(() =>
      flightSearches.some(
        (request) =>
          request.origin === 'MAN' &&
          request.destination === 'HRG' &&
          request.returnDate === year + '-02-03' &&
          request.adults === 4,
      ),
    )
    .toBe(true);

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() =>
      hotelSearches.some(
        (request) =>
          request.get('checkIn') === date &&
          request.get('checkOut') === year + '-02-03' &&
          request.get('hotelId') === hotel.id &&
          request.get('rooms') ===
            JSON.stringify([
              { adults: 2, childrenAges: [] },
              { adults: 2, childrenAges: [] },
            ]),
      ),
    )
    .toBe(true);
  const room = summary.getByRole('combobox', { name: 'Room and board' });
  await room.selectOption('055d42da-215a-4389-9836-e18f7349cbae');
  await editor.getByLabel('Board basis').selectOption('All inclusive');
  await expect(room).toHaveValue('');
  await expect(room.getByRole('option', { name: /Breakfast/ })).toHaveCount(0);
  await expect(room.getByRole('option', { name: /All inclusive/ })).toHaveCount(1);
  await page.reload();
  await expect(editor.getByLabel('Board basis')).toHaveValue('All inclusive');
  await expect(airport).toHaveValue(/Manchester/);
  await expect(editor.getByRole('button', { name: /^Rooms,/ })).toContainText('2 Rooms, 4 Adults');
  await expect(page.getByRole('link', { name: 'Back to holiday results' })).toHaveAttribute(
    'href',
    resultsHref!,
  );
  await page.goBack();
  await expect(editor.getByLabel('Board basis')).toHaveValue('');
  await expect(room).toHaveValue('055d42da-215a-4389-9836-e18f7349cbae');
  await page.goForward();
  await expect(editor.getByLabel('Board basis')).toHaveValue('All inclusive');
  await expect(room).toHaveValue('');
});

test('reports Caves Beach airline connection errors and retries only unchecked airports', async ({
  page,
}) => {
  await mockNoRoomRates(page);
  const date = new Date().getFullYear() + 1 + '-01-22';
  await page.route('**/api/v1/hotels/1237162', (route) =>
    route.fulfill({
      json: {
        requestId: 'hotel',
        data: {
          id: '1237162',
          name: 'Caves Beach Resort',
          city: 'Hurghada',
          countryCode: 'EG',
          latitude: 27.322,
          longitude: 33.706,
          facilities: [],
          images: [],
        },
      },
    }),
  );
  let phase: 'disabled' | 'authentication' | 'partial' | 'first-recovery' | 'recovered' =
    'disabled';
  const searches: string[] = [];
  await mockFlightSearch(page, (route) => {
    const criteria = flightSearchRequestSchema.parse(route.request().postDataJSON());
    expect(criteria.destination).toBe('HRG');
    searches.push(criteria.origin);
    const blocked = phase === 'disabled' || phase === 'authentication';
    const rejected =
      (phase === 'partial' && criteria.origin === 'BHD') ||
      ((phase === 'partial' || phase === 'first-recovery') && criteria.origin === 'ABZ');
    if (blocked || rejected) {
      const code =
        phase === 'disabled'
          ? 'FLIGHT_SUPPLIER_NOT_CONFIGURED'
          : phase === 'authentication'
            ? 'FLIGHT_AUTHENTICATION_FAILED'
            : 'FLIGHT_REQUEST_REJECTED';
      return route.fulfill({
        status: blocked ? 503 : 502,
        json: {
          code,
          message: 'Flight search unavailable.',
          requestId: 'fare-reference',
        },
      });
    }
    return route.fulfill({
      json: {
        requestId: 'fares',
        data: {
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          offers:
            criteria.origin === 'LGW' || phase === 'first-recovery' || phase === 'recovered'
              ? [returnOffer(criteria)]
              : [],
        },
      },
    });
  });
  await page.goto(
    '/holidays/l/?masterId=449586&date=' + date + '&nights=7&departureAirports=&rooms=2',
  );
  const panel = page.getByRole('region', { name: 'Flight results' });
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  const retry = panel.getByRole('button', { name: 'Retry unavailable airports' });
  const hotelOnly = summary.getByRole('link', { name: 'Continue with hotel only' });
  await expect(hotelOnly).toBeVisible();
  await expect(summary).toContainText('Live airline searches are not enabled');
  await expect(panel).toHaveCount(0);
  const dealUrl = page.url();
  await hotelOnly.click();
  await expect(page).toHaveURL(/\/hotels\/1237162\?/);
  expect(new URL(page.url()).searchParams.get('checkIn')).toBe(date);

  phase = 'authentication';
  searches.length = 0;
  await page.goto(dealUrl);
  await expect(summary).toContainText('could not sign in to the airline supplier');
  await expect(summary).toContainText('HRG');
  await expect(summary).not.toContainText('No return fares');
  await expect(summary.getByRole('button', { name: 'Retry flight search' })).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(hotelOnly).toBeVisible();
  expect(searches.length).toBeLessThanOrEqual(3);

  phase = 'partial';
  searches.length = 0;
  await page.reload();
  await expect(panel).toContainText('Couldn’t check flights from Aberdeen, Belfast City.');
  await expect(retry).toBeEnabled();
  expect(new Set(searches)).toEqual(new Set(Object.keys(ukPassengerAirports)));

  phase = 'first-recovery';
  searches.length = 0;
  await retry.click();
  await expect(panel.getByRole('article')).toHaveCount(2);
  await expect(retry).toBeEnabled();
  expect(searches.sort()).toEqual(['ABZ', 'BHD']);
  await expect(panel).toContainText('Couldn’t check flights from Aberdeen.');

  phase = 'recovered';
  searches.length = 0;
  await retry.click();
  await expect(panel.getByRole('article')).toHaveCount(3);
  expect(searches).toEqual(['ABZ']);
  await expect(panel.getByRole('alert')).toHaveCount(0);
});

test('keeps seven hotel nights after an overnight outbound and rechecks the return day', async ({
  page,
}) => {
  const year = new Date().getFullYear() + 1;
  const departure = year + '-01-28';
  const checkIn = year + '-01-29';
  const checkOut = year + '-02-05';
  const hotel = {
    id: '123',
    source: 'live',
    name: 'Example Marina Hotel',
    city: 'Dubai',
    countryCode: 'AE',
    facilities: [],
    images: [],
  };
  await page.route('**/api/v1/hotels/123', (route) =>
    route.fulfill({ json: { requestId: 'browser-test', data: hotel } }),
  );
  const checkedStays: string[] = [];
  await page.route('**/api/v1/hotels/search?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const start = params.get('checkIn');
    checkedStays.push(start + '/' + params.get('checkOut'));
    const amount = start === year + '-01-27' ? 54000 : 60000;
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          hotels: [
            {
              hotel,
              rates: [
                {
                  rateId: crypto.randomUUID(),
                  roomName: 'Double room',
                  mealType: 'Breakfast included',
                  refundable: false,
                  expiresAt: new Date(Date.now() + 600000).toISOString(),
                  averagePerTraveller: amount / 2,
                  price: {
                    currency: 'GBP',
                    baseAmount: amount,
                    taxAmount: 0,
                    feeAmount: 0,
                    markupAmount: 0,
                    discountAmount: 0,
                    totalAmount: amount,
                  },
                },
              ],
            },
          ],
        },
      },
    });
  });
  const estimates: { rateId: string; offerId: string }[] = [];
  await page.route('**/api/v1/holidays/estimate', (route) => {
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type',
        },
      });
    estimates.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: {
          currency: 'GBP',
          totalAmount: 116000,
          averagePerTraveller: 58000,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        },
      },
    });
  });
  const returns: string[] = [];
  await mockFlightSearch(page, (route) => {
    const request = flightSearchRequestSchema.parse(route.request().postDataJSON());
    returns.push(request.returnDate!);
    const offer = returnOffer(request);
    offer.segments[0]![0]!.arrival = checkIn + 'T03:35:00';
    const offers = [offer];
    if (request.returnDate === checkOut) {
      // A cheaper same-day flight on this return date would give eight hotel nights.
      offers.unshift(returnOffer(request, -4000));
    }
    return route.fulfill({
      json: {
        requestId: 'browser-test',
        data: { expiresAt: new Date(Date.now() + 600000).toISOString(), offers },
      },
    });
  });
  await page.goto(
    '/holidays/123?' +
      new URLSearchParams({
        date: departure,
        nights: '7',
        rooms: '2',
        departureAirports: 'LHR',
        nationality: 'GB',
      }),
  );
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  const review = summary.getByRole('link', { name: 'Review flight + hotel prices' });
  await expect(summary).toContainText('29 Jan ' + year + ' – 5 Feb ' + year);
  const board = summary.getByRole('combobox', { name: 'Room and board' });
  await board.selectOption({ index: 1 });
  await expect(review).toHaveCount(0);
  expect(estimates).toEqual([]);
  await summary.getByRole('button', { name: 'Use return date 5 Feb ' + year }).click();
  await expect.poll(() => returns.at(-1)).toBe(checkOut);
  await expect(summary.getByRole('button', { name: 'Use return date 5 Feb ' + year })).toHaveCount(
    0,
  );
  await expect.poll(() => checkedStays).toContain(checkIn + '/' + checkOut);
  const price = summary.getByRole('definition').filter({ hasText: '£580.00' });
  await expect(price).toBeVisible();
  await expect(summary.getByText('Total price', { exact: true })).toBeVisible();
  await expect(review).toBeVisible();
  const selectedReview = new URL((await review.getAttribute('href'))!, page.url());
  expect(estimates.at(-1)).toEqual({
    rateId: selectedReview.searchParams.get('rateId'),
    offerId: selectedReview.searchParams.get('offerId'),
  });
  const overnight = page
    .getByRole('region', { name: 'Flight results' })
    .getByRole('article')
    .filter({ hasText: '03:35' });
  expect(await overnight.getByRole('link', { name: /Continue/ }).getAttribute('href')).toBe(
    selectedReview.pathname + selectedReview.search,
  );
  await expect(summary).toContainText('£1,160.00');
  const enquire = await summary
    .getByRole('link', { name: 'Review a flight + hotel enquiry' })
    .getAttribute('href');
  const plan = JSON.parse(new URL(enquire!, page.url()).searchParams.get('plan')!);
  expect(plan).toMatchObject({
    departure,
    firstCheckIn: checkIn,
    stops: [{ nights: 7 }],
    requestedFlights: [{ arrival: checkIn + 'T03:35:00' }, { departure: checkOut + 'T11:00:00' }],
  });
  const comparison = page.getByRole('status').filter({ hasText: 'A lower room price this month' });
  await expect(comparison).toContainText('£30.00 per person');
  await page.getByRole('switch', { name: 'Show total price' }).click();
  await expect(comparison).toContainText('£60.00 for your group');
  expect(returns).toContain(year + '-02-04');
  const sameDay = page
    .getByRole('region', { name: 'Flight results' })
    .getByRole('article')
    .filter({ hasText: '20:15' });
  await sameDay.getByRole('button', { name: 'Select flight' }).click();
  await expect(price).toHaveCount(0);
  await expect(review).toHaveCount(0);
});

test('shows room prices while a nearby date is slow and retries unchecked dates', async ({
  page,
}) => {
  const year = new Date().getFullYear() + 1;
  const jan = year + '-01-';
  const feb = year + '-02-';
  const departures: string[] = [];
  const slowDate = Promise.withResolvers<void>();
  let rejectFebruary = true;
  const hotel = {
    id: '123',
    name: 'Example Marina Hotel',
    source: 'live',
    city: 'Dubai',
    countryCode: 'AE',
    facilities: [],
    images: [],
  };
  await page.route('**/api/v1/hotels/123', (route) =>
    route.fulfill({ json: { requestId: 'browser-test', data: hotel } }),
  );
  await mockFlightSearch(page, (route) =>
    route.fulfill({
      json: {
        requestId: 'browser-test',
        data: { expiresAt: new Date(Date.now() + 600000).toISOString(), offers: [] },
      },
    }),
  );
  await page.route('**/api/v1/hotels/search?**', async (route) => {
    const checkIn = new URL(route.request().url()).searchParams.get('checkIn')!;
    departures.push(checkIn);
    if (checkIn === jan + '14') await slowDate.promise;
    if (rejectFebruary && checkIn === feb + '08')
      return route.fulfill({
        status: 429,
        json: { requestId: 'browser-test', code: 'RATE_LIMIT', message: 'Please try again later.' },
      });
    const amount = checkIn === jan + '17' ? 58000 : checkIn === feb + '05' ? 64000 : 0;
    const rates = amount
      ? [
          {
            rateId: crypto.randomUUID(),
            roomName: 'Double room',
            mealType: 'Room only',
            refundable: false,
            expiresAt: new Date(Date.now() + 600000).toISOString(),
            averagePerTraveller: amount / 2,
            price: {
              currency: 'GBP',
              baseAmount: amount,
              totalAmount: amount,
              taxAmount: 0,
              discountAmount: 0,
              markupAmount: 0,
              feeAmount: 0,
            },
          },
        ]
      : [];
    return route.fulfill({
      json: { requestId: 'browser-test', data: { hotels: rates.length ? [{ hotel, rates }] : [] } },
    });
  });
  await page.goto(
    '/holidays/123?' +
      new URLSearchParams({
        date: jan + '15',
        nights: '7',
        rooms: '2',
        departureAirports: 'LHR',
        nationality: 'GB',
      }),
  );
  const calendar = page.getByRole('group', { name: 'Departure calendar' });
  // One of the first requests stays blocked. Even the last date should still populate.
  await expect(
    page.getByRole('status').filter({ hasText: 'Checked 30 of 31 dates' }),
  ).toBeVisible();
  expect(departures.indexOf(jan + '14')).toBeLessThan(departures.indexOf(jan + '01'));
  await expect(calendar.getByRole('button', { name: /14 January/ }).locator('small')).toHaveCount(
    0,
  );
  await expect(calendar.getByRole('button', { name: /31 January/ })).toContainText('No rooms');
  await expect(calendar.getByRole('button', { name: /15 January/ })).toContainText('No rooms');
  await expect(calendar.getByRole('button', { name: /17 January/ })).toContainText('£290.00');
  await expect(calendar.locator('[data-cheapest]')).toHaveCount(0);
  slowDate.resolve();
  await expect(calendar.locator('button small')).toHaveCount(31);
  await expect(
    page.getByRole('status').filter({ hasText: 'Rooms available this month' }),
  ).toContainText('£290.00 per person');
  await page.getByRole('switch', { name: 'Show total price' }).click();
  await expect(calendar.getByRole('button', { name: /17 January/ })).toContainText('£580.00');
  await calendar.getByRole('button', { name: 'Next month' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Rooms available this month' }),
  ).toContainText('Some dates could not be checked');
  await expect(calendar.getByRole('button', { name: /, 5 February/ })).toContainText('£640.00');
  await expect(calendar.getByRole('button', { name: /, 4 February/ })).toContainText('No rooms');
  await expect(calendar.getByRole('button', { name: /, 8 February/ })).not.toContainText(
    'No rooms',
  );
  await expect(calendar.getByRole('button', { name: /, 8 February/ })).toContainText('Unchecked');
  rejectFebruary = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(calendar.getByRole('button', { name: /, 8 February/ })).toContainText('No rooms');
  const febDays = new Date(Date.UTC(year, 2, 0)).getUTCDate();
  await expect(calendar.locator('button small')).toHaveCount(febDays);
  expect(new Set(departures.filter((date) => date.startsWith(feb))).size).toBe(febDays);
  await calendar.getByRole('button', { name: /, 5 February/ }).click();
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  await expect(summary.getByRole('combobox', { name: 'Room and board' })).toContainText(
    'Double room',
  );
  await expect(summary).toContainText('5 Feb ' + year + ' – 12 Feb ' + year);
  expect(departures.filter((day) => day === feb + '05')).toHaveLength(1);
});

async function openAlternativeFlights(page: Page, failComparison = false) {
  const month = new Date().getFullYear() + 1 + '-12-';
  const date = month + '04';
  const hotel = {
    id: '123',
    name: 'Example Beach Resort',
    source: 'live',
    city: 'Hurghada',
    countryCode: 'EG',
    latitude: 27.322,
    longitude: 33.706,
    facilities: [],
    images: [],
  };
  const searches: string[] = [];
  const rooms: string[] = [];
  const estimates: string[] = [];
  let details = 0;
  const expiresAt = new Date(Date.now() + 600000).toISOString();
  const response = (data: unknown) => ({ json: { requestId: 'browser-test', data } });
  await page.route('**/api/v1/hotels/123', (route) => {
    details++;
    return route.fulfill(response(hotel));
  });
  await page.route('**/api/v1/hotels/search?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    rooms.push(params.get('checkIn') + '/' + params.get('checkOut'));
    const day = Number(params.get('checkIn')?.slice(-2));
    if (day >= 24 && day <= 26) return route.fulfill(response({ hotels: [] }));
    const amount = day === 4 ? 14844 : day === 19 ? 14630 : 14900 + 2 * ((day * 137) % 1200);
    return route.fulfill(
      response({
        hotels: [
          {
            hotel,
            rates: [
              {
                rateId: crypto.randomUUID(),
                roomName: 'Double room',
                mealType: 'Breakfast included',
                refundable: true,
                expiresAt,
                averagePerTraveller: amount / 2,
                price: {
                  currency: 'GBP',
                  baseAmount: amount,
                  totalAmount: amount,
                  taxAmount: 0,
                  discountAmount: 0,
                  markupAmount: 0,
                  feeAmount: 0,
                },
              },
            ],
          },
        ],
      }),
    );
  });
  await page.route('**/api/v1/holidays/estimate', (route) => {
    if (route.request().method() === 'POST') estimates.push(route.request().postData()!);
    return route.fulfill(
      response({
        totalAmount: 34844,
        averagePerTraveller: 17422,
        currency: 'GBP',
        expiresAt,
      }),
    );
  });
  await mockFlightSearch(page, (route) => {
    const criteria = flightSearchRequestSchema.parse(route.request().postDataJSON());
    const { origin, returnDate } = criteria;
    searches.push(origin + '/' + returnDate);
    if (failComparison && returnDate === month + '07') {
      failComparison = false;
      return route.fulfill({
        status: 429,
        json: { requestId: 'browser-test', code: 'RATE_LIMIT', message: 'Try again later.' },
      });
    }
    const offers = Array.from({ length: 6 }, (_, i) => {
      const offer = returnOffer(criteria);
      const amount =
        20000 + i * 2000 + (origin === 'MAN' ? 1000 : 0) + (returnDate === month + '10' ? 4000 : 0);
      const airline = origin === 'MAN' ? 'Example Air' : 'Sample Jet';
      const hour = 10 + i;
      return {
        ...offer,
        averagePerTraveller: amount / 2,
        price: { ...offer.price, totalAmount: amount, baseAmount: amount - 10000 },
        segments: [
          [
            {
              origin,
              destination: 'HRG',
              airline,
              flightNumber: 'SA10' + i,
              checkedBaggage: '20 KG',
              departure: date + 'T' + hour + ':05:00Z',
              arrival: date + 'T' + (hour + 7) + ':30:00+02:00',
            },
          ],
          [
            {
              origin: 'HRG',
              destination: origin,
              airline,
              flightNumber: 'SA11' + i,
              checkedBaggage: '20 KG',
              departure: returnDate + 'T17:30:00+02:00',
              arrival: returnDate + 'T21:30:00Z',
            },
          ],
        ],
      };
    });
    return route.fulfill(response({ expiresAt, offers }));
  });
  await page.goto(
    '/holidays/123?' +
      new URLSearchParams({
        date,
        nights: '7',
        rooms: '2',
        departureAirports: 'LTN,MAN',
        nationality: 'GB',
      }),
  );
  const panel = page.getByRole('region', { name: 'Flight results' });
  const calendar = page.getByRole('group', { name: 'Departure calendar' });
  await expect(panel.getByRole('article')).toHaveCount(10);
  await expect(calendar.locator('button small')).toHaveCount(31);
  await expect(calendar.locator('[data-cheapest]')).toContainText('−£1.07');
  await expect(calendar.getByText('No rooms', { exact: true })).toHaveCount(3);
  expect(details).toBe(1);
  expect([...searches].sort()).toEqual(['LTN/' + month + '11', 'MAN/' + month + '11']);
  const lengths = panel.getByRole('group', { name: 'Compare lengths of stay' });
  if (!failComparison) {
    const monthView = page.getByRole('region', { name: 'Choose your departure date' });
    await monthView.screenshot({
      path: test.info().outputPath('calendar.png'),
      animations: 'disabled',
    });
  }
  await page
    .getByRole('heading', { name: 'Alternative flights' })
    .evaluate((node) => node.scrollIntoView({ block: 'start', behavior: 'instant' }));
  return { panel, lengths, searches, rooms, estimates, month };
}

test('compares alternative fares, filters and pages without repeating airport or stay searches', async ({
  page,
}, testInfo) => {
  const { panel, lengths, searches, rooms, estimates, month } = await openAlternativeFlights(page);
  const six = lengths.getByRole('button', { name: '6 nights' });
  await expect(six).toContainText('+£20 pp');
  await expect(lengths.getByRole('button', { name: '14 nights' })).toContainText('Same fare');
  await expect(panel.getByRole('article').nth(1)).toContainText('+£5 pp');
  await expect(panel.getByRole('article').first()).toContainText('5h 25m');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await testInfo.attach('Alternative flights', {
    body: await page.screenshot({
      path: testInfo.outputPath('flight-list.png'),
      animations: 'disabled',
    }),
    contentType: 'image/png',
  });
  await panel.getByRole('button', { name: 'Next flight page' }).click();
  await expect(panel.getByRole('article')).toHaveCount(2);
  await showFlightFilters(panel);
  await panel.getByRole('checkbox', { name: 'Manchester' }).check();
  await expect(panel.getByRole('article')).toHaveCount(6);
  await expect(panel.getByRole('button', { name: 'Next flight page' })).toHaveCount(0);
  await panel.getByRole('checkbox', { name: 'Return to same airport' }).check();
  await panel.getByRole('button', { name: 'Clear filters' }).click();
  await panel.getByRole('checkbox', { name: 'Add checked bags for all passengers' }).check();
  await expect(panel).toContainText('Choose bags and check the cost at review');
  await page.getByRole('switch', { name: 'Show total price' }).click();
  await expect(six).toContainText('+£40.00 total');
  await expect(panel.getByRole('article').nth(1)).toContainText('+£10.00');
  expect(rooms).toHaveLength(31);
  expect(new Set(rooms).size).toBe(31);
  expect(estimates.length).toBeGreaterThan(0);
  expect(new Set(estimates).size).toBe(estimates.length);
  expect(searches.filter((key) => key.startsWith('MAN/'))).toHaveLength(1);
  expect(searches).toHaveLength(7);
  await six.click();
  const summary = page.getByRole('complementary', { name: 'Your holiday' });
  await expect(summary).toContainText('6 nights');
  await expect(summary).toContainText('£240.00 for all passengers');
  await expect(panel.getByRole('button', { name: 'Refresh flights' })).toBeEnabled();
  expect(searches.filter((key) => key === 'LTN/' + month + '10')).toHaveLength(1);
  const link = panel
    .getByRole('article')
    .first()
    .getByRole('link', { name: /Continue/ });
  await expect(link).toHaveAttribute('href', /holidays\/review\?/);
  await link.click();
  await expect(page).toHaveURL(/holidays\/review\?/);
  const back = new URL(new URL(page.url()).searchParams.get('returnTo')!, page.url());
  expect(back.searchParams.get('dealNights')).toBe('6');
  expect(back.searchParams.get('dealBags')).toBe('all');
  expect(back.searchParams.get('dealRoom')).toBeTruthy();
  expect(back.searchParams.get('dealOrigin')).toBe('LTN');
});

test('an unavailable stay comparison can be searched explicitly', async ({ page }) => {
  const { panel, lengths, searches, month } = await openAlternativeFlights(page, true);
  const three = lengths.getByRole('button', { name: '3 nights' });
  const key = 'LTN/' + month + '07';
  await expect.poll(() => searches.filter((entry) => entry === key).length).toBe(1);
  await expect(three).toContainText('Check fares');
  await three.click();
  await expect(three).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('button', { name: 'Refresh flights' })).toBeEnabled();
  await expect(panel.getByRole('article').first()).toContainText('London Luton');
  expect(searches.filter((entry) => entry === key)).toHaveLength(2);
});
