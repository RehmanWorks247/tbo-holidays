import { z } from 'zod';

import { amountSchema, currencySchema, priceBreakdownSchema } from './common';

export const DEFAULT_MAX_STAY_NIGHTS = 30;
export const dateOnlySchema = z.iso.date();
export const roomOccupancySchema = z
  .object({
    adults: z.number().int().min(1).max(4),
    childrenAges: z.array(z.number().int().min(0).max(17)).max(2),
  })
  .strict();
export type RoomOccupancy = z.infer<typeof roomOccupancySchema>;
export const hotelResultsFiltersSchema = z
  .object({
    name: z.string().max(100).optional(),
    /** Budget comparison only. Totals and final checkout prices always cover the entire stay. */
    priceBasis: z.enum(['stay', 'per-traveller']).optional(),
    minPrice: amountSchema.optional(),
    maxPrice: amountSchema.optional(),
    starRatings: z.array(z.number().int().min(1).max(5)).max(5).optional(),
    minReviewScore: z.number().min(0).max(10).optional(),
    facilities: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    roomAmenities: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    transfersIncluded: z.literal(true).optional(),
    specialOffers: z.literal(true).optional(),
    mealTypes: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
    refundable: z.boolean().optional(),
    propertyTypes: z.array(z.string().trim().min(1).max(80)).max(10).optional(),
    neighbourhoods: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    maxBeachDistance: z.number().int().min(0).max(100_000).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.minPrice === undefined ||
      value.maxPrice === undefined ||
      value.minPrice <= value.maxPrice,
    {
      message: 'Minimum price cannot exceed maximum price.',
      path: ['maxPrice'],
    },
  );
export type HotelResultsFilters = z.infer<typeof hotelResultsFiltersSchema>;
export const hotelSortSchema = z.enum([
  'recommended',
  'price-asc',
  'price-desc',
  'rating',
  'stars',
  'name',
  'beach-distance',
]);
export type HotelSort = z.infer<typeof hotelSortSchema>;
export const hotelSearchRequestSchema = z
  .object({
    destination: z.string().trim().min(1).max(100),
    /** An exact hotel selected from suggestions; destination remains its city. */
    hotelId: z
      .string()
      .regex(/^\d{1,16}$/)
      .optional(),
    checkIn: dateOnlySchema,
    checkOut: dateOnlySchema,
    nationality: z.string().regex(/^[A-Z]{2}$/),
    rooms: z.array(roomOccupancySchema).min(1).max(4),
    currency: currencySchema.default('USD'),
    filters: hotelResultsFiltersSchema.optional(),
    sort: hotelSortSchema.optional(),
    page: z.number().int().min(1).max(1_000_000).optional(),
    pageSize: z.number().int().min(1).max(50).optional(),
  })
  .strict()
  .refine((value) => value.checkOut > value.checkIn, {
    message: 'Check-out must be after check-in.',
    path: ['checkOut'],
  });
export type HotelSearchRequest = z.infer<typeof hotelSearchRequestSchema>;

/** Optional criteria are accepted only by the explicitly selected mock catalogue. */
export const mockHotelSearchRequestSchema = z
  .object({
    ...hotelSearchRequestSchema.shape,
    hotelId: z
      .string()
      .regex(/^(?:\d{1,16}|mock-[a-z]+-\d{2})$/)
      .optional(),
    destination: z
      .string()
      .trim()
      .max(100)
      .transform((value) => value || undefined)
      .optional(),
    checkIn: z
      .string()
      .trim()
      .pipe(z.union([dateOnlySchema, z.literal('')]))
      .transform((value) => value || undefined)
      .optional(),
    checkOut: z
      .string()
      .trim()
      .pipe(z.union([dateOnlySchema, z.literal('')]))
      .transform((value) => value || undefined)
      .optional(),
    nationality: z
      .string()
      .trim()
      .pipe(z.union([hotelSearchRequestSchema.shape.nationality, z.literal('')]))
      .transform((value) => value || undefined)
      .optional(),
    rooms: hotelSearchRequestSchema.shape.rooms.optional(),
    currency: z
      .string()
      .trim()
      .pipe(z.union([currencySchema, z.literal('')]))
      .transform((value) => value || 'USD')
      .default('USD'),
  })
  .strict()
  .refine((value) => !value.checkIn || !value.checkOut || value.checkOut > value.checkIn, {
    message: 'Check-out must be after check-in.',
    path: ['checkOut'],
  });
export type MockHotelSearchRequest = z.infer<typeof mockHotelSearchRequestSchema>;

/** Backend-selected sample stay used to price a mock search with omitted criteria. */
export const hotelPreviewStaySchema = z
  .object({
    checkIn: dateOnlySchema,
    checkOut: dateOnlySchema,
    rooms: hotelSearchRequestSchema.shape.rooms,
    currency: currencySchema,
  })
  .strict()
  .refine((value) => value.checkOut > value.checkIn, {
    message: 'Check-out must be after check-in.',
    path: ['checkOut'],
  });
export type HotelPreviewStay = z.infer<typeof hotelPreviewStaySchema>;

/** UTC date-only comparison is consistent across browsers and the API. */
export function validateStay(
  checkIn: string,
  checkOut: string,
  maximumNights = DEFAULT_MAX_STAY_NIGHTS,
  now = new Date(),
): string | undefined {
  if (!dateOnlySchema.safeParse(checkIn).success || !dateOnlySchema.safeParse(checkOut).success)
    return 'Enter valid stay dates.';
  if (checkIn < now.toISOString().slice(0, 10)) return 'Check-in cannot be in the past.';
  const nights = (Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000;
  if (nights <= 0) return 'Check-out must be after check-in.';
  if (nights > maximumNights) return `Stays may not exceed ${maximumNights} nights.`;
  return undefined;
}

const roomTypeKeySchema = z.string().regex(/^[a-f0-9]{32}$/);
export const hotelRoomTypeSchema = z.object({
  key: roomTypeKeySchema,
  name: z.string().min(1),
  images: z.array(z.url({ protocol: /^https$/ })),
  description: z.string().optional(),
  size: z.string().optional(),
});
export type HotelRoomType = z.infer<typeof hotelRoomTypeSchema>;

export const hotelSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  countryCode: z.string().optional(),
  starRating: z.number().min(0).max(5).optional(),
  images: z.array(
    z.union([z.url(), z.string().regex(/^\/images\/hotels\/[a-z0-9-]+\.(?:jpg|webp)$/)]),
  ),
  facilities: z.array(z.string()),
  source: z.enum(['mock', 'live']).optional(),
  reviewScore: z.number().min(0).max(10).optional(),
  reviewCount: z.number().int().nonnegative().optional(),
  neighbourhood: z.string().optional(),
  propertyType: z.string().optional(),
  beachDistanceMeters: z.number().int().nonnegative().optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  badges: z.array(z.string()).optional(),
});
export const hotelSchema = hotelSummarySchema.extend({
  roomTypes: z.array(hotelRoomTypeSchema).optional(),
});
export type Hotel = z.infer<typeof hotelSchema>;

