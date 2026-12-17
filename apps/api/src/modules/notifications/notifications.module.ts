import { Module } from '@nestjs/common';

import { EmailPreferencesService } from './email-preferences.service';
import { LifecycleEmailService } from './lifecycle-email.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { ResendEmailProvider } from './resend-email.provider';

@Module({
  controllers: [NotificationsController],
  providers: [
    EmailPreferencesService,
    LifecycleEmailService,
    NotificationsService,
    ResendEmailProvider,
  ],
  exports: [LifecycleEmailService, NotificationsService],
})
export class NotificationsModule {}
