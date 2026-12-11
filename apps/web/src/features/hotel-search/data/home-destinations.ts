export const holyCities = {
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
  { id: 'makkah', image: 'makkah.jpg', category: 'umrah', search: 'Makkah' },
  { id: 'madinah', image: 'madinah.jpg', category: 'umrah', search: 'Madinah' },
  { id: 'dubai', image: 'dubai.jpg', category: 'city', search: 'Dubai' },
  { id: 'greece', image: 'hero-greece.jpg', category: 'beach', search: 'Greece' },
  { id: 'turkey', image: 'turkey.jpg', category: 'beach', search: 'Turkey' },
  { id: 'italy', image: 'italy.jpg', category: 'beach', search: 'Italy' },
  { id: 'tropical', image: 'beach.jpg', category: 'faraway', search: '' },
  { id: 'madrid', image: 'city.jpg', category: 'city', search: 'Madrid' },
] as const;

export type Destination = (typeof destinations)[number];
