import { Module } from '@nestjs/common';

import { BookingsModule } from '../modules/bookings/bookings.module';
import { FlightsModule } from '../modules/flights/flights.module';
import { NotificationsModule } from '../modules/notifications/notifications.module';
import { PaymentsModule } from '../modules/payments/payments.module';
import { JobsService } from './jobs.service';

@Module({
  imports: [BookingsModule, FlightsModule, NotificationsModule, PaymentsModule],
  providers: [JobsService],
})
export class JobsModule {}
