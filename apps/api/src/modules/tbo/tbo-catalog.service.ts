import { createHash } from 'node:crypto';

import {
  type Hotel,
  type HotelCatalogMapQuery,
  type HotelCatalogQuery,
  type HotelCatalogResponse,
  hotelCatalogResponseSchema,
  hotelDestinationsResponseSchema,
  type HotelMapResponse,
  hotelMapResponseSchema,
  hotelSchema,
  type HotelSearchSuggestion,
  type HotelSearchSuggestionsResponse,
  hotelSearchSuggestionsResponseSchema,
  hotelSuggestionImageSchema,
  type HotelSuggestionsQuery,
  hotelSummarySchema,
} from '@hotel/contracts';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import {
  tboCatalogResponseSchema,
  tboDetailsResponseSchema,
  tboHotelCodeSchema,
  tboNamedCountryDetailSchema,
  tboUnnamedDetailsResponseSchema,
} from './dto/tbo.schemas';
import {
  catalogSearchPattern,
  catalogSearchText,
  tboCitiesResponseSchema,
  tboCountriesResponseSchema,
} from './dto/tbo-catalog.schemas';
import { mapCityCatalog, mapHotelDetails, mapHotelRoomTypes } from './mappers/tbo-hotel.mapper';
import { TboClient } from './tbo.client';
import { readCatalogMap } from './tbo-catalog-map';
import { readMissingHotelName } from './tbo-catalog-names';
import { hotelInCity, saveCityHotels } from './tbo-city-hotels';

function parseResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalidResponse();
  return parsed.data;
}

function invalidResponse() {
  return new DomainError(
    'INVALID_SUPPLIER_RESPONSE',
    'The supplier returned invalid hotel data.',
    502,
  );
}

const propertyLookupTtlMs = 30_000;
const maxPropertyLookups = 64;
const maxPropertyBytes = 64 * 1024;
const viewportTtlMs = 60_000;
const maxViewports = 16;
const maxViewportBytes = 256 * 1024;

const suggestionHotelFields = {
  id: true,
  name: true,
  content: true,
  destination: {
    select: { id: true, name: true, countryCode: true, country: { select: { name: true } } },
  },
} satisfies Prisma.TboHotelSelect;
function hotelSuggestion(
  hotel: Prisma.TboHotelGetPayload<{ select: typeof suggestionHotelFields }>,
): HotelSearchSuggestion {
  const content = hotel.content;
  const images =
    content && typeof content === 'object' && !Array.isArray(content) ? content.images : null;
  const image =
    Array.isArray(images) &&
    images.find(
      (value): value is string =>
        typeof value === 'string' && hotelSuggestionImageSchema.safeParse(value).success,
    );
  return {
    id: hotel.id,
    type: 'hotel',
    name: hotel.name,
    destinationId: hotel.destination.id,
    destinationName: hotel.destination.name,
    countryCode: hotel.destination.countryCode,
    countryName: hotel.destination.country.name,
    ...(image ? { image } : {}),
  };
}

function assertUnique(values: string[]): void {
  if (new Set(values).size !== values.length) throw invalidResponse();
}

function contentJson(hotel: Hotel): Prisma.InputJsonValue {
  // The public schema strips unknown fields, so raw supplier DTOs cannot be stored here.
  return hotelSummarySchema.parse(hotel) as Prisma.InputJsonObject;
}

type CatalogTarget =
  | { type: 'country'; code: string; name: string; destinationsRefreshedAt: Date | null }
  | { type: 'destination'; id: string; name: string }
  | { type: 'hotel'; id: string; destinationId: string; name: string };

function countrySearchNames(country: { code: string; name: string }): string[] {
  return [country.code, country.name, ...(country.code === 'TR' ? ['Turkey', 'Türkiye'] : [])].map(
    catalogSearchText,
  );
}

/** Alternate English names for the same Saudi cities, scoped to the supplier's country. */
const saudiCityNames = [
  ['makkah', 'mecca', 'makkah al mukarramah'],
  ['madinah', 'medina', 'al madinah', 'al madinah al munawwarah'],
];

function cityNameFilter(
  query: string,
  textFilter: Prisma.StringFilter,
): Prisma.TboDestinationWhereInput {
  const aliases = saudiCityNames.find((names) => names.includes(query));
  return aliases
    ? { OR: [{ searchText: textFilter }, { countryCode: 'SA', searchText: { in: aliases } }] }
    : { searchText: textFilter };
}

function exactCityName(query: string, city: { name: string; countryCode: string }): boolean {
  const name = catalogSearchText(city.name);
  return (
    name === query ||
    (city.countryCode === 'SA' &&
      saudiCityNames.some((names) => names.includes(query) && names.includes(name)))
  );
}

