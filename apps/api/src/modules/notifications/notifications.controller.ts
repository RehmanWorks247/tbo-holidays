import { Controller, HttpCode, Post, type RawBodyRequest,Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';

import { Public } from '../../common/decorators/public.decorator';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @Post('webhooks/resend')
  webhook(@Req() request: RawBodyRequest<Request>) {
    return this.notifications.webhook(request.rawBody, request.headers);
  }
}
