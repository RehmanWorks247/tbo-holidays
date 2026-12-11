import {
  type HolidayEstimateRequest,
  holidayEstimateRequestSchema,
  type HolidayReviewRequest,
  holidayReviewRequestSchema,
} from '@hotel/contracts';
import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { HolidayReviewService } from './holiday-review.service';

@Controller('holidays')
export class HolidayReviewController {
  constructor(private readonly holidays: HolidayReviewService) {}

  @Public()
  @Post('estimate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  estimate(
    @Body(new ZodValidationPipe(holidayEstimateRequestSchema)) input: HolidayEstimateRequest,
  ) {
    return this.holidays.estimate(input);
  }

  @Post('review')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(holidayReviewRequestSchema)) input: HolidayReviewRequest,
  ) {
    return this.holidays.review(user.id, input);
  }
}
