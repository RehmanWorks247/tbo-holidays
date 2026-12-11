import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../config/environment';
import { TboCatalogService } from '../tbo/tbo-catalog.service';
import { PlacesService } from './places.service';

const sessionToken = 'synthetic-session';
function setup(key?: string) {
  const catalog = Object.create(TboCatalogService.prototype) as TboCatalogService;
  const suggestions = vi.spyOn(catalog, 'getSuggestions');
  return {
    service: new PlacesService(
      new ConfigService<Environment, true>({ GOOGLE_PLACES_API_KEY: key }),
      catalog,
    ),
    suggestions,
  };
}
afterEach(() => vi.unstubAllGlobals());
describe('Google destination search boundary', () => {
  it('keeps the database search usable without a Google key', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(await setup().service.suggestions({ query: 'London', sessionToken })).toEqual({
      enabled: false,
      items: [],
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('classifies predictions using provider types and preserves the structured names', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            suggestions: [
              {
                placePrediction: {
                  placeId: 'h',
                  types: ['lodging'],
                  text: { text: 'Grand Hotel, London' },
                  structuredFormat: {
                    mainText: { text: 'Grand Hotel' },
                    secondaryText: { text: 'London' },
                  },
                },
              },
              {
                placePrediction: {
                  placeId: 'c',
                  types: ['locality'],
                  text: { text: 'London, UK' },
                },
              },
              {
                placePrediction: {
                  placeId: 'a',
                  types: ['airport'],
                  text: { text: 'Heathrow Airport' },
                },
              },
            ],
          }),
        ),
      );
    vi.stubGlobal('fetch', fetcher);
    const result = await setup('synthetic-key').service.suggestions({
      query: 'London',
      sessionToken,
    });
    expect(result.items).toMatchObject([
      { placeId: 'h', kind: 'hotel', name: 'Grand Hotel', secondaryText: 'London' },
      { placeId: 'c', kind: 'destination' },
      { placeId: 'a', kind: undefined },
    ]);
    expect(fetcher.mock.calls[0]?.[1].headers['X-Goog-FieldMask']).toContain(
      'suggestions.placePrediction.types',
    );
  });
  it('can return an explicitly requested property preference without inventing a catalogue ID', async () => {
    const { service, suggestions } = setup('synthetic-key');
    suggestions.mockResolvedValue({ source: 'live', suggestions: [] });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: 'p',
              types: ['hotel'],
              displayName: { text: 'City Hotel' },
              addressComponents: [
                { types: ['country'], longText: 'United Kingdom', shortText: 'GB' },
                { types: ['postal_town'], longText: 'Oxford', shortText: 'Oxford' },
              ],
            }),
          ),
      ),
    );
    await expect(service.resolve({ placeId: 'p', sessionToken })).rejects.toMatchObject({
      code: 'PLACE_NOT_AVAILABLE',
    });
    await expect(
      service.resolve({ placeId: 'p', sessionToken, allowEnquiry: true }),
    ).resolves.toEqual({
      destination: 'Oxford',
      cityName: 'Oxford',
      hotelName: 'City Hotel',
      countryCode: 'GB',
      label: 'City Hotel',
    });
  });
  it('resolves only the matching country and exact catalogue destination', async () => {
    const { service, suggestions } = setup('synthetic-key');
    suggestions.mockResolvedValue({
      source: 'live',
      suggestions: [
        {
          id: '1',
          type: 'destination',
          name: 'London',
          destinationName: 'London',
          destinationId: '1',
          countryCode: 'CA',
        },
        {
          id: '2',
          type: 'destination',
          name: 'London',
          destinationName: 'London',
          destinationId: '2',
          countryCode: 'GB',
        },
      ],
    });
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'place-1',
          displayName: { text: 'London' },
          types: ['locality'],
          addressComponents: [
            { longText: 'United Kingdom', shortText: 'GB', types: ['country'] },
            { longText: 'London', shortText: 'London', types: ['locality'] },
          ],
        }),
      ),
    );
    vi.stubGlobal('fetch', fetcher);
    expect(await service.resolve({ placeId: 'place-1', sessionToken })).toEqual({
      destination: '2',
      countryCode: 'GB',
      label: 'London',
    });
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({
      redirect: 'error',
      headers: { 'X-Goog-Api-Key': 'synthetic-key' },
    });
  });
  it('does not invent inventory or expose upstream errors', async () => {
    const { service } = setup('synthetic-key');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private provider details')));
    await expect(service.resolve({ placeId: 'place-1', sessionToken })).rejects.toMatchObject({
      code: 'PLACES_UNAVAILABLE',
      message: 'Location search is temporarily unavailable. Use our hotel suggestions.',
    });
  });
});
