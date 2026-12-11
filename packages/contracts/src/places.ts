import { z } from 'zod';
export const placeSuggestionsQuerySchema = z
  .object({ query: z.string().trim().min(2).max(100), sessionToken: z.uuid() })
  .strict();
export const placeResolveRequestSchema = z
  .object({
    placeId: z.string().regex(/^[A-Za-z0-9_-]{1,255}$/),
    sessionToken: z.uuid(),
    allowEnquiry: z.boolean().optional(),
  })
  .strict();
export const placeSuggestionsResponseSchema = z.object({
  enabled: z.boolean(),
  items: z.array(
    z.object({
      placeId: z.string(),
      label: z.string(),
      name: z.string().optional(),
      kind: z.enum(['destination', 'country', 'hotel']).optional(),
      secondaryText: z.string(),
    }),
  ),
});
export const placeResolveResponseSchema = z.object({
  destination: z.string(),
  hotelId: z.string().optional(),
  hotelName: z.string().optional(),
  cityName: z.string().optional(),
  countryCode: z.string().optional(),
  label: z.string(),
});
export type PlaceSuggestionsQuery = z.infer<typeof placeSuggestionsQuerySchema>;
export type PlaceResolveRequest = z.infer<typeof placeResolveRequestSchema>;

export const enquiryPlacesQuerySchema = z
  .object({ query: z.string().trim().max(80).default('') })
  .strict();
const enquiryCitySchema = z.object({
  id: z.string(),
  name: z.string(),
  countryCode: z.string(),
  region: z.string(),
  ambiguous: z.boolean(),
  monthlyHighC: z.array(z.number().int()).length(12),
  satellite: z
    .object({ sheet: z.string().regex(/^[a-f0-9]{12}$/), cell: z.number().int().min(0).max(255) })
    .optional(),
});
export const enquiryPlacesResponseSchema = z.object({
  cities: z.array(enquiryCitySchema),
  hotels: z.array(
    z.object({
      name: z.string(),
      city: z.string(),
      countryCode: z.string(),
      image: z.string().optional(),
      place: enquiryCitySchema.optional(),
    }),
  ),
});
export type EnquiryPlacesQuery = z.infer<typeof enquiryPlacesQuerySchema>;
export type EnquiryPlacesResponse = z.infer<typeof enquiryPlacesResponseSchema>;
