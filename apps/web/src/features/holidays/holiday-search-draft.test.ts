import { describe, expect, it } from 'vitest';

import {
  editedHolidayDealParams,
  holidayDealResultsParams,
  linkedHolidayHref,
} from './holiday-results-query';
import {
  changeDeparture,
  changeDepartureMonth,
  holidayEnquiryHref,
  holidayResultsHref,
  type HolidaySearchDraft,
  initialHolidaySearchDraft,
  packageEnquiryTarget,
  packageSearchTarget,
  parseOpenPlan,
  previewEnquiryHref,
  readHolidayResults,
  sampleStayForDraft,
} from './holiday-search-draft';
import { parsePlan } from './itinerary';

const today = '2027-01-01';
const selected: HolidaySearchDraft = {
  ...initialHolidaySearchDraft(),
  destination: '3100',
  destinationLabel: 'Dubai',
  destinationCountryCode: 'AE',
  destinationRegion: 'Dubai',
  checkIn: '2027-02-28',
  checkOut: '2027-03-03',
  nights: 3,
  flexibility: 7,
  airport: 'EDI',
  additionalAirports: ['MAN'],
  rooms: [
    { adults: 2, childrenAges: [0, 17] },
    { adults: 1, childrenAges: [7] },
  ],
};

function url(href: string) {
  return new URL(href, 'https://example.invalid');
}

