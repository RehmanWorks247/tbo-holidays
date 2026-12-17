import {
  type EmailDeal,
  emailDealSchema,
  type EmailPreferences,
  emailPreferencesSchema,
  unsubscribeSchema,
} from '@hotel/contracts';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Put,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { EmailPreferencesService } from './email-preferences.service';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly preferences: EmailPreferencesService,
  ) {}

  @Get('preferences')
  @Header('Cache-Control', 'private, no-store')
  get(@CurrentUser() user: AuthenticatedUser) {
    return this.preferences.get(user);
  }

  @Put('preferences')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(emailPreferencesSchema)) body: EmailPreferences,
  ) {
    return this.preferences.update(user, body);
  }

  @Roles('ADMIN')
  @Post('deals')
  deal(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(emailDealSchema)) body: EmailDeal,
  ) {
    return this.preferences.queueDeal(user.id, body);
  }

  @Public()
  @HttpCode(200)
  @Post('unsubscribe')
  unsubscribe(@Body(new ZodValidationPipe(unsubscribeSchema)) body: { token: string }) {
    return this.preferences.unsubscribe(body.token);
  }

  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @Post('webhooks/resend')
  webhook(@Req() request: RawBodyRequest<Request>) {
    return this.notifications.webhook(request.rawBody, request.headers);
  }
}
