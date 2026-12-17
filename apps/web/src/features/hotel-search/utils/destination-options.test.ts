import type { EnquiryPlacesResponse, HotelSearchSuggestion } from '@hotel/contracts';
import { describe, expect, it } from 'vitest';

import { buildDestinationOptions } from './destination-options';

const city = {
  id: '10',
  name: 'Makkah',
  region: 'Mecca Region',
  countryCode: 'SA',
  ambiguous: false,
  monthlyHighC: Array(12).fill(32) as number[],
};
const enquiry: EnquiryPlacesResponse = {
  cities: [city],
  hotels: [{ name: 'Conrad Makkah', city: 'Makkah', countryCode: 'SA' }],
};
const catalogue: HotelSearchSuggestion[] = [
  {
    id: '100',
    type: 'destination',
    name: 'Mecca',
    destinationName: 'Mecca',
    destinationId: '100',
    countryCode: 'SA',
  },
  {
    id: '200',
    type: 'hotel',
    name: 'Conrad Makkah',
    destinationName: 'Mecca',
    destinationId: '100',
    countryCode: 'SA',
  },
];
const base = {
  text: 'Makka',
  matches: [],
  featuredHotels: [],
  searchingCatalogue: false,
  allowEnquiry: true,
  loadingEnquiry: false,
  loadingGoogle: false,
};

