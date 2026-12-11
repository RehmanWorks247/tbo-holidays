import type {
  BookingListQuery,
  CancellationRequest,
  CreateBookingRequest,
  UpdateBookingGuestsRequest,
} from '@hotel/contracts';
import {
  bookingListQuerySchema,
  cancellationRequestSchema,
  createBookingRequestSchema,
  updateBookingGuestsRequestSchema,
} from '@hotel/contracts';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { DomainError } from '../../common/errors/domain-error';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { bookingDocument } from './booking-documents';
import { BookingsService } from './bookings.service';

@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createBookingRequestSchema)) request: CreateBookingRequest,
  ) {
    return this.bookings.createIntent(user.id, request);
  }

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(bookingListQuerySchema)) query: BookingListQuery,
  ) {
    return this.bookings.list(user.id, query);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.get(user.id, id);
  }

  @Get(':id/document')
  async document(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('type') type: string,
    @Res() response: Response,
  ) {
    if (type !== 'receipt' && type !== 'voucher')
      throw new DomainError('INVALID_DOCUMENT', 'Choose a receipt or voucher.', 400);
    const booking = await this.bookings.get(user.id, id);
    if (type === 'voucher' && booking.bookingStatus !== 'BOOKING_CONFIRMED')
      throw new DomainError('VOUCHER_PENDING', 'Your hotel confirmation is still pending.', 409);
    if (
      type === 'receipt' &&
      !['PAYMENT_SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'].includes(booking.paymentStatus)
    )
      throw new DomainError('RECEIPT_PENDING', 'Payment has not been confirmed.', 409);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${type}-${id}.html"`);
    response.send(bookingDocument(booking, type));
  }

  @Patch(':id/guests')
  updateGuests(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateBookingGuestsRequestSchema))
    request: UpdateBookingGuestsRequest,
  ) {
    return this.bookings.updateGuests(user.id, id, request);
  }

  @Post(':id/cancel')
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cancellationRequestSchema)) body: CancellationRequest,
  ) {
    return this.bookings.cancel(user.id, id, body);
  }
}
