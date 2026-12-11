import { departureAirports, type HolidayPlan, ukPassengerAirports } from '@hotel/contracts';

import {
  sampleDestination,
  sampleOriginsForDestination,
} from '@/features/hotel-search/data/preview-flights';

import { publishedDepartures } from './published-departures';

export type Airport = HolidayPlan['airport'];
export type AirportCode = keyof typeof ukPassengerAirports;
export type SelectedAirport = Exclude<Airport, 'ANY'>;
export type AirportOption = {
  id: string;
  name: string;
  members: readonly AirportCode[];
  regional: boolean;
  // Preserve established region tokens in existing share links and sample searches.
  legacy?: 'LON' | 'MID';
};
export const regions: AirportOption[] = [
  {
    id: 'LON',
    legacy: 'LON',
    name: departureAirports.LON,
    members: ['LCY', 'LGW', 'LHR', 'LTN', 'SEN', 'STN'],
    regional: true,
  },
  {
    id: 'MID',
    legacy: 'MID',
    name: departureAirports.MID,
    members: ['BHX', 'EMA'],
    regional: true,
  },
  { id: 'north-west', name: 'North West England', members: ['LPL', 'MAN'], regional: true },
  {
    id: 'north-east-yorkshire',
    name: 'North East England and Yorkshire',
    members: ['HUY', 'LBA', 'MME', 'NCL'],
    regional: true,
  },
  {
    id: 'south-west-wales',
    name: 'South and South West England and Wales',
    members: ['BOH', 'BRS', 'CWL', 'EXT', 'NQY', 'SOU'],
    regional: true,
  },
  {
    id: 'scotland',
    name: 'Scotland',
    members: ['ABZ', 'EDI', 'GLA', 'INV', 'PIK'],
    regional: true,
  },
  {
    id: 'northern-ireland',
    name: 'Northern Ireland',
    members: ['BHD', 'BFS', 'LDY'],
    regional: true,
  },
];
// The storefront offers Manchester in both the Midlands and North West groups.
const searchRegions = regions.map((region): AirportOption => {
  if (region.id === 'MID')
    return {
      id: 'BHX-EMA-MAN',
      name: 'Any Midlands Airport',
      members: ['BHX', 'EMA', 'MAN'],
      regional: true,
    };
  if (region.id === 'north-west')
    return { ...region, id: 'LPL-MAN', name: 'Any North West Airport' };
  return region;
});
const anyAirport: AirportOption = {
  id: 'ANY',
  name: departureAirports.ANY,
  members: [],
  regional: true,
};
export function airportMembers(code: Airport): readonly AirportCode[] {
  if (code === 'ANY') return [];
  if (code === 'LON' || code === 'MID')
    return regions.find((region) => region.legacy === code)!.members;
  return [code];
}

export type AirportMode = 'mock' | 'preview' | 'enquiry' | 'search';
type Group = { name: string; options: AirportOption[] };
const directory = Object.keys(ukPassengerAirports) as AirportCode[];
export function liveDepartureAirports(arrival?: string): readonly AirportCode[] {
  if (!arrival) return directory;
  const london = airportMembers('LON');
  const excluded: readonly string[] =
    arrival === 'LON' || london.some((code) => code === arrival) ? london : [arrival];
  return directory.filter((code) => !excluded.includes(code));
}

function airportRows(codes: readonly AirportCode[]): AirportOption[] {
  return codes.map((code) => ({
    id: code,
    name: ukPassengerAirports[code],
    members: [code],
    regional: false,
  }));
}

export function departureChoices(
  destination: string,
  mode: AirportMode,
  includeEnquiry = false,
  countryCode?: string,
) {
  const place = sampleDestination(destination, countryCode);
  const city = place?.name ?? destination.trim();
  const origins = sampleOriginsForDestination(destination, countryCode);
  const sample =
    mode === 'preview' || (mode === 'mock' && Boolean(city && place && origins.length));
  const canRequestOthers = mode === 'mock' && sample;
  const showDirectory = mode !== 'preview' && (!sample || includeEnquiry);
  // Heathrow and the other London-area origins cannot be used to fly into London.
  const withinLondon =
    city.toLowerCase() === 'london' && (!countryCode || countryCode.toUpperCase() === 'GB');
  const eligible: readonly AirportCode[] = showDirectory
    ? liveDepartureAirports(withinLondon ? 'LON' : undefined)
    : origins;
  const localRegions = (mode === 'search' ? searchRegions : regions)
    .map((region) => ({
      ...region,
      members: region.members.filter((code) => eligible.includes(code)),
    }))
    .filter((region) => region.members.length);
  const groups: Group[] = [{ name: 'Airport regions', options: [anyAirport, ...localRegions] }];
  if (sample && origins.length) {
    groups.push({
      name: city ? 'Sample departures for ' + city : 'Sample departure airports',
      options: airportRows(origins),
    });
  }
  if (showDirectory) {
    const published = sample ? [] : publishedDepartures(city, countryCode);
    if (published.length) {
      groups.push({ name: 'Published departures for ' + city, options: airportRows(published) });
    }
    const listed: readonly AirportCode[] = sample ? origins : published;
    const other = eligible.filter((code) => !listed.includes(code));
    if (other.length)
      groups.push({
        name:
          (listed.length ? 'Other UK airports' : 'UK airports') +
          (mode === 'search' ? '' : ' for enquiry'),
        options: airportRows(other),
      });
  }
  return { groups, eligible, city, sample, canRequestOthers };
}

export function filterDepartureGroups(groups: Group[], query: string): Group[] {
  const term = query.trim().toLowerCase();
  if (!term) return groups;
  const requestedCode = term.toUpperCase();
  const exactAirport = Object.hasOwn(ukPassengerAirports, requestedCode);
  return groups
    .map(({ name, options }) => ({
      name,
      options: options.filter((option) =>
        exactAirport
          ? option.id === requestedCode
          : (option.name + ' ' + option.id).toLowerCase().includes(term) ||
            (!option.regional &&
              regions.some(
                (region) =>
                  region.name.toLowerCase().includes(term) &&
                  region.members.includes(option.members[0]!),
              )),
      ),
    }))
    .filter((group) => group.options.length > 0);
}

export function reconcileAirports(
  airport: Airport,
  additional: HolidayPlan['additionalAirports'],
  eligible: readonly AirportCode[],
) {
  const chosen = [airport, ...(additional ?? [])];
  const allowed = (item: Airport) =>
    item === 'ANY' || airportMembers(item).some((code) => eligible.includes(code));
  const [first, ...rest] = chosen.filter(allowed);
  const additionalAirports = rest.filter((code): code is SelectedAirport => code !== 'ANY');
  return {
    airport: first ?? 'ANY',
    additionalAirports: additionalAirports.length ? additionalAirports : undefined,
    removed: chosen.filter((code) => !allowed(code)),
  };
}
