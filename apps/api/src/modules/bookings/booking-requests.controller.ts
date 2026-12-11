import {
  type BookingRequestInput,
  bookingRequestInputSchema,
  type BookingRequestProduct,
  bookingRequestProductSchema,
  enquiryPageSchema,
  enquiryReplySchema,
} from '@hotel/contracts';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import type { z } from 'zod';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { BookingRequestsService } from './booking-requests.service';

@Controller('users/me/bookings/:product/:bookingId/requests')
export class BookingRequestsController {
  constructor(private readonly requests: BookingRequestsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('product', new ZodValidationPipe(bookingRequestProductSchema))
    product: BookingRequestProduct,
    @Param('bookingId', ParseUUIDPipe) id: string,
    @Query(new ZodValidationPipe(enquiryPageSchema)) query: z.infer<typeof enquiryPageSchema>,
  ) {
    return this.requests.forCustomer(user.id, product, id, query.page);
  }
  @Put()
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('product', new ZodValidationPipe(bookingRequestProductSchema))
    product: BookingRequestProduct,
    @Param('bookingId', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(bookingRequestInputSchema)) input: BookingRequestInput,
  ) {
    return this.requests.submit(user.id, product, id, input);
  }
}

@Controller('admin/booking-requests')
@Roles('ADMIN')
export class AdminBookingRequestsController {
  constructor(private readonly requests: BookingRequestsService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Query(new ZodValidationPipe(enquiryPageSchema)) query: z.infer<typeof enquiryPageSchema>) {
    return this.requests.queue(query.page);
  }
  @Put(':id/reply')
  reply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(enquiryReplySchema)) input: z.infer<typeof enquiryReplySchema>,
  ) {
    return this.requests.answer(user.id, id, input.reply);
  }
}
