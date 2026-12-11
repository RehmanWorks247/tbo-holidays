import worldwidePhotos from './world-city-photos.json';

type ClimateSite = {
  name: string;
  geonameId?: string;
  countryCode: string;
  aliases: readonly string[];
  regions: readonly string[];
  climateLocation: string;
  image: string;
  monthlyHighs: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
};

// NASA POWER 1991–2020 means of daily maxima, January–December, in °C.
// Reference coordinates, calculation and photo licences are documented in docs/destination-climate.md.
const sites = [
  {
    name: 'Makkah',
    geonameId: '104515',
    regions: ['Makkah Province', 'Makkah', 'Mecca Region'],
    countryCode: 'SA',
    aliases: ['Mecca', 'Makkah Al Mukarramah', 'Saudi Arabia', 'Kingdom of Saudi Arabia', 'SA'],
    climateLocation: 'Makkah',
    image: '/images/makkah.jpg',
    monthlyHighs: [28.4, 30.4, 33.2, 36.9, 40.6, 43.1, 41.6, 41.7, 42.0, 38.0, 33.0, 29.9],
  },
  {
    name: 'Madinah',
    geonameId: '109223',
    regions: ['Al Madinah Al Munawwarah', 'Al Madinah', 'Medina Region'],
    countryCode: 'SA',
    aliases: ['Medina', 'Al Madinah', 'Al Madinah Al Munawwarah'],
    climateLocation: 'Madinah',
    image: '/images/madinah.jpg',
    monthlyHighs: [24.7, 27.1, 30.7, 35.3, 39.5, 42.6, 42.5, 43.2, 41.8, 36.7, 30.5, 26.4],
  },
  {
    name: 'Jeddah',
    geonameId: '105343',
    regions: ['Makkah Province', 'Makkah', 'Mecca Region'],
    countryCode: 'SA',
    aliases: ['Jiddah', 'Jeddah City'],
    climateLocation: 'Jeddah',
    image: '/images/destinations/jeddah.jpg',
    monthlyHighs: [29.1, 30.5, 32.9, 36.2, 39.5, 41.1, 40.7, 40.5, 40.2, 37.8, 33.6, 30.6],
  },
  {
    name: 'Dubai',
    geonameId: '292223',
    regions: ['Dubai'],
    countryCode: 'AE',
    aliases: ['United Arab Emirates', 'UAE', 'AE'],
    climateLocation: 'Dubai',
    image: '/images/dubai.jpg',
    monthlyHighs: [23.1, 24.2, 26.8, 30.9, 35.0, 37.6, 39.0, 39.6, 37.6, 34.3, 29.5, 25.4],
  },
  {
    name: 'London',
    geonameId: '2643743',
    regions: ['England', 'Greater London'],
    countryCode: 'GB',
    aliases: ['England', 'United Kingdom', 'Great Britain', 'UK', 'GB'],
    climateLocation: 'London',
    image: '/images/destinations/london.jpg',
    monthlyHighs: [6.8, 7.6, 10.5, 13.6, 16.9, 19.9, 22.4, 22.3, 19.4, 15.0, 10.2, 7.2],
  },
  {
    name: 'Madrid',
    geonameId: '3117735',
    regions: ['Madrid', 'Community of Madrid'],
    countryCode: 'ES',
    aliases: ['Spain', 'España', 'ES'],
    climateLocation: 'Madrid',
    image: '/images/city.jpg',
    monthlyHighs: [9.2, 11.2, 14.9, 17.6, 22.4, 28.8, 33.2, 32.6, 26.9, 20.2, 13.5, 10.0],
  },
  {
    name: 'Benidorm',
    geonameId: '2521088',
    regions: ['Valencia', 'Comunitat Valenciana', 'Valencian Community', 'Alicante'],
    countryCode: 'ES',
    aliases: ['Benidorm, Costa Blanca'],
    climateLocation: 'Benidorm',
    image: '/images/destinations/benidorm.jpg',
    monthlyHighs: [14.4, 14.5, 16.0, 17.8, 20.7, 24.4, 27.1, 27.9, 25.5, 22.3, 18.1, 15.4],
  },
  {
    name: 'Istanbul',
    geonameId: '745044',
    regions: ['Istanbul'],
    countryCode: 'TR',
    aliases: ['İstanbul', 'Turkey', 'Türkiye', 'TR'],
    climateLocation: 'Istanbul',
    image: '/images/destinations/istanbul.jpg',
    monthlyHighs: [8.1, 8.8, 11.2, 15.6, 20.8, 25.6, 28.5, 28.8, 25.0, 19.9, 14.7, 10.0],
  },
  {
    name: 'Antalya',
    geonameId: '323777',
    regions: ['Antalya'],
    countryCode: 'TR',
    aliases: ['Antalya City'],
    climateLocation: 'Antalya',
    image: '/images/destinations/antalya.jpg',
    monthlyHighs: [11.8, 12.8, 16.1, 20.0, 25.0, 30.7, 35.3, 35.8, 31.8, 25.8, 19.0, 13.6],
  },
  {
    name: 'Bali',
    regions: ['Bali'],
    countryCode: 'ID',
    aliases: ['Bali Island', 'Indonesia', 'ID'],
    climateLocation: 'Denpasar',
    image: '/images/destinations/bali.jpg',
    monthlyHighs: [28.0, 27.7, 28.1, 28.2, 27.8, 27.0, 26.5, 27.0, 28.3, 29.6, 29.7, 28.7],
  },
  {
    name: 'Dublin',
    geonameId: '2964574',
    regions: ['Leinster', 'County Dublin', 'Dublin'],
    countryCode: 'IE',
    aliases: ['Dublin City', 'County Dublin', 'Leinster', 'Ireland', 'Republic of Ireland', 'IE'],
    climateLocation: 'Dublin',
    image: '/images/destinations/dublin.jpg',
    monthlyHighs: [7.6, 7.7, 8.9, 10.8, 13.4, 16.0, 17.7, 17.7, 16.0, 13.1, 10.1, 8.1],
  },
  {
    name: 'Amsterdam',
    geonameId: '2759794',
    regions: ['Noord-Holland', 'North Holland'],
    countryCode: 'NL',
    aliases: ['Netherlands', 'The Netherlands', 'Holland', 'NL'],
    climateLocation: 'Amsterdam',
    image: '/images/destinations/amsterdam.jpg',
    monthlyHighs: [5.3, 5.8, 8.7, 12.5, 15.9, 18.6, 20.9, 21.0, 18.4, 14.2, 9.5, 6.1],
  },
  {
    name: 'Paris',
    geonameId: '2988507',
    regions: ['Île-de-France', 'Paris'],
    countryCode: 'FR',
    aliases: ['France', 'FR'],
    climateLocation: 'Paris',
    image: '/images/destinations/paris.jpg',
    monthlyHighs: [6.3, 7.9, 12.1, 15.5, 19.0, 22.2, 24.6, 24.8, 21.2, 16.3, 10.4, 6.5],
  },
  {
    name: 'Rome',
    geonameId: '3169070',
    regions: ['Lazio', 'Latium'],
    countryCode: 'IT',
    aliases: ['Roma', 'Italy', 'Italia', 'IT'],
    climateLocation: 'Rome',
    image: '/images/destinations/rome.jpg',
    monthlyHighs: [11.6, 12.4, 15.4, 18.8, 23.4, 28.1, 31.8, 32.3, 27.0, 22.1, 16.5, 12.5],
  },
  {
    name: 'Santorini',
    regions: ['South Aegean', 'Notio Aigaio', 'Cyclades'],
    countryCode: 'GR',
    aliases: ['Fira', 'Thira', 'Santorini Island', 'Greek Islands', 'Greece', 'Hellas', 'GR'],
    climateLocation: 'Fira, Santorini',
    image: '/images/hero-greece.jpg',
    monthlyHighs: [14.4, 14.4, 15.4, 17.3, 20.7, 24.6, 26.4, 26.9, 24.9, 21.9, 18.7, 15.8],
  },
  {
    name: 'Ölüdeniz',
    regions: ['Muğla'],
    countryCode: 'TR',
    aliases: ['Oludeniz'],
    climateLocation: 'Ölüdeniz',
    image: '/images/turkey.jpg',
    monthlyHighs: [10.6, 11.2, 13.9, 17.5, 22.7, 28.7, 32.8, 32.9, 28.9, 23.4, 17.3, 12.5],
  },
  {
    name: 'Positano',
    regions: ['Campania', 'Salerno'],
    countryCode: 'IT',
    aliases: [],
    climateLocation: 'Positano',
    image: '/images/italy.jpg',
    monthlyHighs: [13.3, 12.9, 14.1, 16.0, 19.6, 23.4, 26.1, 26.9, 24.3, 21.4, 18.0, 14.8],
  },
  {
    name: 'Barcelona',
    geonameId: '3128760',
    regions: ['Catalonia', 'Catalunya', 'Cataluña', 'Barcelona'],
    countryCode: 'ES',
    aliases: [],
    climateLocation: 'Barcelona',
    image: '/images/destinations/barcelona.jpg',
    monthlyHighs: [12.6, 13.7, 16.6, 18.9, 22.7, 27.0, 29.9, 29.9, 25.8, 21.6, 16.4, 13.1],
  },
  {
    name: 'Santa Cruz de Tenerife',
    geonameId: '2511174',
    regions: ['Canary Islands', 'Canarias', 'Santa Cruz de Tenerife'],
    countryCode: 'ES',
    aliases: ['Tenerife', 'Canary Islands', 'Canarias'],
    climateLocation: 'Santa Cruz de Tenerife',
    image: '/images/destinations/tenerife.jpg',
    monthlyHighs: [18.4, 18.2, 18.8, 19.4, 20.6, 22.1, 23.1, 24.0, 24.1, 23.4, 21.3, 19.6],
  },
  {
    name: 'Palma',
    geonameId: '2512989',
    regions: ['Balearic Islands', 'Illes Balears'],
    countryCode: 'ES',
    aliases: ['Palma de Mallorca', 'Palma de Majorca', 'Mallorca', 'Majorca'],
    climateLocation: 'Palma',
    image: '/images/destinations/palma.jpg',
    monthlyHighs: [13.8, 13.6, 15.1, 17.0, 20.2, 24.3, 27.4, 28.2, 25.3, 22.0, 17.9, 15.2],
  },
  {
    name: 'Lisbon',
    geonameId: '2267057',
    regions: ['Lisbon', 'Lisbon District', 'Lisboa'],
    countryCode: 'PT',
    aliases: ['Lisboa', 'Portugal', 'PT'],
    climateLocation: 'Lisbon',
    image: '/images/destinations/lisbon.jpg',
    monthlyHighs: [14.7, 14.9, 16.2, 17.2, 19.1, 21.3, 22.7, 23.3, 22.4, 20.4, 17.5, 15.5],
  },
  {
    name: 'Marrakech',
    geonameId: '2542997',
    regions: ['Marrakesh-Safi', 'Marrakech-Safi', 'Marrakech-Tensift-Al Haouz'],
    countryCode: 'MA',
    aliases: ['Marrakesh', 'Morocco', 'MA'],
    climateLocation: 'Marrakech',
    image: '/images/destinations/marrakech.jpg',
    monthlyHighs: [17.7, 19.2, 22.3, 24.6, 28.5, 33.2, 38.0, 37.7, 32.4, 27.5, 21.9, 18.7],
  },
  {
    name: 'Sharm El Sheikh',
    geonameId: '349340',
    regions: ['South Sinai', 'Janub Sina'],
    countryCode: 'EG',
    aliases: ['Sharm el-Sheikh', 'Sharm Ash Shaykh', 'Egypt', 'EG'],
    climateLocation: 'Sharm El Sheikh',
    image: '/images/destinations/sharm-el-sheikh.jpg',
    monthlyHighs: [21.7, 23.0, 26.0, 29.9, 33.8, 36.6, 37.3, 37.7, 36.3, 32.8, 27.6, 23.4],
  },
  {
    name: 'Malé',
    geonameId: '1282027',
    regions: ['Kaafu Atoll', 'Male', 'Maale', 'Male City'],
    countryCode: 'MV',
    aliases: ['Maldives', 'MV'],
    climateLocation: 'Malé',
    image: '/images/destinations/male.jpg',
    monthlyHighs: [27.5, 27.7, 28.3, 28.8, 28.8, 28.4, 28.2, 27.9, 27.8, 27.8, 27.6, 27.6],
  },
] as const satisfies readonly ClimateSite[];

