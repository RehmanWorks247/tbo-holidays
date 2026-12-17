import {
  type CreateFlightBooking,
  createFlightBookingSchema,
  flightBookingListQuerySchema,
  type FlightCancellationRequest,
  flightCancellationRequestSchema,
  type FlightReviewRequest,
  flightReviewRequestSchema,
  type FlightSearchQuery,
  flightSearchQuerySchema,
  type FlightSearchRequest,
  flightSearchRequestSchema,
} from '@hotel/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { DomainError } from '../../common/errors/domain-error';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { FlightCancellationsService } from './flight-cancellations.service';
import { FlightsService } from './flights.service';

@Controller('flights')
export class FlightsController {
  constructor(
    private readonly flights: FlightsService,
    private readonly cancellations: FlightCancellationsService,
  ) {}
  @Public()
  @HttpCode(200)
  @Post('search')
  search(
    @Body(new ZodValidationPipe(flightSearchRequestSchema)) input: FlightSearchRequest,
    @Req() req: Request,
    @Query(new ZodValidationPipe(flightSearchQuerySchema)) query: FlightSearchQuery,
  ) {
    const ip = req.ip ?? req.socket.remoteAddress;
    if (!ip)
      throw new DomainError(
        'FLIGHT_SEARCH_UNAVAILABLE',
        'The flight search session could not be established.',
        503,
      );
    return this.flights.search(input, ip, query.searchSessionId);
  }
  @Post('recheck')
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(flightReviewRequestSchema)) input: FlightReviewRequest,
  ) {
    return this.flights.review(user.id, input.offerId, input.selections);
  }
  @Post('bookings')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createFlightBookingSchema)) input: CreateFlightBooking,
  ) {
    return this.flights.createBooking(user.id, input);
  }
  @Get('bookings')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(flightBookingListQuerySchema)) query: { page: number },
  ) {
    return this.flights.listBookings(user.id, query.page);
  }
  @Post('bookings/:id/cancel')
  async cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(flightCancellationRequestSchema)) input: FlightCancellationRequest,
  ) {
    await this.cancellations.request(user.id, id, input);
    return this.flights.getBooking(user.id, id);
  }
  @Delete('bookings/:id/cancel')
  async withdraw(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.cancellations.withdraw(user.id, id);
    return this.flights.getBooking(user.id, id);
  }
  @Get('bookings/:id/document')
  async document(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('type') type: string,
    @Res() response: Response,
  ) {
    if (type !== 'ticket' && type !== 'receipt')
      throw new DomainError('INVALID_DOCUMENT', 'Choose a flight ticket or receipt.', 400);
    const html = await this.flights.document(user.id, id, type);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="flight-${type}-${id}.html"`);
    response.send(html);
  }
  @Get('bookings/:id')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.flights.getBooking(user.id, id);
  }
}