@Injectable()
export class TboCatalogService {
  private readonly logger = new Logger(TboCatalogService.name);
  readonly scope: string;
  private readonly cityRefreshes = new Map<string, Promise<number>>();
  private readonly detailRefreshes = new Map<string, Promise<Hotel>>();
  private readonly pendingProperties = new Map<string, Promise<Hotel[]>>();
  private readonly pendingMaps = new Map<string, Promise<HotelMapResponse>>();
  private readonly recentViewports = new Map<string, { until: number; result: HotelMapResponse }>();
  private readonly recentProperties = new Map<string, { until: number; hotel: Hotel }>();
  private readonly destinationRefreshes = new Map<
    string,
    Promise<{ countries: number; destinations: number }>
  >();
  private countryDirectoryRefreshedAt: Date | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly client: TboClient,
    private readonly config: ConfigService<Environment, true>,
    private readonly redis: RedisService,
  ) {
    this.scope = createHash('sha256')
      .update(
        JSON.stringify([
          config.get('TBO_CATALOG_BASE_URL', { infer: true }) ??
            config.get('TBO_BASE_URL', { infer: true }),
          config.get('TBO_USERNAME', { infer: true }),
        ]),
      )
      .digest('hex');
  }

  configuredCountries(): string[] {
    return this.config
      .get('TBO_CATALOG_COUNTRIES', { infer: true })
      .split(',')
      .map((value) => value.trim());
  }

  async getDestinations() {
    const destinations = await this.database.tboDestination.findMany({
      where: { scope: this.scope, active: true },
      select: { id: true, name: true, countryCode: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    return hotelDestinationsResponseSchema.parse({ source: 'live', destinations });
  }

  async getSuggestions(input: HotelSuggestionsQuery): Promise<HotelSearchSuggestionsResponse> {
    const query = catalogSearchText(input.query);
    const featured = !query && input.featured === 'hotels';
    if (!featured && query.length < 2) return { source: 'live', suggestions: [] };
    const namespace = featured ? 'tbo:suggestions:featured:v5' : 'tbo:suggestions:v4';
    const cacheKey = `${namespace}:${this.scope}:${createHash('sha256').update(`${query}:${input.limit}`).digest('hex')}`;
    try {
      const cached = await this.redis.client.get(cacheKey);
      if (cached)
        return parseResponse(hotelSearchSuggestionsResponseSchema, JSON.parse(cached) as unknown);
    } catch (error: unknown) {
      this.warn('catalog-suggestion-cache-read', error);
    }
    const suggestions = featured
      ? await this.featuredHotels(input.limit)
      : await this.matchSuggestions(query, input);
    const result = hotelSearchSuggestionsResponseSchema.parse({ source: 'live', suggestions });
    try {
      // Do not cache a cold catalogue miss while a background import is running.
      if (result.suggestions.length)
        await this.redis.client.set(cacheKey, JSON.stringify(result), 'EX', 300);
    } catch (error: unknown) {
      this.warn('catalog-suggestion-cache-write', error);
    }
    return result;
  }

  private async featuredHotels(limit: number): Promise<HotelSearchSuggestion[]> {
    // Only the display order is curated. The active catalogue supplies all public fields.
    const ids = ['1287473', '1376948', '1013588', '5021318'];
    const where = { scope: this.scope, active: true, destination: { active: true } };
    const hotels = await this.database.tboHotel.findMany({
      where: { ...where, id: { in: ids } },
      select: suggestionHotelFields,
      take: ids.length,
    });
    if (hotels.length) {
      hotels.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      return hotels.slice(0, limit).map(hotelSuggestion);
    }

    // Other catalogues can fall back to the scoped ID index without sorting every hotel name.
    const fallback = await this.database.tboHotel.findMany({
      where,
      select: suggestionHotelFields,
      orderBy: { id: 'asc' },
      take: Math.min(limit, ids.length),
    });
    return fallback.map(hotelSuggestion);
  }

  /** Static content can be browsed without inventing dates, availability or prices. */
  private async matchSuggestions(
    query: string,
    input: HotelSuggestionsQuery,
  ): Promise<HotelSearchSuggestion[]> {
    const pattern = catalogSearchPattern(query);
    const numericId = /^\d{1,16}$/.test(query) ? query : undefined;
    const loadMatches = (textFilter: Prisma.StringFilter) =>
      Promise.all([
        this.database.tboDestination.findMany({
          where: {
            scope: this.scope,
            active: true,
            ...(numericId ? { id: numericId } : cityNameFilter(query, textFilter)),
          },
          include: { country: { select: { name: true } } },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: input.limit,
        }),
        this.database.tboHotel.findMany({
          where: {
            scope: this.scope,
            active: true,
            destination: { active: true },
            ...(numericId ? { id: numericId } : { searchText: textFilter }),
          },
          select: suggestionHotelFields,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: input.limit,
        }),
      ]);
    // Fetch prefix matches independently: alphabetical substring limits must not
    // discard York behind many New York properties before ranking is applied.
    const [prefix, substring, countries] = await Promise.all([
      loadMatches({ startsWith: pattern }),
      query.length >= 3 && !numericId
        ? loadMatches({ contains: pattern })
        : Promise.resolve(undefined),
      this.database.tboCountry.findMany({
        where: { scope: this.scope, active: true },
        select: { code: true, name: true },
        take: 300,
      }),
    ]);
    const destinations = [
      ...new Map([...prefix[0], ...(substring?.[0] ?? [])].map((city) => [city.id, city])).values(),
    ];
    const hotels = [
      ...new Map(
        [...prefix[1], ...(substring?.[1] ?? [])].map((hotel) => [hotel.id, hotel]),
      ).values(),
    ];
    const candidates: HotelSearchSuggestion[] = [
      ...countries
        .filter((country) =>
          countrySearchNames(country).some((name) =>
            query.startsWith('country:')
              ? `country:${country.code.toLowerCase()}` === query
              : name.includes(query),
          ),
        )
        .map((country) => ({
          id: `country:${country.code}`,
          type: 'country' as const,
          name: country.name,
          destinationId: `country:${country.code}`,
          destinationName: country.name,
          countryCode: country.code,
          countryName: country.name,
        })),
      ...destinations.map((city) => ({
        id: city.id,
        type: 'destination' as const,
        name: city.name,
        destinationId: city.id,
        destinationName: city.name,
        countryCode: city.countryCode,
        countryName: city.country.name,
      })),
      ...hotels.map(hotelSuggestion),
    ];
    const score = (item: HotelSearchSuggestion) =>
      item.id === numericId
        ? 0
        : item.type === 'country' &&
            countrySearchNames({ code: item.countryCode, name: item.name }).includes(query)
          ? 1
          : catalogSearchText(item.name) === query ||
              (item.type === 'destination' && exactCityName(query, item))
            ? 1
            : catalogSearchText(item.name).startsWith(query)
              ? 2
              : 3;
    candidates.sort(
      (a, b) =>
        score(a) - score(b) ||
        { country: 0, destination: 1, hotel: 2 }[a.type] -
          { country: 0, destination: 1, hotel: 2 }[b.type] ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
    const visible = candidates.slice(0, input.limit);
    // A long list of city prefixes can otherwise hide every matching hotel (and vice versa).
    if (visible.length >= 2 && candidates.length > visible.length) {
      const hotelsFirst = visible[0]!.type === 'hotel';
      const sameGroup = (item: HotelSearchSuggestion) => (item.type === 'hotel') === hotelsFirst;
      if (visible.every(sameGroup)) {
        const other = candidates.find((item) => !sameGroup(item));
        const last = visible.length - 1;
        if (other && (score(visible[last]!) > 1 || score(other) <= score(visible[last]!))) {
          visible[last] = other;
        }
      }
    }
    return visible;
  }

  private async catalogCountry(query: string) {
    if (!query) return undefined;
    const countries = await this.database.tboCountry.findMany({
      where: { scope: this.scope, active: true },
      select: { code: true, name: true, destinationsRefreshedAt: true },
      take: 300,
    });
    const country = countries.find((item) =>
      query.startsWith('country:')
        ? query === `country:${item.code.toLowerCase()}`
        : countrySearchNames(item).includes(query),
    );
    if (query.startsWith('country:') && countries.length && !country)
      throw this.unknownDestination();
    return country;
  }

  async browseMap(input: HotelCatalogMapQuery): Promise<HotelMapResponse> {
    const query = catalogSearchText(input.query);
    const stars = input.stars ? [...new Set(input.stars.split(','))].sort().join(',') : undefined;
    const request = { ...input, query, stars, page: 1, pageSize: 20 };
    // At most 32 distinct worldwide overviews per account and catalogue revision
    // (each subset of the five star ratings). Invalidate on sync transitions.
    const worldwide = input.south === undefined && !query && !input.name && !input.hotelId;
    const revision = worldwide
      ? await this.database.tboCatalogSyncRun.findFirst({
          where: { scope: this.scope },
          select: { id: true, status: true, updatedAt: true },
          orderBy: { scheduledFor: 'desc' },
        })
      : null;
    const ttl = worldwide && revision?.status !== 'RUNNING' ? 3_600 : 60;
    const digest = createHash('sha256')
      .update(JSON.stringify(worldwide ? [stars, revision] : request))
      .digest('hex');
    const key = `tbo:map:v3:${this.scope}:${digest}`;
    // Keep only recent clustered areas from anonymous worldwide browsing in
    // this process. Panning must not create an unbounded set of Redis keys.
    const viewport = input.south !== undefined && !query && !input.name && !input.hotelId;
    const cached = this.recentViewports.get(key);
    if (cached) {
      this.recentViewports.delete(key);
      if (cached.until > Date.now()) {
        this.recentViewports.set(key, cached);
        return cached.result;
      }
    }
    const pending = this.pendingMaps.get(key);
    if (pending) return pending;
    const result = this.loadMap(request, key, ttl);
    this.pendingMaps.set(key, result);
    try {
      const data = await result;
      if (
        viewport &&
        data.clusters.length &&
        Buffer.byteLength(JSON.stringify(data)) <= maxViewportBytes
      ) {
        if (this.recentViewports.size >= maxViewports)
          this.recentViewports.delete(this.recentViewports.keys().next().value!);
        this.recentViewports.set(key, { until: Date.now() + viewportTtlMs, result: data });
      }
      return data;
    } finally {
      this.pendingMaps.delete(key);
    }
  }

  private async loadMap(
    input: HotelCatalogMapQuery,
    key: string,
    ttl: number,
  ): Promise<HotelMapResponse> {
    // Only share static overviews. Arbitrary pan coordinates should not fill Redis.
    const overview = input.south === undefined;
    if (overview) {
      try {
        const cached = await this.redis.client.get(key);
        if (cached) return parseResponse(hotelMapResponseSchema, JSON.parse(cached) as unknown);
      } catch (error: unknown) {
        this.warn('catalog-map-cache-read', error);
      }
    }
    const country = await this.catalogCountry(input.query);
    const result = await readCatalogMap(
      this.database,
      this.scope,
      input,
      country?.code,
      saudiCityNames.find((names) => names.includes(input.query)),
    );
    if (overview && result.clusters.length) {
      try {
        await this.redis.client.set(key, JSON.stringify(result), 'EX', ttl);
      } catch (error: unknown) {
        this.warn('catalog-map-cache-write', error);
      }
    }
    return result;
  }

  async browseHotels(input: HotelCatalogQuery): Promise<HotelCatalogResponse> {
    const query = catalogSearchText(input.query);
    const country = await this.catalogCountry(query);
    // Visitors never schedule supplier imports. PostgreSQL is the durable source
    // for both content and progress, including after restarts or supplier outages.
    const run = await this.database.tboCatalogSyncRun.findFirst({
      where: { scope: this.scope },
      select: { status: true },
      orderBy: { scheduledFor: 'desc' },
    });
    const syncing = run?.status === 'RUNNING';
    const pattern = catalogSearchPattern(query);
    const numeric = /^\d{1,16}$/.test(query);
    const where: Prisma.TboHotelWhereInput = {
      scope: this.scope,
      active: true,
      destination: { active: true, ...(country ? { countryCode: country.code } : {}) },
      ...(input.name ? { searchText: { contains: catalogSearchPattern(input.name) } } : {}),
      ...(input.stars
        ? {
            AND: [
              {
                OR: input.stars
                  .split(',')
                  .map((star) => ({ content: { path: ['starRating'], equals: Number(star) } })),
              },
            ],
          }
        : {}),
      ...(country || !query
        ? {}
        : numeric
          ? { OR: [{ id: query }, hotelInCity(query)] }
          : {
              OR: [
                { searchText: { contains: pattern } },
                { destination: cityNameFilter(query, { contains: pattern }) },
                {
                  memberships: {
                    some: {
                      active: true,
                      destination: {
                        active: true,
                        ...cityNameFilter(query, { contains: pattern }),
                      },
                    },
                  },
                },
              ],
            }),
    };
    const [rows, total] = await Promise.all([
      this.database.tboHotel.findMany({
        where,
        select: { content: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
      }),
      this.database.tboHotel.count({ where }),
    ]);
    return hotelCatalogResponseSchema.parse({
      source: 'live',
      hotels: rows.map((row) => parseResponse(hotelSchema, row.content)),
      total,
      page: input.page,
      pageSize: input.pageSize,
      totalPages: Math.ceil(total / input.pageSize),
      syncing,
    });
  }

  /** Only map entries from the active account may reach the availability request.
   * Unknown or retired IDs do not trigger a catalogue refresh or a details lookup. */
  async getMapHotels(ids: string[]): Promise<Hotel[]> {
    this.assertEnabled();
    const rows = await this.database.tboHotel.findMany({
      where: { scope: this.scope, id: { in: ids }, active: true, destination: { active: true } },
      select: { id: true, content: true },
      orderBy: { id: 'asc' },
    });
    return rows.flatMap(({ id, content }) => {
      const hotel = parseResponse(hotelSummarySchema, content);
      if (hotel.id !== id || hotel.source === 'mock') throw invalidResponse();
      return hotel.latitude === undefined || hotel.longitude === undefined ? [] : [hotel];
    });
  }

  /** Resolve display names at the backend; selections are never trusted supplier identities. */
  async getSearchHotels(
    destination: string,
    hotelId?: string,
    deadline?: number,
  ): Promise<Hotel[]> {
    this.assertEnabled();
    this.assertDeadline(deadline);
    if (!hotelId) return this.loadSearchHotels(destination, hotelId, deadline);

    // Calendar dates share only the static property and its destination membership.
    // TboService still searches the supplier for each stay's rates and availability.
    const key = JSON.stringify([
      this.scope,
      this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true }),
      this.config.get('TBO_CATALOG_SYNC_ENABLED', { infer: true }),
      destination === hotelId,
      catalogSearchText(destination),
      hotelId,
    ]);
    const recent = this.recentProperties.get(key);
    if (recent && recent.until > Date.now()) return [structuredClone(recent.hotel)];
    const pending = this.pendingProperties.get(key);
    if (pending) return structuredClone(await this.beforeDeadline(pending, deadline));
    if (this.pendingProperties.size >= maxPropertyLookups)
      return this.loadSearchHotels(destination, hotelId, deadline);

    const request = this.beforeDeadline(
      this.loadSearchHotels(destination, hotelId, deadline),
      deadline,
    );
    this.pendingProperties.set(key, request);
    try {
      const hotels = await request;
      this.assertDeadline(deadline);
      const hotel = hotels[0];
      if (
        hotels.length === 1 &&
        hotel?.id === hotelId &&
        Buffer.byteLength(JSON.stringify(hotel)) <= maxPropertyBytes
      ) {
        const now = Date.now();
        for (const [id, entry] of this.recentProperties) {
          if (entry.until <= now || this.recentProperties.size >= maxPropertyLookups)
            this.recentProperties.delete(id);
        }
        this.recentProperties.set(key, {
          until: now + propertyLookupTtlMs,
          hotel: structuredClone(hotel),
        });
      }
      return hotels;
    } finally {
      this.pendingProperties.delete(key);
    }
  }

  private async loadSearchHotels(
    destination: string,
    hotelId?: string,
    deadline?: number,
  ): Promise<Hotel[]> {
    // A direct property page uses its hotel ID while the city label is loading.
    // City and hotel codes are separate supplier namespaces.
    if (hotelId && destination === hotelId) {
      const hotel = await this.database.tboHotel.findFirst({
        where: { scope: this.scope, id: hotelId, active: true, destination: { active: true } },
        select: { destinationId: true },
      });
      if (hotel) return this.getCityHotels(hotel.destinationId, hotelId, deadline);
    }
    const target = await this.resolveDestination(destination, deadline);
    if (target.type === 'hotel') {
      if (hotelId && hotelId !== target.id) throw this.unknownDestination();
      return this.getCityHotels(target.destinationId, target.id, deadline);
    }
    if (target.type === 'destination') return this.getCityHotels(target.id, hotelId, deadline);
    if (
      !this.config.get('TBO_CATALOG_SYNC_ENABLED', { infer: true }) &&
      !this.fresh(target.destinationsRefreshedAt)
    )
      await this.syncDestinations([target.code], false, deadline);
    if (this.config.get('TBO_CATALOG_SYNC_ENABLED', { infer: true })) {
      // Every membership is in the property's canonical country. One indexed
      // query avoids loading every city and repeating shared hotel identities.
      const rows = await this.database.tboHotel.findMany({
        where: {
          scope: this.scope,
          active: true,
          destination: { active: true, countryCode: target.code },
          ...(hotelId ? { id: hotelId } : {}),
        },
        select: { content: true },
        orderBy: { id: 'asc' },
      });
      return rows.map((row) => parseResponse(hotelSchema, row.content));
    }
    const cities = await this.database.tboDestination.findMany({
      where: { scope: this.scope, active: true, countryCode: target.code },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const result: Hotel[] = [];
    await this.forEachCity(
      cities.map((city) => city.id),
      async (id) => {
        result.push(...(await this.getCityHotels(id, hotelId, deadline)));
      },
      deadline,
    );
    return [...new Map(result.map((hotel) => [hotel.id, hotel])).values()].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
  }

  private async resolveDestination(value: string, deadline?: number): Promise<CatalogTarget> {
    const query = catalogSearchText(value);
    if (!query) throw this.unknownDestination();
    let countries = await this.database.tboCountry.findMany({
      where: { scope: this.scope, active: true },
      select: { code: true, name: true, destinationsRefreshedAt: true },
      take: 300,
    });
    if (!countries.length && !this.config.get('TBO_CATALOG_SYNC_ENABLED', { infer: true })) {
      await this.syncDestinations(this.configuredCountries(), false, deadline);
      countries = await this.database.tboCountry.findMany({
        where: { scope: this.scope, active: true },
        select: { code: true, name: true, destinationsRefreshedAt: true },
        take: 300,
      });
    }
    const country = countries.find((item) =>
      query.startsWith('country:')
        ? query === `country:${item.code.toLowerCase()}`
        : countrySearchNames(item).includes(query),
    );
    if (country) return { type: 'country', ...country };
    if (query.startsWith('country:')) throw this.unknownDestination();
    if (/^\d{1,16}$/.test(query)) {
      const city = await this.database.tboDestination.findUnique({
        where: { scope_id: { scope: this.scope, id: query } },
      });
      if (city?.active) return { type: 'destination', id: city.id, name: city.name };
    }
    const cities = await this.database.tboDestination.findMany({
      where: {
        scope: this.scope,
        active: true,
        ...cityNameFilter(query, { startsWith: catalogSearchPattern(query) }),
      },
      select: { id: true, name: true, countryCode: true },
    });
    const exact = cities.filter((city) => exactCityName(query, city));
    if (exact.length > 1) throw this.ambiguousDestination();
    if (exact[0]) return { type: 'destination', ...exact[0] };
    const hotelWhere: Prisma.TboHotelWhereInput = {
      scope: this.scope,
      active: true,
      destination: { active: true },
      ...(/^\d{1,16}$/.test(query) ? { id: query } : { searchText: query }),
    };
    let hotels = await this.database.tboHotel.findMany({
      where: {
        ...hotelWhere,
      },
      select: { id: true, destinationId: true, name: true },
      take: 2,
    });
    if (!hotels.length && !/^\d{1,16}$/.test(query))
      hotels = await this.database.tboHotel.findMany({
        where: { ...hotelWhere, searchText: { contains: catalogSearchPattern(query) } },
        select: { id: true, destinationId: true, name: true },
        take: 2,
      });
    if (hotels.length > 1) throw this.ambiguousDestination();
    if (hotels[0]) return { type: 'hotel', ...hotels[0] };
    if (cities.length > 1) throw this.ambiguousDestination();
    if (cities[0]) return { type: 'destination', ...cities[0] };
    throw this.unknownDestination();
  }

  private async forEachCity(
    ids: string[],
    task: (id: string) => Promise<unknown>,
    deadline?: number,
  ): Promise<void> {
    let next = 0;
    let failure: { error: unknown } | undefined;
    const workers = Array.from({ length: Math.min(3, ids.length) }, async () => {
      while (!failure && next < ids.length) {
        try {
          this.assertDeadline(deadline);
          const id = ids[next++];
          if (id) await task(id);
        } catch (error: unknown) {
          failure ??= { error };
        }
      }
    });
    // Let already dispatched reads settle, but stop consuming cities as soon as
    // any worker fails. A large country must not keep sending doomed requests.
    await Promise.all(workers);
    if (failure) throw failure.error;
    this.assertDeadline(deadline);
  }

  private assertEnabled(): void {
    if (!this.config.get('TBO_READS_ENABLED', { infer: true }))
      throw new DomainError(
        'SUPPLIER_NOT_CONFIGURED',
        'Real hotel search is unavailable until the TBO connection is enabled and verified.',
        503,
      );
  }

  private assertDeadline(deadline?: number): void {
    if (deadline !== undefined && Date.now() >= deadline)
      throw new DomainError(
        'SUPPLIER_SEARCH_TIMEOUT',
        'The search took too long. Please try a more specific destination or hotel.',
        504,
      );
  }

  private async beforeDeadline<T>(pending: Promise<T>, deadline?: number): Promise<T> {
    if (deadline === undefined) return pending;
    this.assertDeadline(deadline);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        pending,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new DomainError(
                  'SUPPLIER_SEARCH_TIMEOUT',
                  'The search took too long. Please try a more specific destination or hotel.',
                  504,
                ),
              ),
            Math.max(0, deadline - Date.now()),
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private unknownDestination(): DomainError {
    return new DomainError(
      'INVALID_DESTINATION',
      'Choose an available country, city or hotel from search suggestions.',
      400,
    );
  }

  private ambiguousDestination(): DomainError {
    return new DomainError(
      'AMBIGUOUS_DESTINATION',
      'Several places or hotels match this name. Choose a specific search suggestion.',
      400,
    );
  }

  async getCityHotels(cityCode: string, hotelId?: string, deadline?: number): Promise<Hotel[]> {
    this.assertDeadline(deadline);
    const code = parseResponse(tboHotelCodeSchema, cityCode);
    const hotelCode =
      hotelId === undefined ? undefined : parseResponse(tboHotelCodeSchema, hotelId);
    if (!this.config.get('TBO_CATALOG_SYNC_ENABLED', { infer: true }))
      await this.syncCity(code, false, deadline);
    const hotels = await this.database.tboHotel.findMany({
      where: {
        scope: this.scope,
        ...hotelInCity(code),
        active: true,
        ...(hotelCode ? { id: hotelCode } : {}),
      },
      select: { content: true },
      orderBy: { id: 'asc' },
    });
    return hotels.map((row) => parseResponse(hotelSchema, row.content));
  }

  async syncCity(cityCode: string, force = false, deadline?: number): Promise<number> {
    this.assertDeadline(deadline);
    const code = parseResponse(tboHotelCodeSchema, cityCode);
    const existing = this.cityRefreshes.get(code);
    if (existing) return this.beforeDeadline(existing, deadline);
    const pending = this.refreshCity(code, force, deadline).finally(() => {
      if (this.cityRefreshes.get(code) === pending) this.cityRefreshes.delete(code);
    });
    this.cityRefreshes.set(code, pending);
    return this.beforeDeadline(pending, deadline);
  }

  private async refreshCity(code: string, force: boolean, deadline?: number): Promise<number> {
    let destination = await this.database.tboDestination.findUnique({
      where: { scope_id: { scope: this.scope, id: code } },
      include: { country: { select: { name: true } } },
    });
    if (!destination) {
      await this.syncDestinations(this.configuredCountries(), false, deadline);
      destination = await this.database.tboDestination.findUnique({
        where: { scope_id: { scope: this.scope, id: code } },
        include: { country: { select: { name: true } } },
      });
    }
    if (!destination?.active)
      throw new DomainError(
        'INVALID_DESTINATION',
        'Choose an available destination from search suggestions.',
        400,
      );
    if (!force && this.fresh(destination.hotelsRefreshedAt)) {
      return this.database.tboHotel.count({
        where: { scope: this.scope, ...hotelInCity(code), active: true },
      });
    }
    let hotels: Hotel[];
    let unnamedHotelIds: string[];
    try {
      const payload = parseResponse(
        tboCatalogResponseSchema,
        await this.client.read(
          'TBOHotelCodeList',
          { CityCode: code, IsDetailedResponse: 'true' },
          ...(deadline === undefined ? [] : [deadline]),
        ),
      );
      const catalog = mapCityCatalog(payload.Hotels, destination, true);
      hotels = catalog.hotels;
      unnamedHotelIds = catalog.unnamedHotelIds;
      let unverified = 0;
      for (const id of catalog.disputedHotelIds) {
        this.assertDeadline(deadline);
        try {
          const result = readMissingHotelName(id, await this.readScopedDetails(id, deadline));
          if (result.cityId === destination.id && result.countryCode === destination.countryCode) {
            if (result.hotel)
              hotels.push(
                hotelSchema.parse({
                  ...result.hotel,
                  city: destination.name,
                  countryCode: destination.countryCode,
                  source: 'live',
                }),
              );
            else unnamedHotelIds.push(id);
          } else unverified++;
        } catch (error: unknown) {
          if (!(error instanceof DomainError && error.code === 'INVALID_SUPPLIER_RESPONSE'))
            throw error;
          unverified++;
        }
      }
      if (unverified) {
        this.logger.warn({
          supplier: 'TBO',
          operation: 'catalog-city-unverified-locations',
          count: unverified,
        });
        if (!hotels.length && !unnamedHotelIds.length) throw invalidResponse();
      }
      if (catalog.unnamedHotelIds.length)
        this.logger.warn({
          supplier: 'TBO',
          operation: 'catalog-city-unnamed-hotels',
          count: catalog.unnamedHotelIds.length,
        });
    } catch (error: unknown) {
      if (
        !force &&
        destination.hotelsRefreshedAt &&
        error instanceof DomainError &&
        error.code === 'SUPPLIER_UNAVAILABLE'
      ) {
        this.warn('catalog-city-stale', error);
        return this.database.tboHotel.count({
          where: { scope: this.scope, ...hotelInCity(code), active: true },
        });
      }
      throw error;
    }
    const refreshedAt = new Date();
    let withheldNames = 0;
    // An individual city response can be partial. Only a verified, complete
    // account-wide sync run has authority to deactivate unseen hotels.
    await this.database.$transaction(
      async (tx) => {
        const conflicts = await saveCityHotels(
          tx,
          this.scope,
          destination,
          hotels,
          unnamedHotelIds,
          refreshedAt,
          null,
          true,
        );
        if (conflicts.length) {
          this.logger.warn({
            supplier: 'TBO',
            operation: 'catalog-city-existing-location-conflicts',
            count: conflicts.length,
          });
          if (conflicts.length === hotels.length + unnamedHotelIds.length) throw invalidResponse();
          const withheld = new Set(conflicts);
          withheldNames = hotels.filter((hotel) => withheld.has(hotel.id)).length;
        }
        await tx.tboDestination.update({
          where: { scope_id: { scope: this.scope, id: code } },
          data: { hotelsRefreshedAt: refreshedAt },
        });
      },
      { timeout: 60_000 },
    );
    return hotels.length - withheldNames;
  }

  async readScopedDetails(
    code: string,
    deadline?: number,
    options?: { retry?: false; roomTypes?: boolean },
  ): Promise<unknown> {
    const body = {
      Hotelcodes: code,
      Language: 'EN',
      ...(options?.roomTypes ? { IsRoomDetailRequired: true } : {}),
    };
    const args: [number?, { retry: false }?] =
      options?.retry === false
        ? [deadline, { retry: false }]
        : deadline === undefined
          ? []
          : [deadline];
    const payload = await this.client.read('HotelDetails', body, ...args);
    const named = tboNamedCountryDetailSchema.safeParse(payload);
    if (!named.success) return payload;
    const [detail] = named.data.HotelDetails;
    if (detail.HotelCode !== code) return payload;
    const city = await this.database.tboDestination.findUnique({
      where: { scope_id: { scope: this.scope, id: detail.CityId } },
      select: { country: { select: { name: true, code: true } } },
    });
    if (!city || city.country.name.trim().toUpperCase() !== detail.CountryCode.toUpperCase())
      return payload;
    return { ...named.data, HotelDetails: [{ ...detail, CountryCode: city.country.code }] };
  }

  async getHotelDetails(hotelId: string, includeRoomTypes = false): Promise<Hotel> {
    const code = parseResponse(tboHotelCodeSchema, hotelId);
    const row = await this.database.tboHotel.findUnique({
      where: { scope_id: { scope: this.scope, id: code } },
    });
    if (row?.active === false)
      throw new DomainError('HOTEL_NOT_AVAILABLE', 'This hotel is not available.', 404);
    // Room content is a detail-only opt-in. Previously saved catalogue rows contain
    // no evidence that the optional supplier room catalogue was fetched.
    const roomCacheKey = includeRoomTypes
      ? `tbo:hotel-rooms:v1:${this.scope}:${this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true })}:${code}`
      : undefined;
    if (roomCacheKey) {
      try {
        const cached = await this.redis.client.get(roomCacheKey);
        if (cached) {
          const hotel = parseResponse(hotelSchema, JSON.parse(cached) as unknown);
          if (hotel.id !== code || !hotel.roomTypes) throw invalidResponse();
          return hotel;
        }
      } catch (error: unknown) {
        this.warn('catalog-room-cache-read', error);
      }
    }
    if (
      row &&
      ((!roomCacheKey && this.fresh(row.detailsRefreshedAt)) ||
        !this.config.get('TBO_READS_ENABLED', { infer: true }))
    )
      return parseResponse(hotelSummarySchema, row.content);
    const refreshKey = roomCacheKey ?? code;
    const existing = this.detailRefreshes.get(refreshKey);
    if (existing) return existing;
    const pending = this.refreshDetails(code, roomCacheKey);
    this.detailRefreshes.set(refreshKey, pending);
    try {
      return await pending;
    } finally {
      this.detailRefreshes.delete(refreshKey);
    }
  }

  private async refreshDetails(code: string, roomCacheKey?: string): Promise<Hotel> {
    let payload: unknown;
    try {
      payload = await this.readScopedDetails(
        code,
        undefined,
        roomCacheKey ? { roomTypes: true } : undefined,
      );
    } catch (error: unknown) {
      if (error instanceof DomainError && error.code === 'SUPPLIER_UNAVAILABLE') {
        const saved = await this.database.tboHotel.findUnique({
          where: { scope_id: { scope: this.scope, id: code } },
          select: { active: true, content: true },
        });
        if (saved?.active) {
          this.warn('catalog-details-stale', error);
          return parseResponse(hotelSummarySchema, saved.content);
        }
      }
      throw error;
    }
    const unnamed = tboUnnamedDetailsResponseSchema.safeParse(payload);
    const details = unnamed.success ? undefined : parseResponse(tboDetailsResponseSchema, payload);
    const item = unnamed.success ? unnamed.data.HotelDetails[0] : details?.HotelDetails[0];
    if (!item) throw new DomainError('HOTEL_NOT_AVAILABLE', 'This hotel is not available.', 404);
    if ((details && details.HotelDetails.length !== 1) || item.HotelCode !== code)
      throw invalidResponse();
    const row = await this.database.tboHotel.findUnique({
      where: { scope_id: { scope: this.scope, id: code } },
    });
    if (row?.active === false)
      throw new DomainError('HOTEL_NOT_AVAILABLE', 'This hotel is not available.', 404);
    const existing = row ? parseResponse(hotelSummarySchema, row.content) : undefined;
    if (
      row &&
      item.CityId &&
      item.CityId !== row.destinationId &&
      !(await this.database.tboHotelDestination.count({
        where: { scope: this.scope, hotelId: code, destinationId: item.CityId, active: true },
      }))
    )
      throw invalidResponse();
    if (existing?.countryCode && item.CountryCode && item.CountryCode !== existing.countryCode)
      throw invalidResponse();
    const named = details?.HotelDetails[0];
    if (!named) {
      if (!existing) throw invalidResponse();
      return existing;
    }
    const hotel = hotelSchema.parse({
      ...mapHotelDetails(named, existing),
      ...(row && item.CityId && item.CityId !== row.destinationId && existing?.city
        ? { city: existing.city }
        : {}),
      source: 'live',
    });
    if (hotel.name.length > 500) throw invalidResponse();
    if (row) {
      await this.database.tboHotel.update({
        where: { scope_id: { scope: this.scope, id: code } },
        data: {
          name: hotel.name,
          searchText: catalogSearchText(hotel.name),
          content: contentJson(hotel),
          detailsRefreshedAt: new Date(),
        },
      });
    }
    // Direct detail URLs can resolve real hotels outside the configured catalogue.
    // Do not invent a destination relationship when the supplier does not provide one.
    if (!roomCacheKey) return hotel;
    const detail = { ...hotel, roomTypes: mapHotelRoomTypes(named) };
    try {
      await this.redis.client.set(
        roomCacheKey,
        JSON.stringify(detail),
        'EX',
        this.config.get('TBO_CATALOG_TTL_SECONDS', { infer: true }),
      );
    } catch (error: unknown) {
      this.warn('catalog-room-cache-write', error);
    }
    return detail;
  }

  async syncDestinations(
    countryCodes: string[],
    force = false,
    deadline?: number,
  ): Promise<{ countries: number; destinations: number }> {
    this.assertDeadline(deadline);
    const key = `${[...new Set(countryCodes)].sort().join(',')}:${force}`;
    const existing = this.destinationRefreshes.get(key);
    if (existing) return this.beforeDeadline(existing, deadline);
    const pending = this.refreshDestinations(countryCodes, force, deadline).finally(() => {
      if (this.destinationRefreshes.get(key) === pending) this.destinationRefreshes.delete(key);
    });
    this.destinationRefreshes.set(key, pending);
    return this.beforeDeadline(pending, deadline);
  }

  private async refreshDestinations(countryCodes: string[], force: boolean, deadline?: number) {
    if (
      countryCodes.length === 0 ||
      countryCodes.length > 300 ||
      countryCodes.some((code) => !/^[A-Z]{2}$/.test(code))
    ) {
      throw new DomainError(
        'INVALID_CATALOG_COUNTRIES',
        'Use ISO country codes for catalogue synchronization.',
        400,
      );
    }
    const selected = [...new Set(countryCodes)];
    const stored = await this.database.tboCountry.findMany({
      where: { scope: this.scope, active: true, code: { in: selected } },
    });
    if (
      !force &&
      this.fresh(this.countryDirectoryRefreshedAt) &&
      stored.length === selected.length &&
      stored.every((country) => this.fresh(country.destinationsRefreshedAt))
    )
      return {
        countries: selected.length,
        destinations: await this.database.tboDestination.count({
          where: { scope: this.scope, countryCode: { in: selected }, active: true },
        }),
      };
    let countries: { Code: string; Name: string }[];
    if (
      !force &&
      this.fresh(this.countryDirectoryRefreshedAt) &&
      stored.length === selected.length
    ) {
      countries = stored.map((country) => ({ Code: country.code, Name: country.name }));
    } else {
      const response = parseResponse(
        tboCountriesResponseSchema,
        await this.client.read('CountryList', {}, ...(deadline === undefined ? [] : [deadline])),
      );
      assertUnique(response.CountryList.map((country) => country.Code));
      // Import every country name cheaply; only requested countries need CityList calls.
      // Preserve destination refresh timestamps so worldwide discovery does not trigger
      // a worldwide city/hotel import on application startup.
      const directory = response.CountryList.map((country) => ({
        code: country.Code,
        name: country.Name,
      }));
      await this.database.$executeRaw`
      INSERT INTO "TboCountry" ("scope", "code", "name", "updatedAt")
      SELECT ${this.scope}, c.code, c.name, ${new Date()}
      FROM jsonb_to_recordset(${JSON.stringify(directory)}::jsonb) AS c(code text, name text)
      ON CONFLICT ("scope", "code") DO UPDATE SET "name" = EXCLUDED."name", "active" = true, "updatedAt" = EXCLUDED."updatedAt"
    `;
      this.countryDirectoryRefreshedAt = new Date();
      countries = response.CountryList.filter((country) => selected.includes(country.Code));
    }
    if (countries.length !== selected.length)
      throw new DomainError(
        'INVALID_CATALOG_COUNTRIES',
        'A configured country is unavailable from the supplier catalogue.',
        400,
      );
    let total = 0;
    // Sequential country refresh deliberately bounds supplier traffic independent of
    // the number of cities; hotel lists are loaded only by explicit warmup or search.
    for (const country of countries) {
      this.assertDeadline(deadline);
      const previous = stored.find((row) => row.code === country.Code);
      if (!force && previous && this.fresh(previous.destinationsRefreshedAt)) {
        total += await this.database.tboDestination.count({
          where: { scope: this.scope, countryCode: country.Code, active: true },
        });
        continue;
      }
      const cities = parseResponse(
        tboCitiesResponseSchema,
        await this.client.read(
          'CityList',
          { CountryCode: country.Code },
          ...(deadline === undefined ? [] : [deadline]),
        ),
      );
      assertUnique(cities.CityList.map((city) => city.Code));
      await this.database.$transaction(
        async (tx) => {
          await tx.tboCountry.upsert({
            where: { scope_code: { scope: this.scope, code: country.Code } },
            create: { scope: this.scope, code: country.Code, name: country.Name },
            update: { name: country.Name },
          });
          for (let offset = 0; offset < cities.CityList.length; offset += 500) {
            const batch = cities.CityList.slice(offset, offset + 500).map((city) => ({
              id: city.Code,
              name: city.Name,
              searchText: catalogSearchText(`${city.Name} ${country.Name} ${country.Code}`),
            }));
            const written = await tx.$executeRaw`
            INSERT INTO "TboDestination" ("scope", "id", "name", "countryCode", "searchText", "active", "updatedAt")
            SELECT ${this.scope}, c.id, c.name, ${country.Code}, c."searchText", true, ${new Date()}
            FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS c(id text, name text, "searchText" text)
            ON CONFLICT ("scope", "id") DO UPDATE SET
              "name" = EXCLUDED."name", "countryCode" = EXCLUDED."countryCode", "searchText" = EXCLUDED."searchText",
              "active" = true, "updatedAt" = EXCLUDED."updatedAt"
            WHERE "TboDestination"."countryCode" = EXCLUDED."countryCode"
          `;
            if (written !== batch.length) throw invalidResponse();
          }
          await tx.tboCountry.update({
            where: { scope_code: { scope: this.scope, code: country.Code } },
            data: { destinationsRefreshedAt: new Date() },
          });
        },
        { timeout: 60_000 },
      );
      total += cities.CityList.length;
    }
    return { countries: countries.length, destinations: total };
  }

  private fresh(value: Date | null | undefined): boolean {
    return (
      value != null &&
      value.getTime() >
        Date.now() - this.config.get('TBO_CATALOG_TTL_SECONDS', { infer: true }) * 1000
    );
  }

  private warn(operation: string, error: unknown): void {
    this.logger.warn({
      supplier: 'TBO',
      operation,
      code: error instanceof DomainError ? error.code : 'CATALOG_UNAVAILABLE',
    });
  }
}