const months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const normalise = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{Mark}/gu, '')
    .trim()
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim();
type WorldPhoto = { name: string; country: string; region: string; aliases: readonly string[] };
const worldById = new Map<string, WorldPhoto>(Object.entries(worldwidePhotos));
const worldByName = new Map<string, string[]>();
for (const [id, city] of worldById) {
  for (const name of new Set([city.name, ...city.aliases].map(normalise))) {
    const key = city.country + ':' + name;
    worldByName.set(key, [...(worldByName.get(key) ?? []), id]);
  }
}

function worldImage(
  name: string,
  country: string | undefined,
  region: string | undefined,
  id: string | undefined,
) {
  if (id) {
    const city = worldById.get(id);
    return city && (!country || country === city.country)
      ? '/images/destinations/world/' + id + '.jpg'
      : undefined;
  }
  if (!country) return undefined;
  const ids = (worldByName.get(country + ':' + normalise(name)) ?? []).filter(
    (key) => !region || normalise(region) === normalise(worldById.get(key)!.region),
  );
  return ids.length === 1 ? '/images/destinations/world/' + ids[0] + '.jpg' : undefined;
}

const byName = new Map<string, ClimateSite>();
for (const site of sites) {
  for (const name of [site.name, ...site.aliases]) byName.set(normalise(name), site);
}

