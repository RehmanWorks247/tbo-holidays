import { Module } from '@nestjs/common';

import { CustomersModule } from '../customers/customers.module';
import { TboModule } from '../tbo/tbo.module';
import { BookingCancellationService } from './booking-cancellation.service';
import { BookingFulfillmentService } from './booking-fulfillment.service';
import {
  AdminBookingRequestsController,
  BookingRequestsController,
} from './booking-requests.controller';
import { BookingRequestsService } from './booking-requests.service';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { CancellationAdminController } from './cancellation-admin.controller';

@Module({
  imports: [CustomersModule, TboModule],
  controllers: [
    BookingsController,
    CancellationAdminController,
    BookingRequestsController,
    AdminBookingRequestsController,
  ],
  providers: [
    BookingsService,
    BookingFulfillmentService,
    BookingCancellationService,
    BookingRequestsService,
  ],
  exports: [BookingsService, BookingFulfillmentService, BookingCancellationService],
})
export class BookingsModule {}