describe('destination option grouping and identity', () => {
  it('leads with worldwide suggestions when the catalogue starts with an alphabetical sample', () => {
    const options = buildDestinationOptions({
      ...base,
      text: '',
      directory: {
        source: 'live',
        destinations: [{ id: '1', name: 'Aachen', countryCode: 'DE' }],
      },
      enquiry: {
        cities: [city, { ...city, id: '11', name: 'Tokyo', region: 'Tokyo', countryCode: 'JP' }],
        hotels: [],
      },
    });
    expect(options.map((option) => option.name)).toEqual(['Tokyo', 'Makkah', 'Aachen']);
    expect(options[2]?.selection?.destination).toBe('1');
  });
  it('keeps hotel-shopping choices supplier-only while enriching a matched Makkah city with local climate', () => {
    const options = buildDestinationOptions({
      ...base,
      matches: [{ ...catalogue[0]!, name: 'Makkah/Mecca' }, catalogue[1]!],
      enquiry: {
        cities: [city, { ...city, name: 'Makkah Gardens', id: '88' }],
        hotels: [...enquiry.hotels, { name: 'Another hotel', city: 'Makkah', countryCode: 'SA' }],
      },
      allowEnquiry: false,
      allowCustom: false,
    });
    expect(options.map((o) => o.id)).toEqual(['destination:100', 'hotel:200']);
    expect(options[0]).toMatchObject({ geonameId: city.id, monthlyHighC: city.monthlyHighC });
    expect(options[1]?.selection).toMatchObject({ destination: '100', hotelId: '200' });
  });
  it('keeps supplier IDs for a city or property which also appears in the enquiry directory', () => {
    const options = buildDestinationOptions({ ...base, matches: catalogue, enquiry });
    expect(options.filter((o) => o.group === 'Destinations')).toHaveLength(1);
    expect(options.filter((o) => o.group === 'Hotels')).toHaveLength(1);
    expect(options[0]).toMatchObject({
      selection: { destination: '100', countryCode: 'SA' },
      monthlyHighC: city.monthlyHighC,
      geonameId: '10',
    });
    expect(options[1]).toMatchObject({
      selection: { destination: '100', hotelId: '200', hotelName: 'Conrad Makkah' },
      geonameId: '10',
    });
  });
  it('includes verified default properties and cities even without a local supplier catalogue', () => {
    const options = buildDestinationOptions({ ...base, text: '', enquiry });
    expect(options.map((o) => o.group)).toEqual(['Destinations', 'Hotels']);
    expect(options[1]).toMatchObject({
      badge: 'On request',
      selection: { destination: 'Makkah', hotelName: 'Conrad Makkah', countryCode: 'SA' },
    });
    expect(options[1]?.selection).not.toHaveProperty('hotelId');
  });
  it('keeps the property city climate when only the hotel name matched', () => {
    const options = buildDestinationOptions({
      ...base,
      text: 'Conrad Makkah',
      enquiry: { cities: [], hotels: [{ ...enquiry.hotels[0]!, place: city }] },
    });
    expect(options[0]).toMatchObject({
      geonameId: city.id,
      monthlyHighC: city.monthlyHighC,
      region: city.region,
    });
  });
  it('distinguishes same-name regions and countries and retains their distinct climates', () => {
    const cities = [
      {
        ...city,
        name: 'Newcastle',
        id: '1',
        countryCode: 'US',
        region: 'Oklahoma',
        ambiguous: true,
      },
      {
        ...city,
        name: 'Newcastle',
        id: '2',
        countryCode: 'US',
        region: 'Wyoming',
        ambiguous: true,
        monthlyHighC: Array(12).fill(7),
      },
      { ...city, name: 'Newcastle', id: '3', countryCode: 'AU', region: 'New South Wales' },
    ];
    const options = buildDestinationOptions({
      ...base,
      text: 'Newcastle',
      enquiry: { cities, hotels: [] },
    });
    expect(options.map((o) => o.selection?.destination)).toEqual([
      'Newcastle, Oklahoma',
      'Newcastle, Wyoming',
      'Newcastle',
    ]);
    expect(options[1]).toMatchObject({
      region: 'Wyoming',
      geonameId: '2',
      monthlyHighC: cities[1]?.monthlyHighC,
      selection: { cityName: 'Newcastle', countryCode: 'US', region: 'Wyoming' },
    });
    expect(options[2]?.selection?.label).toBe('Newcastle, Australia');
  });
  it('labels every mock hotel, including while the separate city directory is loading', () => {
    const options = buildDestinationOptions({
      ...base,
      text: '',
      mockCatalogue: true,
      featuredHotels: catalogue,
    });
    expect(options).toHaveLength(1);
    expect(options[0]?.badge).toBe('Sample hotel');
  });
  it('groups Google hotel and geographic predictions and keeps other place types in wider locations', () => {
    const options = buildDestinationOptions({
      ...base,
      allowCustom: false,
      places: [
        {
          label: 'London, UK',
          name: 'London',
          secondaryText: 'UK',
          placeId: 'city',
          kind: 'destination',
        },
        {
          label: 'Grand Hotel, London',
          name: 'Grand Hotel',
          secondaryText: 'London',
          placeId: 'hotel',
          kind: 'hotel',
        },
        { label: 'Heathrow', secondaryText: 'England', placeId: 'airport' },
      ],
    });
    expect(options.map((o) => [o.name, o.group])).toEqual([
      ['London', 'Destinations'],
      ['Grand Hotel', 'Hotels'],
      ['Heathrow', 'More locations'],
    ]);
  });
  it('keeps directory fallback and enquiry free text available after search errors and avoids premature manual choices', () => {
    const directory = {
      source: 'live' as const,
      destinations: [{ id: '100', name: 'Makkah', countryCode: 'SA' }],
    };
    expect(
      buildDestinationOptions({ ...base, searchingCatalogue: true, directory }).map((o) => o.kind),
    ).toEqual(['destination']);
    expect(buildDestinationOptions({ ...base, loadingEnquiry: true })).toHaveLength(0);
    expect(
      buildDestinationOptions({ ...base, catalogueFailed: true, directory }).map((o) => o.kind),
    ).toEqual(['destination', 'custom']);
    expect(
      buildDestinationOptions({ ...base, allowCustom: false, enquiry }).some(
        (o) => o.kind === 'custom',
      ),
    ).toBe(false);
    expect(
      buildDestinationOptions({ ...base, text: '', allowEnquiry: false, enquiry }),
    ).toHaveLength(0);
  });
});
