import zones from '../data/time-zone-countries.json';
import { validCountry } from './guest-countries';

export function requestCountry(headers: Pick<Headers, 'get'>) {
  for (const name of ['x-vercel-ip-country', 'cf-ipcountry', 'cloudfront-viewer-country']) {
    const country = validCountry(headers.get(name));
    if (country) return country;
  }
}

// IANA zone.tab with ICU aliases. Fixed offsets and UTC have no country.
export function browserCountry(zone: string, languages: readonly string[]) {
  if (Object.hasOwn(zones, zone)) return zones[zone as keyof typeof zones];
  for (const language of languages) {
    try {
      const country = validCountry(new Intl.Locale(language).region);
      if (country) return country;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return 'GB'; // Default UK storefront
}
