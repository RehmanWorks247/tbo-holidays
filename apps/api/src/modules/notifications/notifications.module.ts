import { Module } from '@nestjs/common';

import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { ResendEmailProvider } from './resend-email.provider';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, ResendEmailProvider],
  exports: [NotificationsService],
})
export class NotificationsModule {}
