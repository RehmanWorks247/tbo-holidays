import type {
  EnquiryPlacesResponse,
  HotelDestinationsResponse,
  HotelSearchSuggestion,
} from '@hotel/contracts';

import type { PlaceSuggestions } from '@/services/api/places.api';

export type DestinationSelection = {
  destination: string;
  label: string;
  cityName: string;
  countryCode?: string;
  region?: string;
  hotelId?: string;
  hotelName?: string;
};
export type DestinationVisual = {
  kind: 'country' | 'destination' | 'hotel' | 'place' | 'custom';
  name: string;
  hint: string;
  image?: string;
  location?: string;
  countryCode?: string;
  badge?: string;
  region?: string;
  monthlyHighC?: readonly number[];
  geonameId?: string;
  satellite?: { sheet: string; cell: number };
};
export type DestinationOptionData = DestinationVisual & {
  id: string;
  group: string;
  attribution?: 'GeoNames' | 'Google Maps';
} & (
    | { selection: DestinationSelection; place?: undefined }
    | { place: PlaceSuggestions['items'][number]; selection?: undefined }
  );
const countryNames = new Intl.DisplayNames(['en-GB'], { type: 'region' });
const featuredNames = [
  'dubai',
  'antalya',
  'london',
  'bali',
  'istanbul',
  'tokyo',
  'paris',
  'new york',
  'makkah',
  'mecca',
  'madinah',
  'medina',
];
const normalize = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
const cityKey = (name: string, countryCode: string) => {
  const city = normalize(name);
  const canonical =
    countryCode === 'SA'
      ? city === 'mecca' || city === 'makkah/mecca'
        ? 'makkah'
        : city === 'medina'
          ? 'madinah'
          : city
      : city;
  return canonical + '|' + countryCode;
};
const hotelKey = (name: string, city: string, countryCode: string) =>
  normalize(name) + '|' + cityKey(city, countryCode);
export const typedSelection = (text: string): DestinationSelection => ({
  destination: text,
  label: text,
  cityName: text,
});

export function selectionFor(hit: HotelSearchSuggestion): DestinationSelection {
  return {
    destination: hit.destinationId,
    cityName: hit.destinationName,
    countryCode: hit.countryCode,
    label: hit.type === 'hotel' ? hit.name + ', ' + hit.destinationName : hit.name,
    ...(hit.type === 'hotel' ? { hotelId: hit.id, hotelName: hit.name } : {}),
  };
}
function catalogueOption(hit: HotelSearchSuggestion, mock: boolean): DestinationOptionData {
  const country = hit.countryName || countryNames.of(hit.countryCode) || hit.countryCode;
  return {
    id: hit.type + ':' + hit.id,
    name: hit.name,
    kind: hit.type,
    group: hit.type === 'hotel' ? 'Hotels' : 'Destinations',
    hint:
      hit.type === 'hotel'
        ? hit.destinationName + ', ' + country
        : hit.type === 'country'
          ? 'Country'
          : country,
    ...(mock && hit.type === 'hotel' ? { badge: 'Sample hotel' } : {}),
    location: hit.type === 'hotel' ? hit.destinationName : hit.name,
    image: hit.image,
    countryCode: hit.countryCode,
    selection: selectionFor(hit),
  };
}

