import { z } from 'zod';

import { tboHotelCodeSchema } from './tbo.schemas';

const successStatus = z.object({ Code: z.literal(200), Description: z.string().optional() });
const name = z.string().trim().min(1).max(250);
// The full directory can contain millions of IDs. Check in one pass, aborting
// on the first invalid ID instead of allocating a validation issue per element.
export const tboHotelCodesResponseSchema = z.object({
  Status: successStatus.optional(),
  HotelCodes: z.custom<number[]>((codes) => {
    if (!Array.isArray(codes)) return false;
    const seen = new Set<number>();
    for (const code of codes) {
      if (typeof code !== 'number' || !Number.isSafeInteger(code) || code <= 0 || seen.has(code))
        return false;
      seen.add(code);
    }
    return true;
  }),
});

export const tboCountriesResponseSchema = z.object({
  Status: successStatus,
  CountryList: z
    .array(z.object({ Code: z.string().regex(/^[A-Z]{2}$/), Name: name.max(150) }))
    .max(300),
});
// The staging account uses this application status for a country with no cities.
export const tboEmptyCitiesResponseSchema = z.object({
  Status: z.object({
    Code: z.literal(500),
    Description: z.literal('No Destination City List found.'),
  }),
  CityList: z.array(z.never()).max(0).default([]),
});
export const tboCitiesResponseSchema = z.union([
  z.object({
    Status: successStatus,
    CityList: z.array(z.object({ Code: tboHotelCodeSchema, Name: name })).max(100_000),
  }),
  tboEmptyCitiesResponseSchema,
]);

/** Shared by indexing and queries so accents/casing never depend on DB collation. */
export function catalogSearchText(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Prisma contains uses LIKE: escape user wildcards rather than broadening a query. */
export function catalogSearchPattern(value: string): string {
  return catalogSearchText(value).replace(/[\\%_]/g, '\\$&');
}
