import type { PlaceResolveRequest, PlaceSuggestionsQuery } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { TboCatalogService } from '../tbo/tbo-catalog.service';

const autocompleteSchema = z.object({
  suggestions: z
    .array(
      z.object({
        placePrediction: z
          .object({
            placeId: z.string(),
            types: z.array(z.string()).default([]),
            text: z.object({ text: z.string() }),
            structuredFormat: z
              .object({
                mainText: z.object({ text: z.string() }),
                secondaryText: z.object({ text: z.string() }).optional(),
              })
              .optional(),
          })
          .optional(),
      }),
    )
    .default([]),
});
const placeSchema = z.object({
  id: z.string(),
  displayName: z.object({ text: z.string() }),
  addressComponents: z
    .array(z.object({ longText: z.string(), shortText: z.string(), types: z.array(z.string()) }))
    .default([]),
  types: z.array(z.string()).default([]),
});

const lodgingTypes = new Set([
  'lodging',
  'hotel',
  'resort_hotel',
  'motel',
  'hostel',
  'extended_stay_hotel',
  'bed_and_breakfast',
  'guest_house',
  'inn',
]);
function placeKind(types: string[]): 'hotel' | 'country' | 'destination' | undefined {
  if (types.some((type) => lodgingTypes.has(type))) return 'hotel';
  if (types.includes('country')) return 'country';
  if (
    types.some(
      (type) =>
        ['locality', 'postal_town', 'sublocality'].includes(type) ||
        type.startsWith('administrative_area_level_'),
    )
  )
    return 'destination';
}

@Injectable()
export class PlacesService {
  constructor(
    private readonly config: ConfigService<Environment, true>,
    private readonly catalog: TboCatalogService,
  ) {}

  async suggestions(input: PlaceSuggestionsQuery) {
    if (!this.config.get('GOOGLE_PLACES_API_KEY', { infer: true }))
      return { enabled: false, items: [] };
    const payload = autocompleteSchema.safeParse(
      await this.request(
        'places:autocomplete',
        'POST',
        { input: input.query, sessionToken: input.sessionToken },
        'suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.types',
      ),
    );
    if (!payload.success) throw this.unavailable();
    return {
      enabled: true,
      items: payload.data.suggestions.flatMap((s) =>
        s.placePrediction
          ? [
              {
                placeId: s.placePrediction.placeId,
                label: s.placePrediction.text.text,
                name: s.placePrediction.structuredFormat?.mainText.text,
                kind: placeKind(s.placePrediction.types),
                secondaryText: s.placePrediction.structuredFormat?.secondaryText?.text ?? '',
              },
            ]
          : [],
      ),
    };
  }

  async resolve(input: PlaceResolveRequest) {
    const payload = placeSchema.safeParse(
      await this.request(
        `places/${encodeURIComponent(input.placeId)}?sessionToken=${encodeURIComponent(input.sessionToken)}`,
        'GET',
        undefined,
        'id,displayName,addressComponents,types',
      ),
    );
    if (!payload.success || payload.data.id !== input.placeId) throw this.unavailable();
    const place = payload.data;
    const country = place.addressComponents.find((c) => c.types.includes('country'))?.shortText;
    const city =
      place.addressComponents.find((c) => c.types.includes('locality'))?.longText ??
      place.addressComponents.find((c) => c.types.includes('postal_town'))?.longText;
    const kind = placeKind(place.types);
    const result = await this.catalog.getSuggestions({
      query: (kind === 'hotel' ? place.displayName.text : (city ?? place.displayName.text)).slice(
        0,
        80,
      ),
      limit: 12,
    });
    const match = result.suggestions.find(
      (s) =>
        (!country || s.countryCode === country) &&
        (kind === 'hotel'
          ? s.type === 'hotel' &&
            normalize(s.name) === normalize(place.displayName.text) &&
            (!city || normalize(s.destinationName) === normalize(city))
          : kind === 'country'
            ? s.type === 'country' && s.countryCode === country
            : s.type === 'destination' &&
              normalize(s.name) === normalize(city ?? place.displayName.text)),
    );
    if (
      !match &&
      input.allowEnquiry &&
      country &&
      /^[A-Z]{2}$/.test(country) &&
      city &&
      city.length <= 80
    ) {
      if (kind === 'hotel' && place.displayName.text.length <= 250)
        return {
          destination: city,
          cityName: city,
          countryCode: country,
          hotelName: place.displayName.text,
          label: place.displayName.text,
        };
      if (kind === 'destination')
        return {
          destination: city,
          cityName: city,
          countryCode: country,
          label: place.displayName.text,
        };
    }
    if (!match)
      throw new DomainError(
        'PLACE_NOT_AVAILABLE',
        'This location is not yet available in our hotel catalogue. Try a nearby city or our hotel suggestions.',
        404,
      );
    return {
      destination: match.destinationId,
      countryCode: match.countryCode,
      ...(match.type === 'hotel' ? { hotelId: match.id, cityName: match.destinationName } : {}),
      label: match.name,
    };
  }

  private async request(
    path: string,
    method: 'GET' | 'POST',
    body: Record<string, unknown> | undefined,
    fields: string,
  ): Promise<unknown> {
    const key = this.config.get('GOOGLE_PLACES_API_KEY', { infer: true });
    if (!key)
      throw new DomainError(
        'PLACES_NOT_CONFIGURED',
        'Location search is currently unavailable.',
        503,
      );
    try {
      const response = await fetch(`https://places.googleapis.com/v1/${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': fields,
          'Content-Type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) throw this.unavailable();
      return (await response.json()) as unknown;
    } catch {
      throw this.unavailable();
    }
  }
  private unavailable() {
    return new DomainError(
      'PLACES_UNAVAILABLE',
      'Location search is temporarily unavailable. Use our hotel suggestions.',
      503,
    );
  }
}
function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().trim();
}
