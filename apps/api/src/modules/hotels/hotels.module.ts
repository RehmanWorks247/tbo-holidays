import { Module } from '@nestjs/common';

import { SearchModule } from '../search/search.module';
import { TboModule } from '../tbo/tbo.module';
import { HotelsController } from './hotels.controller';
import { HotelsService } from './hotels.service';
import { PlacesController } from './places.controller';
import { PlacesService } from './places.service';

@Module({
  imports: [SearchModule, TboModule],
  controllers: [HotelsController,PlacesController],
  providers: [HotelsService,PlacesService],
  exports: [HotelsService, TboModule],
})
export class HotelsModule {}
