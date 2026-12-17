export const englishGuides = {
  newYork: {
    name: 'New York',
    country: 'United States',
    imageAlt: 'Lower Manhattan skyline seen across the Hudson River',
    description:
      'Take the ferry for a view of Manhattan from the water. Back on land, walk the High Line before heading to the West Village for dinner.',
    highlightOne: 'Central Park',
    highlightTwo: 'Brooklyn Bridge',
    highlightThree: 'Broadway',
  },
  marrakech: {
    name: 'Marrakech',
    country: 'Morocco',
    imageAlt: 'The Koutoubia minaret framed by palm trees in Marrakech',
    description:
      'Spend the morning exploring the souks, break for mint tea in a quiet courtyard and watch the food stalls light up on Jemaa el-Fnaa at dusk.',
    highlightOne: 'The medina',
    highlightTwo: 'Majorelle Garden',
    highlightThree: 'Bahia Palace',
  },
  paris: {
    name: 'Paris',
    country: 'France',
    imageAlt: 'The Eiffel Tower above the rooftops of Paris',
    description:
      'Start with a walk along the Seine, stop for lunch in the Marais and leave time for a gallery visit. Head to Montmartre for views over the rooftops.',
    highlightOne: 'Eiffel Tower',
    highlightTwo: 'Louvre Museum',
    highlightThree: 'Montmartre',
  },
  tokyo: {
    name: 'Tokyo',
    country: 'Japan',
    imageAlt: 'Skyscrapers in the Shinjuku district of Tokyo',
    description:
      'Explore the temple streets of Asakusa in the morning, then take the train west for the shops of Shibuya and a bowl of ramen in Shinjuku.',
    highlightOne: 'Sensō-ji',
    highlightTwo: 'Shibuya Crossing',
    highlightThree: 'Shinjuku',
  },
  makkah: {
    name: 'Makkah',
    country: 'Saudi Arabia',
    tag: 'Holy city',
    description:
      'Use Masjid al-Haram as your starting point. Compare the walking route from each hotel entrance, especially if you are travelling with children or someone who needs step-free access. Check room occupancy and meal times before choosing your stay.',
    imageAlt: 'The Kaaba surrounded by pilgrims at Masjid al-Haram in Makkah',
    highlightOne: 'Masjid al-Haram',
    highlightTwo: 'Jabal Omar',
    highlightThree: 'Ajyad',
  },
  madinah: {
    name: 'Madinah',
    country: 'Saudi Arabia',
    tag: 'Holy city',
    description:
      'Start your hotel search around Al-Masjid an-Nabawi. Compare the location with the entrance you plan to use and check family room arrangements. If you are continuing from Makkah, allow time between your train arrival and check-in.',
    imageAlt: 'The Green Dome and minarets of the Prophet’s Mosque in Madinah',
    highlightOne: 'Al-Masjid an-Nabawi',
    highlightTwo: 'Central Madinah',
    highlightThree: 'Quba',
  },
} as const;

export const destinations = [
  { id: 'greece', image: 'hero-greece.jpg', category: 'beach', search: 'Greece' },
  { id: 'dubai', image: 'dubai.jpg', category: 'city', search: 'Dubai' },
  { id: 'turkey', image: 'turkey.jpg', category: 'beach', search: 'Turkey' },
  {
    id: 'newYork',
    image: 'destinations/world/5128581.jpg',
    category: 'faraway',
    search: 'New York',
  },
  { id: 'italy', image: 'italy.jpg', category: 'beach', search: 'Italy' },
  { id: 'marrakech', image: 'destinations/marrakech.jpg', category: 'city', search: 'Marrakech' },
  { id: 'tokyo', image: 'destinations/world/1850147.jpg', category: 'faraway', search: 'Tokyo' },
  { id: 'paris', image: 'destinations/paris.jpg', category: 'city', search: 'Paris' },
  { id: 'tropical', image: 'beach.jpg', category: 'faraway', search: '' },
  { id: 'madrid', image: 'city.jpg', category: 'city', search: 'Madrid' },
  { id: 'makkah', image: 'makkah.jpg', category: 'umrah', search: 'Makkah' },
  { id: 'madinah', image: 'madinah.jpg', category: 'umrah', search: 'Madinah' },
] as const;

export type Destination = (typeof destinations)[number];