describe('shareable holiday results', () => {
  it('opens the linked Hurghada property with any airport, one room and seven nights', () => {
    const link = url(
      linkedHolidayHref({
        masterId: '449586',
        date: '2027-01-22',
        nights: '7',
        departureAirports: '',
        rooms: '2',
      }),
    );
    expect(link.pathname).toBe('/holidays/1237162');
    expect(readHolidayResults(link.searchParams, today)).toMatchObject({
      invalid: false,
      draft: {
        airport: 'ANY',
        destination: '121580',
        destinationCountryCode: 'EG',
        checkIn: '2027-01-22',
        checkOut: '2027-01-29',
        rooms: [{ adults: 2, childrenAges: [] }],
      },
    });
  });

  it('opens The V Luxury Resort with the linked December stay and any airport', () => {
    const link = url(
      linkedHolidayHref({
        masterId: '13208375',
        date: '2027-12-04',
        boardBasis: '',
        rooms: '2',
        nights: '7',
      }),
    );
    expect(link.pathname).toBe('/holidays/5021318');
    expect(link.searchParams.has('nationality')).toBe(false);
    expect(link.searchParams.has('dealBoard')).toBe(false);
    expect(readHolidayResults(link.searchParams, today)).toMatchObject({
      invalid: false,
      draft: {
        destination: '121580',
        destinationLabel: 'Hurghada',
        airport: 'ANY',
        checkIn: '2027-12-04',
        checkOut: '2027-12-11',
        rooms: [{ adults: 2, childrenAges: [] }],
      },
    });
  });

  it('keeps unmatched external references in the hotel selector with the supplied travel details', () => {
    const link = url(
      linkedHolidayHref({
        masterId: '1237162',
        date: '2027-02-26',
        nights: '7',
        departureAirports: 'MAN',
        rooms: '2-5',
      }),
    );
    expect(link.pathname).toBe('/holidays');
    expect(link.searchParams.get('chooseHotel')).toBe('1');
    expect(readHolidayResults(link.searchParams, today)).toMatchObject({
      invalid: false,
      draft: { airport: 'MAN', checkOut: '2027-03-05', rooms: [{ adults: 2, childrenAges: [5] }] },
    });
  });

  it('updates the deal party and airports, discards stale choices and keeps the original results link', () => {
    const original = new URLSearchParams(
      'date=2027-01-22&nights=7&departureAirports=&rooms=2&nationality=GB',
    );
    const current = new URLSearchParams(original);
    current.set('dealCurrency', 'EUR');
    for (const key of ['dealOffer', 'dealRoom', 'dealOrigin', 'dealArrival', 'dealReturn'])
      current.set(key, 'old');
    const edited = editedHolidayDealParams(current, selected);
    const { dealQuery, resultsQuery } = holidayDealResultsParams(edited);
    original.delete('nationality');
    expect(resultsQuery.toString()).toEqual(original.toString());
    expect(edited.get('dealDate')).toBe(selected.checkIn);
    expect(edited.get('dealNights')).toBe(String(selected.nights));
    expect(edited.has('nationality')).toBe(false);
    expect(edited.get('dealCurrency')).toBe('EUR');
    for (const key of ['dealOffer', 'dealRoom', 'dealOrigin', 'dealArrival', 'dealReturn'])
      expect(edited.has(key)).toBe(false);
    expect(readHolidayResults(dealQuery)).toMatchObject({
      invalid: false,
      draft: {
        airport: selected.airport,
        additionalAirports: selected.additionalAirports,
        rooms: selected.rooms,
      },
    });
    edited.append('dealRooms', '3');
    expect(readHolidayResults(holidayDealResultsParams(edited).dealQuery).invalid).toBe(true);
  });

  it('opens the supplied London search as one room for two adults and no chosen date', () => {
    const query = 'departureAirports=LON&nights=7&rooms=2&flexibility=0&sort=POPULAR';
    const fromLink = readHolidayResults(new URLSearchParams(query));
    expect(fromLink).toEqual({
      draft: initialHolidaySearchDraft(),
      sort: 'POPULAR',
      page: 1,
      invalid: false,
    });
    expect(holidayResultsHref(fromLink.draft)).toBe('/holidays?' + query);
    expect(packageSearchTarget(initialHolidaySearchDraft(), today)).toEqual({
      href: '/holidays?' + query,
    });
  });

  it('reads regional airport groups beside individual departures', () => {
    expect(readHolidayResults({ departureAirports: 'LON,BHX-EMA-MAN' })).toMatchObject({
      invalid: false,
      draft: { airport: 'LON', additionalAirports: ['BHX', 'EMA', 'MAN'] },
    });
  });

  it('round-trips each airport, room, child age, selected hotel, dates, sort and page', () => {
    const draft = { ...selected, hotelId: '40223', hotelName: 'Hotel 24 & Spa' };
    const params = url(holidayResultsHref(draft, 'PRICE_DESC', 3)).searchParams;
    expect(params.get('rooms')).toBe('2-0-17,1-7');
    expect(params.get('departureAirports')).toBe('EDI,MAN');
    for (const input of [params, Object.fromEntries(params)]) {
      expect(readHolidayResults(input)).toEqual({
        draft,
        sort: 'PRICE_DESC',
        page: 3,
        invalid: false,
      });
    }
  });

  it('searches an identified hotel while its name resolves and keeps the enquiry identity requirement', () => {
    const pending = { ...initialHolidaySearchDraft(), destination: '4200', hotelId: '123' };
    const target = packageSearchTarget(pending, today);
    expect(target.href).toBeDefined();
    expect(readHolidayResults(url(target.href!).searchParams)).toMatchObject({
      draft: pending,
      invalid: false,
    });
    expect(sampleStayForDraft(pending, today)).toBeUndefined();
    expect(packageEnquiryTarget(pending, today)).toHaveProperty('error');
    expect(
      packageEnquiryTarget(
        { ...pending, destinationLabel: 'Dubai', hotelName: 'Example hotel' },
        today,
      ).href,
    ).toContain('search=');
  });

  it('compares an entire selected month without treating the first day as a selected departure', () => {
    const draft = changeDepartureMonth(selected, '2027-02');
    const params = url(holidayResultsHref(draft)).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({ date: '2027-02-01', flexibility: '-2' });
    expect(readHolidayResults(params, today)).toMatchObject({ draft, invalid: false });
    expect(readHolidayResults(params, '2027-03-01').invalid).toBe(true);
    expect(changeDeparture(draft, '', 10).departureMonth).toBe('2027-02');
    expect(changeDeparture(draft, '').departureMonth).toBeUndefined();
    expect(changeDeparture(draft, '2027-02-16').departureMonth).toBeUndefined();
    expect(sampleStayForDraft(draft, today)).toMatchObject({
      checkIn: '2027-02-01',
      exampleDeparture: true,
    });
    expect(sampleStayForDraft(draft, '2027-02-25')).toMatchObject({
      checkIn: '2027-02-25',
      exampleDeparture: true,
    });
    expect(sampleStayForDraft(draft, '2027-03-01')).toBeUndefined();
  });

  it.each([
    'rooms=2,,1',
    'rooms=2-18',
    'rooms=2-4-9-11',
    'rooms=1,1,1,1,1',
    'departureAirports=LON,LON',
    'departureAirports=ANY,MAN',
    'departureAirports=XYZ',
    'date=2027-02-30',
    'date=2027-02-16&flexibility=-2',
    'flexibility=-2',
    'flexibility=4',
    'sort=Unknown',
    'page=0',
    'nights=-1',
    'nights=31',
    'hotelId=bad!',
  ])('flags malformed input and keeps independent valid choices for editing (%s)', (query) => {
    const result = readHolidayResults(new URLSearchParams(query + '&destination=Paris'));
    expect(result.invalid).toBe(true);
    if (!query.startsWith('hotelId')) expect(result.draft.destination).toBe('Paris');
  });

  it('flags duplicate scalar params from both Next route params and browser links', () => {
    expect(readHolidayResults({ rooms: ['2', '3'], nights: '10' })).toMatchObject({
      invalid: true,
      draft: { nights: 10 },
    });
    expect(readHolidayResults(new URLSearchParams('rooms=2&rooms=3')).invalid).toBe(true);
  });

  it('rejects invalid submissions without normalizing a different route or party', () => {
    for (const draft of [
      { ...selected, checkIn: '2026-12-01' },
      { ...selected, checkIn: '2027-02-30' },
      { ...selected, rooms: [{ adults: 1, childrenAges: [18] }] },
      { ...selected, hotelId: 'invalid!' },
    ])
      expect(packageSearchTarget(draft, today)).toHaveProperty('error');
    expect(changeDeparture(selected, '2028-02-28', 3)).toMatchObject({
      checkIn: '2028-02-28',
      checkOut: '2028-03-02',
      nights: 3,
    });
    expect(parseOpenPlan('{"stops":null}')).toBeNull();
  });
});

