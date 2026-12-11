import type { CheckoutRequest } from '@hotel/contracts';
import { checkoutRequestSchema } from '@hotel/contracts';
import type { RawBodyRequest } from '@nestjs/common';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { PaymentsService } from './payments.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('flights/methods/:bookingId')
  flightMethods(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.payments.flightMethods(user.id, bookingId);
  }

  @Post('flights/checkout')
  flightCheckout(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(checkoutRequestSchema)) request: CheckoutRequest,
  ) {
    return this.payments.checkout(user.id, request, 'flight');
  }

  @Get('methods/:bookingId')
  methods(
    @CurrentUser() user: AuthenticatedUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
  ) {
    return this.payments.methods(user.id, bookingId);
  }

  @Post('checkout')
  checkout(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(checkoutRequestSchema)) request: CheckoutRequest,
  ) {
    return this.payments.checkout(user.id, request);
  }

  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @Post('webhooks/:provider')
  webhook(@Param('provider') provider: string, @Req() request: RawBodyRequest<Request>) {
    return this.payments.webhook(provider, request.rawBody, request.headers);
  }
}
