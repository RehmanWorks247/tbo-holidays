import {
  enquiryPageSchema,
  enquiryReplySchema,
  type HolidayPlan,
  holidayPlanSchema,
} from '@hotel/contracts';
import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import type { z } from 'zod';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { HolidayEnquiriesService } from './holiday-enquiries.service';

@Controller('users/me/holiday-enquiries')
export class HolidayEnquiriesController {
  constructor(private readonly enquiries: HolidayEnquiriesService) {}
  @Put()
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(holidayPlanSchema)) plan: HolidayPlan,
  ) {
    return this.enquiries.submit(user.id, plan);
  }
  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(enquiryPageSchema)) query: z.infer<typeof enquiryPageSchema>,
  ) {
    return this.enquiries.forCustomer(user.id, query.page);
  }
}

@Roles('ADMIN')
@Controller('admin/holiday-enquiries')
export class AdminHolidayEnquiriesController {
  constructor(private readonly enquiries: HolidayEnquiriesService) {}
  @Get()
  list(@Query(new ZodValidationPipe(enquiryPageSchema)) query: z.infer<typeof enquiryPageSchema>) {
    return this.enquiries.awaitingReply(query.page);
  }
  @Put(':id/reply')
  reply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(enquiryReplySchema)) input: z.infer<typeof enquiryReplySchema>,
  ) {
    return this.enquiries.answer(user.id, id, input.reply);
  }
}
