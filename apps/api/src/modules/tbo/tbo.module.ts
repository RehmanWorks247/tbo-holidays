import { Module } from '@nestjs/common';

import { FLIGHT_SUPPLIER } from '../flights/flight-supplier';
import { HOTEL_SUPPLIER } from '../hotels/hotel-supplier';
import { PricingModule } from '../pricing/pricing.module';
import { TboClient } from './tbo.client';
import { TboService } from './tbo.service';
import { TboAirClient } from './tbo-air.client';
import { TboAirService } from './tbo-air.service';
import { TboCatalogService } from './tbo-catalog.service';
import { TboCatalogSeoController } from './tbo-catalog-seo.controller';
import { TboCatalogSyncController } from './tbo-catalog-sync.controller';
import { TboCatalogSyncService } from './tbo-catalog-sync.service';

@Module({
  imports: [PricingModule],
  controllers: [TboCatalogSyncController, TboCatalogSeoController],
  providers: [
    TboClient,
    TboAirClient,
    TboAirService,
    { provide: FLIGHT_SUPPLIER, useExisting: TboAirService },
    TboCatalogService,
    TboCatalogSyncService,
    TboService,
    { provide: HOTEL_SUPPLIER, useExisting: TboService },
  ],
  exports: [FLIGHT_SUPPLIER, HOTEL_SUPPLIER, TboCatalogService, TboCatalogSyncService],
})
export class TboModule {}