describe('explicit package preview and enquiry handoffs', () => {
  it.each(['Dubai', 'Makkah', 'Madinah'])(
    'retains %s and the original party in both handoffs',
    (city) => {
      const draft = {
        ...selected,
        destinationLabel: city,
        destinationCountryCode: city === 'Dubai' ? 'AE' : 'SA',
      };
      const stay = sampleStayForDraft(draft, today)!;
      expect(stay).toMatchObject({
        destination: city.toLowerCase(),
        catalogueDestination: '3100',
        rooms: selected.rooms,
      });
      const enquiry = parsePlan(url(holidayEnquiryHref(draft)).searchParams.get('plan')!);
      expect(enquiry?.stops[0]).toMatchObject({ city, destinationId: '3100', nights: 3 });
      expect(parsePlan(url(previewEnquiryHref(stay)).searchParams.get('plan')!)).toEqual(enquiry);
    },
  );

  it('does not substitute a sample package for an unsupported origin or specifically requested property', () => {
    for (const change of [
      { airport: 'GLA' as const },
      { hotelId: '40223', hotelName: 'Hotel 24 & Spa' },
    ]) {
      const draft = { ...selected, ...change };
      expect(sampleStayForDraft(draft, today)).toBeUndefined();
      expect(url(packageSearchTarget(draft, today).href!).searchParams.has('plan')).toBe(false);
      expect(parsePlan(url(holidayEnquiryHref(draft)).searchParams.get('plan')!)).toMatchObject({
        airport: draft.airport,
        rooms: draft.rooms,
      });
    }
  });

  it('keeps an undated enquiry editable independently of the example date', () => {
    const draft = initialHolidaySearchDraft();
    const stay = sampleStayForDraft(draft, today)!;
    expect(stay).toMatchObject({ exampleDeparture: true, checkIn: '2027-01-31' });
    const plan = parseOpenPlan(url(holidayEnquiryHref(draft)).searchParams.get('search')!);
    expect(plan).toMatchObject({ departure: '', stops: [{ city: '', nights: 7 }] });
    expect(parseOpenPlan(url(previewEnquiryHref(stay)).searchParams.get('search')!)).toEqual(plan);
  });
});