const cancellationPolicyBase = {
  /** Hotel-local wall clock; no UTC offset is supplied by the supplier. */
  from: z.iso
    .datetime({ local: true, precision: 0 })
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/),
  timeBasis: z.literal('property-local'),
  /** Zero-based room index; absent means the complete room combination. */
  roomIndex: z.number().int().min(0).optional(),
};
export const cancellationPolicySchema = z.discriminatedUnion('chargeType', [
  z.object({
    ...cancellationPolicyBase,
    chargeType: z.literal('fixed'),
    amount: amountSchema,
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  z.object({
    ...cancellationPolicyBase,
    chargeType: z.literal('percentage'),
    percentageBasisPoints: z.number().int().min(0).max(10_000),
  }),
]);
export type CancellationPolicy = z.infer<typeof cancellationPolicySchema>;

export const hotelRateTermsSchema = z.object({
  roomNames: z.array(z.string()).min(1),
  inclusion: z.string().optional(),
  amenities: z.array(z.string()),
  promotions: z.array(z.string()),
  withTransfers: z.boolean().optional(),
  rateConditions: z.array(z.string()),
  supplements: z.array(
    z.object({
      roomIndex: z.number().int().min(0).optional(),
      payment: z.enum(['included', 'at-property']),
      description: z.string(),
      amount: amountSchema,
      currency: z.string().regex(/^[A-Z]{3}$/),
    }),
  ),
  /** Informational component of the supplier's aggregate fare, never added twice. */
  extraGuestAmount: amountSchema.optional(),
});
export type HotelRateTerms = z.infer<typeof hotelRateTermsSchema>;

export const hotelRateSchema = z.object({
  rateId: z.string(),
  roomTypeKeys: z.array(roomTypeKeySchema).min(1).max(4).optional(),
  roomName: z.string(),
  mealType: z.string().optional(),
  refundable: z.boolean(),
  price: priceBreakdownSchema,
  /** Whole-stay selling total divided across all adults and children, rounded to a minor unit. */
  averagePerTraveller: amountSchema.optional(),
  expiresAt: z.iso.datetime(),
  cancellationPolicies: z.array(cancellationPolicySchema).optional(),
  terms: hotelRateTermsSchema.optional(),
});
export type HotelRate = z.infer<typeof hotelRateSchema>;
export const hotelSearchResultSchema = z.object({
  hotel: hotelSummarySchema,
  rates: z.array(hotelRateSchema),
});
export type HotelSearchResult = z.infer<typeof hotelSearchResultSchema>;
const textFacetSchema = z.object({ value: z.string(), count: z.number().int().nonnegative() });
const numericFacetSchema = z.object({ value: z.number(), count: z.number().int().nonnegative() });
export const hotelSearchMetadataSchema = z.object({
  source: z.enum(['mock', 'live']),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  destination: z.string(),
  previewStay: hotelPreviewStaySchema.optional(),
  facets: z.object({
    minPrice: amountSchema,
    maxPrice: amountSchema,
    minAveragePerTraveller: amountSchema.optional(),
    maxAveragePerTraveller: amountSchema.optional(),
    starRatings: z.array(numericFacetSchema),
    reviewScores: z.array(numericFacetSchema),
    facilities: z.array(textFacetSchema),
    roomAmenities: z.array(textFacetSchema).optional(),
    transfersCount: z.number().int().nonnegative().optional(),
    specialOfferCount: z.number().int().nonnegative().optional(),
    beachDistances: z.array(numericFacetSchema).optional(),
    mealTypes: z.array(textFacetSchema),
    propertyTypes: z.array(textFacetSchema),
    neighbourhoods: z.array(textFacetSchema),
    refundableCount: z.number().int().nonnegative(),
  }),
});
export type HotelSearchMetadata = z.infer<typeof hotelSearchMetadataSchema>;
export const hotelSearchResponseSchema = z.object({
  hotels: z.array(hotelSearchResultSchema),
  metadata: hotelSearchMetadataSchema.optional(),
});
export type HotelSearchResponse = z.infer<typeof hotelSearchResponseSchema>;
export const hotelDestinationsResponseSchema = z.object({
  googlePlacesEnabled: z.boolean().optional(),
  source: z.enum(['mock', 'live']),
  destinations: z.array(
    z.object({ id: z.string(), name: z.string(), countryCode: z.string().regex(/^[A-Z]{2}$/) }),
  ),
});
export type HotelDestinationsResponse = z.infer<typeof hotelDestinationsResponseSchema>;
export const hotelSuggestionsQuerySchema = z
  .object({
    query: z.string().trim().max(80).default(''),
    featured: z.literal('hotels').optional(),
    limit: z.coerce.number().int().min(1).max(12).default(10),
  })
  .strict();
export type HotelSuggestionsQuery = z.infer<typeof hotelSuggestionsQuerySchema>;
export const hotelSuggestionImageSchema = z.union([
  z.url({ protocol: /^https$/ }).pipe(
    z.string().refine((value) => {
      const { username, password } = new URL(value);
      return !username && !password;
    }),
  ),
  z.string().regex(/^\/images\/hotels\/[a-z0-9-]+\.(?:jpg|webp)$/),
]);
export const hotelSearchSuggestionSchema = z.object({
  image: hotelSuggestionImageSchema.optional(),
  id: z.string(),
  type: z.enum(['country', 'destination', 'hotel']),
  name: z.string(),
  destinationId: z.string(),
  destinationName: z.string(),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  countryName: z.string().optional(),
});
export type HotelSearchSuggestion = z.infer<typeof hotelSearchSuggestionSchema>;
export const hotelSearchSuggestionsResponseSchema = z.object({
  source: z.enum(['mock', 'live']),
  suggestions: z.array(hotelSearchSuggestionSchema),
});
export type HotelSearchSuggestionsResponse = z.infer<typeof hotelSearchSuggestionsResponseSchema>;
/** Static supplier content only; a stay search is required for prices and availability. */
export const hotelCatalogQuerySchema = z
  .object({
    query: z.string().trim().max(100).default(''),
    name: z.string().trim().min(1).max(100).optional(),
    stars: z
      .string()
      .regex(/^[1-5](?:,[1-5]){0,4}$/)
      .optional(),
    page: z.coerce.number().int().min(1).max(1_000_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();
export type HotelCatalogQuery = z.infer<typeof hotelCatalogQuerySchema>;
export const hotelCatalogResponseSchema = z.object({
  source: z.literal('live'),
  hotels: z.array(hotelSummarySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  totalPages: z.number().int().nonnegative(),
  syncing: z.boolean(),
});
export type HotelCatalogResponse = z.infer<typeof hotelCatalogResponseSchema>;

const latitude = hotelSummarySchema.shape.latitude.unwrap();
const longitude = hotelSummarySchema.shape.longitude.unwrap();
const mapCoordinate = z.union([z.number(), z.string().trim().min(1).pipe(z.coerce.number())]);
export const hotelCatalogMapQuerySchema = hotelCatalogQuerySchema
  .extend({
    hotelId: hotelSearchRequestSchema.shape.hotelId,
    south: mapCoordinate.pipe(latitude).optional(),
    north: mapCoordinate.pipe(latitude).optional(),
    west: mapCoordinate.pipe(longitude).optional(),
    east: mapCoordinate.pipe(longitude).optional(),
  })
  .refine(
    ({ south, north, west, east }) =>
      [south, north, west, east].every((value) => value === undefined) ||
      (south !== undefined &&
        north !== undefined &&
        south < north &&
        west !== undefined &&
        east !== undefined &&
        west < east),
    { message: 'Supply the four edges of a valid map area.' },
  );
export type HotelCatalogMapQuery = z.infer<typeof hotelCatalogMapQuerySchema>;

/** A single display-only price check for selected map points, never a booking request. */
export const hotelMapPricesRequestSchema = z
  .strictObject({
    hotelIds: z
      .array(
        z
          .string()
          .regex(/^[1-9]\d{0,15}$/)
          .refine((id) => Number.isSafeInteger(Number(id))),
      )
      .min(1)
      .max(25)
      .refine((ids) => new Set(ids).size === ids.length, 'Choose distinct hotel IDs.'),
    checkIn: dateOnlySchema,
    checkOut: dateOnlySchema,
    nationality: hotelSearchRequestSchema.shape.nationality,
    rooms: hotelSearchRequestSchema.shape.rooms,
    currency: currencySchema,
    filters: hotelResultsFiltersSchema.optional(),
  })
  .refine((value) => value.checkOut > value.checkIn, {
    message: 'Check-out must be after check-in.',
    path: ['checkOut'],
  });
export type HotelMapPricesRequest = z.infer<typeof hotelMapPricesRequestSchema>;

/** A search preview never needs a rate reference or room-level details. */
export const hotelMapMarkerSchema = hotelSummarySchema
  .pick({
    id: true,
    name: true,
    city: true,
    countryCode: true,
    address: true,
    neighbourhood: true,
    starRating: true,
    reviewScore: true,
    reviewCount: true,
  })
  .extend({
    latitude,
    longitude,
    image: hotelSuggestionImageSchema.optional(),
    price: priceBreakdownSchema.pick({ currency: true, totalAmount: true }).optional(),
    averagePerTraveller: amountSchema.optional(),
    mealType: z.string().optional(),
    mealTypes: z.array(z.string()).optional(),
    hasPropertyCharges: z.boolean().optional(),
  });
export type HotelMapMarker = z.infer<typeof hotelMapMarkerSchema>;
export const hotelMapClusterSchema = z.object({
  representativeId: hotelSearchRequestSchema.shape.hotelId,
  latitude,
  longitude,
  south: latitude,
  north: latitude,
  west: longitude,
  east: longitude,
  count: z.number().int().positive(),
});
export type HotelMapCluster = z.infer<typeof hotelMapClusterSchema>;
export const hotelMapResponseSchema = z.object({
  source: z.enum(['live', 'mock']),
  total: z.number().int().nonnegative(),
  located: z.number().int().nonnegative(),
  starCounts: z.record(z.string().regex(/^[1-5]$/), z.number().int().nonnegative()).optional(),
  hotels: z.array(hotelMapMarkerSchema),
  clusters: z.array(hotelMapClusterSchema),
});
export type HotelMapResponse = z.infer<typeof hotelMapResponseSchema>;

export const recheckRequestSchema = z.object({ rateId: z.string().min(1).max(500) }).strict();
export type RecheckRequest = z.infer<typeof recheckRequestSchema>;
export const quoteResponseSchema = z.object({
  id: z.uuid(),
  // Rate market selected for the original stay, including a guest correction before sign-in.
  rateCountry: hotelSearchRequestSchema.shape.nationality.optional(),
  hotel: hotelSummarySchema,
  roomName: z.string().optional(),
  checkIn: dateOnlySchema,
  checkOut: dateOnlySchema,
  rooms: z.array(roomOccupancySchema),
  price: priceBreakdownSchema,
  expiresAt: z.iso.datetime(),
  refundable: z.boolean().optional(),
  mealType: z.string().optional(),
  cancellationPolicies: z.array(cancellationPolicySchema).optional(),
  terms: hotelRateTermsSchema.optional(),
});
export type QuoteResponse = z.infer<typeof quoteResponseSchema>;
export const hotelFiltersSchema = z.object({
  name: z.string().optional(),
  maxPrice: z.number().nonnegative().optional(),
  starRating: z.number().int().min(1).max(5).optional(),
  facilities: z.array(z.string()).optional(),
  mealType: z.string().optional(),
  refundable: z.boolean().optional(),
});
export type HotelFilters = z.infer<typeof hotelFiltersSchema>;
