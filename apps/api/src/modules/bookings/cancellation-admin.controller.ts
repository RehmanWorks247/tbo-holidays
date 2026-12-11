import { type CancellationQuoteRequest,cancellationQuoteRequestSchema } from '@hotel/contracts';
import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { BookingCancellationService } from './booking-cancellation.service';
@Controller('admin/bookings')
@Roles('ADMIN')
export class CancellationAdminController {
  constructor(private readonly cancellations: BookingCancellationService) {}
  @Post(':id/cancellation-quote') quote(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cancellationQuoteRequestSchema)) body: CancellationQuoteRequest,
  ) {
    return this.cancellations.quote(user.id, id, body);
  }
}
