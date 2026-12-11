import { Module } from '@nestjs/common';

import { FlightsModule } from '../flights/flights.module';
import { PricingModule } from '../pricing/pricing.module';
import { TboModule } from '../tbo/tbo.module';
import { HolidayReviewController } from './holiday-review.controller';
import { HolidayReviewService } from './holiday-review.service';
import { SearchService } from './search.service';

@Module({
  imports: [PricingModule, TboModule, FlightsModule],
  controllers: [HolidayReviewController],
  providers: [SearchService, HolidayReviewService],
  exports: [SearchService],
})
export class SearchModule {}
