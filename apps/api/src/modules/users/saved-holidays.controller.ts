import {
  type FavoritesQuery,
  favoritesQuerySchema,
  type HolidayPlan,
  holidayPlanSchema,
} from '@hotel/contracts';
import { Body, Controller, Delete, Get, Header, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { SavedHolidaysService } from './saved-holidays.service';

@Controller('users/me/saved-holidays')
export class SavedHolidaysController {
  constructor(private readonly holidays: SavedHolidaysService) {}
  @Put()
  save(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(holidayPlanSchema)) plan: HolidayPlan,
  ) {
    return this.holidays.save(user.id, plan);
  }
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(favoritesQuerySchema)) query: FavoritesQuery,
  ) {
    return this.holidays.list(user.id, query);
  }
  @Delete(':id')
  remove(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.holidays.remove(user.id, id);
  }
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.holidays.get(user.id, id);
  }
}