export function buildDestinationOptions({
  text,
  directory,
  matches,
  featuredHotels,
  searchingCatalogue,
  catalogueFailed = false,
  mockCatalogue = false,
  enquiry,
  places,
  allowEnquiry,
  allowCustom = allowEnquiry,
  loadingEnquiry,
  loadingGoogle,
}: {
  text: string;
  directory?: HotelDestinationsResponse;
  matches: HotelSearchSuggestion[];
  featuredHotels: HotelSearchSuggestion[];
  searchingCatalogue: boolean;
  catalogueFailed?: boolean;
  mockCatalogue?: boolean;
  enquiry?: EnquiryPlacesResponse;
  places?: PlaceSuggestions['items'];
  allowEnquiry: boolean;
  allowCustom?: boolean;
  loadingEnquiry: boolean;
  loadingGoogle: boolean;
}): DestinationOptionData[] {
  const term = normalize(text);
  const searching = term.length >= 2;
  const cities = directory?.destinations ?? [];
  const initial = searching
    ? matches
    : featuredHotels.filter((hit) => hit.type === 'hotel' && !term);
  const options = initial.map((hit) =>
    catalogueOption(hit, mockCatalogue || directory?.source === 'mock'),
  );
  const knownCities = new Set(
    options
      .filter((item) => item.kind === 'destination')
      .map((item) => cityKey(item.name, item.countryCode!)),
  );
  const rank = (name: string) => featuredNames.indexOf(normalize(name)) + 1 || 100;
  // Keep genuine catalogue IDs available while the full search is in flight.
  const localCities = cities
    .filter((city) => !term || normalize(city.name).startsWith(term))
    .toSorted((a, b) => rank(a.name) - rank(b.name));
  if (!searching || searchingCatalogue || catalogueFailed)
    for (const city of localCities.slice(0, 6)) {
      const lookup = cityKey(city.name, city.countryCode);
      if (!knownCities.has(lookup)) {
        options.push(
          catalogueOption(
            { ...city, type: 'destination', destinationName: city.name, destinationId: city.id },
            false,
          ),
        );
        knownCities.add(lookup);
      }
    }

  const worldCities = !term || searching ? (enquiry?.cities ?? []) : [];
  const locations = new Map(
    worldCities
      .filter((city) => !city.ambiguous)
      .map((city) => [cityKey(city.name, city.countryCode), city]),
  );
  for (const option of options) {
    if (!option.location || !option.countryCode || option.kind === 'country') continue;
    const property =
      option.kind === 'hotel'
        ? enquiry?.hotels.find(
            (h) =>
              hotelKey(h.name, h.city, h.countryCode) ===
              hotelKey(option.name, option.location!, option.countryCode!),
          )
        : undefined;
    if (property?.image && !option.image) option.image = property.image;
    const city = property?.place ?? locations.get(cityKey(option.location, option.countryCode));
    if (city) {
      option.region = city.region;
      option.geonameId = city.id;
      if (option.kind === 'destination') option.satellite = city.satellite;
      option.monthlyHighC = city.monthlyHighC;
    }
  }
  for (const city of allowEnquiry ? worldCities : []) {
    if (!city.ambiguous && knownCities.has(cityKey(city.name, city.countryCode))) continue;
    const country = countryNames.of(city.countryCode) || city.countryCode;
    const region =
      city.ambiguous && city.region && normalize(city.region) !== normalize(city.name)
        ? city.region
        : undefined;
    const destination = region ? city.name + ', ' + region : city.name;
    options.push({
      id: 'geonames:' + city.id,
      group: 'Destinations',
      kind: 'destination',
      name: city.name,
      location: city.name,
      countryCode: city.countryCode,
      hint: [city.region, country].filter(Boolean).join(', '),
      attribution: 'GeoNames',
      region: city.region,
      monthlyHighC: city.monthlyHighC,
      geonameId: city.id,
      satellite: city.satellite,
      selection: {
        destination,
        label: destination + ', ' + country,
        cityName: city.name,
        region,
        countryCode: city.countryCode,
      },
    });
  }
  if (allowEnquiry) {
    const hotels = new Set(
      options
        .filter((item) => item.kind === 'hotel')
        .map((item) => hotelKey(item.name, item.location!, item.countryCode!)),
    );
    for (const hotel of enquiry?.hotels ?? []) {
      const lookup = hotelKey(hotel.name, hotel.city, hotel.countryCode);
      if (hotels.has(lookup)) continue;
      hotels.add(lookup);
      const city = hotel.place ?? locations.get(cityKey(hotel.city, hotel.countryCode));
      const country = countryNames.of(hotel.countryCode) || hotel.countryCode;
      options.push({
        id: 'enquiry-hotel:' + lookup,
        group: 'Hotels',
        kind: 'hotel',
        name: hotel.name,
        hint: hotel.city + ', ' + country,
        badge: 'On request',
        location: city?.name ?? hotel.city,
        countryCode: hotel.countryCode,
        image: hotel.image,
        region: city?.region,
        monthlyHighC: city?.monthlyHighC,
        geonameId: city?.id,
        selection: {
          destination: hotel.city,
          cityName: hotel.city,
          region:
            city?.ambiguous && normalize(city.region) !== normalize(hotel.city)
              ? city.region
              : undefined,
          countryCode: hotel.countryCode,
          hotelName: hotel.name,
          label: hotel.name + ', ' + hotel.city,
        },
      });
    }
  }
  if (searching)
    for (const place of places ?? []) {
      options.push({
        id: 'google:' + place.placeId,
        group: place.kind === 'hotel' ? 'Hotels' : place.kind ? 'Destinations' : 'More locations',
        kind: place.kind ?? 'place',
        name: place.name ?? place.label,
        hint: place.secondaryText,
        place,
        attribution: 'Google Maps',
        badge: 'Google Maps',
      });
    }
  if (
    allowCustom &&
    searching &&
    !searchingCatalogue &&
    !loadingEnquiry &&
    !loadingGoogle &&
    !options.some((option) => normalize(option.name) === term)
  ) {
    options.push({
      id: 'custom',
      group: 'Your destination',
      kind: 'custom',
      name: text,
      hint: 'Search this destination',
      selection: typedSelection(text),
    });
  }
  const order = ['Destinations', 'Hotels', 'More locations', 'Your destination'];
  return options.toSorted((a, b) => {
    const groupOrder = order.indexOf(a.group) - order.indexOf(b.group);
    // The live directory may be an alphabetical subset. Rank the combined suggestions
    // after matching equivalent cities to their catalogue IDs.
    if (!term && !groupOrder && a.group === 'Destinations') return rank(a.name) - rank(b.name);
    return groupOrder;
  });
}