export type DestinationPresentation = {
  image?: string;
  climate?: { celsius: number; month: string; location: string };
};

export function destinationPresentation({
  name,
  countryCode,
  region,
  departureDate,
  monthlyHighC,
  geonameId,
}: {
  name: string;
  countryCode?: string;
  region?: string;
  departureDate?: string;
  monthlyHighC?: readonly number[];
  geonameId?: number | string;
}): DestinationPresentation {
  const place = byName.get(normalise(name));
  const country = countryCode?.trim().toUpperCase();
  const id = geonameId === undefined ? undefined : String(geonameId);
  const countryMatches = !country || place?.countryCode === country;
  const idMatches = !id || !place?.geonameId || place.geonameId === id;
  const regionMatches =
    !region || place?.regions.some((area) => normalise(area) === normalise(region));
  const site = countryMatches && regionMatches && idMatches ? place : undefined;
  const image = site?.image ?? worldImage(name, country, region, id);
  const result: DestinationPresentation = image ? { image } : {};
  const highs = site?.monthlyHighs ?? monthlyHighC;
  if (
    !highs ||
    highs.length !== 12 ||
    !highs.every((v) => Number.isFinite(v) && v >= -90 && v <= 65)
  )
    return result;

  const date = departureDate ? new Date(departureDate + 'T12:00:00Z') : new Date();
  if (
    Number.isNaN(date.getTime()) ||
    (departureDate && date.toISOString().slice(0, 10) !== departureDate)
  )
    return result;
  const index = date.getUTCMonth();
  return {
    ...result,
    climate: {
      celsius: Math.round(highs[index]!),
      month: months[index]!,
      location: site?.climateLocation ?? name,
    },
  };
}
