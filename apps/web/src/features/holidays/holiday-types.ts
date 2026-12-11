import type { HolidayPlan, HotelResultsFilters, MockHotelSearchRequest } from '@hotel/contracts';

import { hotelSearchHref } from '@/features/hotel-search/utils/search-params';

import { addNights, initialPlan, planHref } from './itinerary';

type Choice =
  | { name: string; city?: string; filters?: HotelResultsFilters; kind: 'hotels' }
  | {
      name: string;
      city: string;
      nights: number;
      board?: HolidayPlan['board'];
      rooms?: HolidayPlan['rooms'];
      departureDays?: number;
      kind: 'planner';
    };

export interface HolidayType {
  slug: string;
  title: string;
  photo: string;
  alt: string;
  description: string;
  guidance: string;
  choices: Choice[];
  searchByPrice?: boolean;
}

export const holidayTypes: HolidayType[] = [
  {
    slug: 'five-star-hotels',
    title: 'Five-star hotels',
    photo: 'hotels/luxury-suite.jpg',
    alt: 'A spacious guest room with a seating area and tall windows',
    description: 'Browse hotels with a five-star rating in the catalogue.',
    guidance:
      'Check the room category, meals and cancellation terms for your dates. A hotel’s star rating describes the property and does not determine what an individual room rate includes.',
    choices: [
      { kind: 'hotels', name: 'Browse all five-star hotels', filters: { starRatings: [5] } },
      {
        kind: 'hotels',
        name: 'Five-star hotels in Dubai',
        city: 'Dubai',
        filters: { starRatings: [5] },
      },
    ],
  },
  {
    slug: 'city-breaks',
    title: 'City breaks',
    photo: 'city.jpg',
    alt: 'The skyline and streets of Madrid',
    description: 'Plan a few nights in a city with time to explore on foot.',
    guidance:
      'Pick a neighbourhood around the places you want to visit. Compare the hotel’s location with transit stops, then check arrival and departure times before choosing your room.',
    choices: [
      { kind: 'hotels', name: 'Explore hotels in London', city: 'London' },
      { kind: 'planner', name: 'Plan three nights in Madrid', city: 'Madrid', nights: 3 },
    ],
  },
  {
    slug: 'beach-stays',
    title: 'Beach stays',
    photo: 'turkey.jpg',
    alt: 'Turquoise sea and the Turkish coastline',
    description: 'Explore coastal destinations and plan a stay by the sea.',
    guidance:
      'Start with a coastal destination, then check each property’s location and its route to the beach. Room descriptions can help distinguish a sea-facing view from direct beach access.',
    choices: [
      { kind: 'hotels', name: 'Explore hotels in Antalya', city: 'Antalya' },
      { kind: 'planner', name: 'Plan a week in Bali', city: 'Bali', nights: 7 },
    ],
  },
  {
    slug: 'all-inclusive',
    title: 'All-inclusive holidays',
    photo: 'pool.jpg',
    alt: 'A hotel pool surrounded by palms at dusk',
    description: 'Start a package enquiry with all-inclusive board selected.',
    guidance:
      'The meal plan, drinks, dining venues and activity inclusions vary by hotel. Review the individual rate conditions and ask the travel team to confirm any meals or facilities essential to your trip.',
    choices: [
      {
        kind: 'planner',
        name: 'Plan an all-inclusive week in Antalya',
        city: 'Antalya',
        nights: 7,
        board: 'All inclusive',
      },
      {
        kind: 'planner',
        name: 'Plan an all-inclusive week in Dubai',
        city: 'Dubai',
        nights: 7,
        board: 'All inclusive',
      },
    ],
  },
  {
    slug: 'family-holidays',
    title: 'Family holidays',
    photo: 'hotels/palm-resort.jpg',
    alt: 'A resort swimming pool next to palm trees',
    description: 'Build an itinerary around the people sharing your room.',
    guidance:
      'These example trips start with two adults and one child aged eight. Edit the room allocation, each child’s age and your travel dates before sending an enquiry. Check bedding, extra charges and family facilities with the hotel.',
    choices: [
      {
        kind: 'planner',
        name: 'Plan a family stay in Makkah',
        city: 'Makkah',
        nights: 5,
        rooms: [{ adults: 2, childrenAges: [8] }],
      },
      {
        kind: 'planner',
        name: 'Plan a family stay in Dubai',
        city: 'Dubai',
        nights: 7,
        rooms: [{ adults: 2, childrenAges: [8] }],
      },
    ],
  },
  {
    slug: 'solo-trips',
    title: 'Solo trips',
    photo: 'italy.jpg',
    alt: 'Cliffside homes and the sea near Positano',
    description: 'Plan a hotel stay or a flight and hotel itinerary for one traveller.',
    guidance:
      'Each plan starts with a room for one adult. Choose the location that works for your day and evening plans, then compare the whole room price and any single-occupancy terms.',
    choices: [
      {
        kind: 'planner',
        name: 'Plan a solo stay in London',
        city: 'London',
        nights: 3,
        rooms: [{ adults: 1, childrenAges: [] }],
      },
      {
        kind: 'planner',
        name: 'Plan a solo stay in Madinah',
        city: 'Madinah',
        nights: 4,
        rooms: [{ adults: 1, childrenAges: [] }],
      },
    ],
  },
  {
    slug: 'last-minute-stays',
    title: 'Last-minute stays',
    photo: 'hotels/hotel-lobby.jpg',
    alt: 'Reception and seating in a hotel lobby',
    description: 'Start with an editable itinerary departing one week from today.',
    guidance:
      'Check the dates before you enquire, including your arrival time and the property’s check-in hours. Rooms and transport need availability checks for your chosen travel dates.',
    choices: [
      {
        kind: 'planner',
        name: 'Plan three nights in Dubai next week',
        city: 'Dubai',
        nights: 3,
        departureDays: 7,
      },
      {
        kind: 'planner',
        name: 'Plan four nights in Antalya next week',
        city: 'Antalya',
        nights: 4,
        departureDays: 7,
      },
    ],
  },
  {
    slug: 'budget-stays',
    title: 'Budget stays',
    photo: 'hotels/city-hotel.jpg',
    alt: 'The exterior of a city hotel',
    description: 'Compare available hotel prices from lowest to highest for your chosen dates.',
    guidance:
      'Start with a three-night stay in Dubai or change the destination, dates and guests below. Add the guest nationality for a live availability check. Compare the total for your party, room terms and amounts payable at the property.',
    choices: [],
    searchByPrice: true,
  },
];

export function holidayChoiceHref(
  choice: Choice,
  currency: MockHotelSearchRequest['currency'],
  today: string,
) {
  if (choice.kind === 'hotels')
    return hotelSearchHref({ destination: choice.city, currency, filters: choice.filters });
  const plan = initialPlan(today);
  return planHref({
    ...plan,
    stops: [{ city: choice.city, nights: choice.nights }],
    rooms: choice.rooms ?? plan.rooms,
    departure: choice.departureDays ? addNights(today, choice.departureDays) : plan.departure,
    board: choice.board ?? plan.board,
  });
}
