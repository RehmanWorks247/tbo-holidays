import { adminSettlementPageSchema } from '@hotel/contracts';
import { Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { AdminService } from './admin.service';
import { OperationsService } from './operations.service';

@Controller('admin')
@Roles('ADMIN')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly operations: OperationsService,
  ) {}
  @Get('operations')
  overview(
    @CurrentUser() user: AuthenticatedUser,
    @Query('settlementPage', new ZodValidationPipe(adminSettlementPageSchema)) page: number,
    @Query('emailPage', new ZodValidationPipe(adminSettlementPageSchema)) emailPage: number,
  ) {
    return this.operations.overview(page, user.id, emailPage);
  }
  @Post('operations/:id/retry') retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.operations.retry(user.id, id);
  }

  @Get('bookings')
  bookings() {
    return this.admin.listBookings();
  }
}
