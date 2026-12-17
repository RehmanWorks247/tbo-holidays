import {
  type HotelCatalogMapQuery,
  type HotelCatalogQuery,
  type HotelSearchSuggestionsResponse,
  type HotelSuggestionsQuery,
} from '@hotel/contracts';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { TboCatalogService } from '../tbo/tbo-catalog.service';
import { HOTEL_SUPPLIER, type HotelSupplier } from './hotel-supplier';
import { MockHotelSupplier } from './mock-hotel.supplier';

@Injectable()
export class HotelsService {
  constructor(
    @Inject(HOTEL_SUPPLIER) private readonly supplier: HotelSupplier,
    @Optional() private readonly catalog?: TboCatalogService,
    @Optional() private readonly config?: ConfigService<Environment, true>,
  ) {}

  async getDestinations() {
    if (this.supplier instanceof MockHotelSupplier) return this.supplier.getDestinations();
    const result = await this.requireCatalog().getDestinations();
    return {
      ...result,
      googlePlacesEnabled: Boolean(this.config?.get('GOOGLE_PLACES_API_KEY', { infer: true })),
    };
  }

  getSuggestions(query: HotelSuggestionsQuery): Promise<HotelSearchSuggestionsResponse> {
    return this.supplier instanceof MockHotelSupplier
      ? this.supplier.getSuggestions(query)
      : this.requireCatalog().getSuggestions(query);
  }

  private requireCatalog(): TboCatalogService {
    if (!this.catalog)
      throw new DomainError(
        'SUPPLIER_NOT_CONFIGURED',
        'Hotel discovery is unavailable until the supplier catalogue is configured.',
        503,
      );
    return this.catalog;
  }

  browseHotels(query: HotelCatalogQuery) {
    return this.requireCatalog().browseHotels(query);
  }

  browseMap(query: HotelCatalogMapQuery) {
    return this.requireCatalog().browseMap(query);
  }

  getHotelDetails(hotelId: string) {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(hotelId)) {
      throw new DomainError('INVALID_HOTEL_ID', 'The hotel identifier is invalid.', 400);
    }
    return this.supplier.getHotelDetails(hotelId);
  }
}
