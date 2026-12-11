import { catalogSyncRetrySchema } from '@hotel/contracts';
import { Body, Controller, Get, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { TboCatalogSyncService } from './tbo-catalog-sync.service';

@Controller('admin/catalog-sync')
@Roles('ADMIN')
export class TboCatalogSyncController {
  constructor(private readonly sync: TboCatalogSyncService) {}

  @Get()
  status() {
    return this.sync.status();
  }

  @Post('retry')
  retry(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(catalogSyncRetrySchema)) _body: Record<string, never>,
  ) {
    return this.sync.retry(user.id);
  }
}
