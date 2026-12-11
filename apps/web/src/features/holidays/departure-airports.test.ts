import { describe, expect, it } from 'vitest';

import {
  getPreviewFlight,
  previewPackageAvailable,
} from '@/features/hotel-search/data/preview-flights';
import {
  changePreviewDestination,
  DEFAULT_PREVIEW_STAY,
  previewDestinations,
  previewHotels,
} from '@/features/hotel-search/data/preview-hotels';

import { departureChoices, filterDepartureGroups, reconcileAirports } from './departure-airports';
import {
  holidayEnquiryHref,
  initialHolidaySearchDraft,
  packageSearchTarget,
  parseOpenPlan,
  previewEnquiryHref,
  readHolidayResults,
  sampleStayForDraft,
} from './holiday-search-draft';

describe('destination-dependent departure airports', () => {
  it('limits fixture regions and airport searches to origins that serve the destination', () => {
    const dubai = departureChoices('Dubai', 'mock');
    const london = departureChoices('London', 'mock');
    expect(dubai.eligible).toContain('LHR');
    expect(london.eligible).toEqual(['MAN', 'BHX', 'EDI']);
    expect(london.groups.map((group) => group.name)).toContain('Sample departures for London');
    expect(london.groups[0]?.options.some((option) => option.id === 'LON')).toBe(false);
    expect(london.groups[0]?.options.find((option) => option.id === 'scotland')?.members).toEqual([
      'EDI',
    ]);
    expect(filterDepartureGroups(london.groups, ' HeAthROW ')).toEqual([]);
    expect(filterDepartureGroups(london.groups, 'gla')).toEqual([]);
    for (const query of [' man ', 'MaNcHeSt', 'North West']) {
      expect(
        filterDepartureGroups(london.groups, query).flatMap((group) =>
          group.options.map((option) => option.id),
        ),
      ).toContain('MAN');
    }
  });

  it('promotes a retained origin, preserves valid regions, and defaults to Any if none survive', () => {
    const { eligible } = departureChoices('London', 'mock');
    expect(reconcileAirports('LHR', ['MAN', 'EDI', 'LGW'], eligible)).toEqual({
      airport: 'MAN',
      additionalAirports: ['EDI'],
      removed: ['LHR', 'LGW'],
    });
    expect(reconcileAirports('LON', ['MID'], eligible)).toEqual({
      airport: 'MID',
      additionalAirports: undefined,
      removed: ['LON'],
    });
    expect(reconcileAirports('LON', undefined, eligible).airport).toBe('ANY');
  });

  it('includes other requestable airports only when chosen and preserves unsupported preferences in the enquiry', () => {
    expect(departureChoices('Dubai', 'mock').eligible).not.toContain('GLA');
    const other = departureChoices('Dubai', 'mock', true);
    expect(
      other.groups
        .find((group) => group.name === 'Other UK airports for enquiry')
        ?.options.map((option) => option.id),
    ).toContain('GLA');
    const result = packageSearchTarget(
      {
        ...initialHolidaySearchDraft(),
        destination: 'Dubai',
        airport: 'MAN',
        additionalAirports: ['GLA'],
      },
      '2027-01-01',
    );
    const link = new URL(result.href!, 'https://example.invalid');
    expect(link.pathname).toBe('/holidays');
    const { draft } = readHolidayResults(link.searchParams);
    const enquiry = new URL(holidayEnquiryHref(draft), link);
    expect(parseOpenPlan(enquiry.searchParams.get('search')!)).toMatchObject({
      airport: 'MAN',
      additionalAirports: ['GLA'],
    });
  });

  it('uses airport-published guidance and country disambiguation for real enquiries', () => {
    const dubai = departureChoices('Dubai', 'enquiry', false, 'AE');
    expect(
      dubai.groups
        .find((group) => group.name === 'Published departures for Dubai')
        ?.options.map((option) => option.id),
    ).toContain('GLA');
    expect(
      dubai.groups
        .find((group) => group.name === 'Other UK airports for enquiry')
        ?.options.map((option) => option.id),
    ).toContain('LCY');
    expect(departureChoices('London', 'enquiry', false, 'GB').eligible).not.toContain('LHR');
    const canada = departureChoices('London', 'mock', false, 'CA');
    expect(canada.sample).toBe(false);
    expect(canada.groups.map((group) => group.name)).toContain('UK airports for enquiry');
    expect(canada.eligible).toContain('LHR');
    expect(departureChoices('Kuala Lumpur', 'mock').eligible).toContain('GLA');
  });

  it('retains the originating country and region through sample search and clears them on a city change', () => {
    const selected = {
      ...initialHolidaySearchDraft(),
      destination: 'Dubai',
      destinationCountryCode: 'AE',
      destinationRegion: 'Dubai',
    };
    const url = (href: string) => new URL(href, 'https://example.invalid');
    const target = packageSearchTarget(selected, '2027-01-01');
    const stay = sampleStayForDraft(
      readHolidayResults(url(target.href!).searchParams).draft,
      '2027-01-01',
    )!;
    expect(stay).toMatchObject({ destinationCountryCode: 'AE', destinationRegion: 'Dubai' });
    expect(
      parseOpenPlan(url(previewEnquiryHref(stay)).searchParams.get('search')!)?.stops[0],
    ).toMatchObject({ countryCode: 'AE', region: 'Dubai' });
    expect(changePreviewDestination(stay, 'london').destinationCountryCode).toBeUndefined();
    expect(changePreviewDestination(stay, 'london').destinationRegion).toBeUndefined();
    const overseas = packageSearchTarget(
      {
        ...selected,
        destination: 'London',
        destinationCountryCode: 'CA',
        destinationRegion: 'Ontario',
      },
      '2027-01-01',
    );
    expect(url(overseas.href!).pathname).toBe('/holidays');
  });

  it('actually flies every local sample origin shown for each example city', () => {
    for (const hotel of previewHotels) {
      const city = previewDestinations.find((item) => item.id === hotel.destination)!;
      const { groups } = departureChoices(city.name, 'preview');
      const listed = groups.find(
        (group) => group.name === 'Sample departures for ' + city.name,
      )!.options;
      for (const code of ['LHR', 'LGW', 'SEN', 'BHX', 'EDI', 'MAN'] as const) {
        const stay = {
          ...DEFAULT_PREVIEW_STAY,
          product: 'hotel-flights' as const,
          departureAirport: code,
        };
        const offered = listed.some((option) => option.id === code);
        expect(previewPackageAvailable(hotel, stay)).toBe(offered);
        expect(getPreviewFlight(hotel, stay)?.outbound.fromCode).toBe(offered ? code : undefined);
      }
    }
  });
});
