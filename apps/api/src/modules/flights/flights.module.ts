import { Module } from '@nestjs/common';

import { PricingModule } from '../pricing/pricing.module';
import { TboModule } from '../tbo/tbo.module';
import { FlightCancellationAdminController } from './flight-cancellation-admin.controller';
import { FlightCancellationsService } from './flight-cancellations.service';
import { FlightFulfillmentService } from './flight-fulfillment.service';
import { FlightsController } from './flights.controller';
import { FlightsService } from './flights.service';

@Module({
  imports: [PricingModule, TboModule],
  controllers: [FlightsController, FlightCancellationAdminController],
  providers: [FlightsService, FlightCancellationsService, FlightFulfillmentService],
  exports: [FlightsService, FlightFulfillmentService, FlightCancellationsService],
})
export class FlightsModule {}
