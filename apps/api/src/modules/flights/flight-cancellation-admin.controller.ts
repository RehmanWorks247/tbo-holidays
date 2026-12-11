import {
  type ConfirmFlightCancellation,
  confirmFlightCancellationSchema,
  type FlightCancellationQuoteRequest,
  flightCancellationQuoteRequestSchema,
} from '@hotel/contracts';
import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { FlightCancellationsService } from './flight-cancellations.service';

@Controller('admin/flights')
@Roles('ADMIN')
export class FlightCancellationAdminController {
  constructor(private readonly cancellations: FlightCancellationsService) {}
  @Post(':id/supplier-refund-quote')
  supplierRefundQuote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cancellations.supplierRefundQuote(actor.id, id);
  }

  @Post(':id/cancellation-quote')
  quote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(flightCancellationQuoteRequestSchema))
    input: FlightCancellationQuoteRequest,
  ) {
    return this.cancellations.quote(actor.id, id, input);
  }
  @Post(':id/cancellation-claim')
  claim(@CurrentUser() actor: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.cancellations.claim(actor.id, id);
  }
  @Post(':id/cancellation-confirm')
  confirm(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(confirmFlightCancellationSchema)) input: ConfirmFlightCancellation,
  ) {
    return this.cancellations.confirm(actor.id, id, input);
  }
}
