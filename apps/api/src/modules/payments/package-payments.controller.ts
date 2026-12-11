import {
  type CheckoutRequest,
  checkoutRequestSchema,
  type PackageRefundApproval,
  packageRefundApprovalSchema,
} from '@hotel/contracts';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { PackagePaymentsService } from './package-payments.service';
import { PaymentsService } from './payments.service';

@Controller('payments/packages')
export class PackagePaymentsController {
  constructor(
    private readonly packages: PackagePaymentsService,
    private readonly payments: PaymentsService,
  ) {}
  @Get('methods/:id')
  @Header('Cache-Control', 'private, no-store')
  methods(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.packages.methods(user.id, id);
  }
  @Post('checkout')
  checkout(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(checkoutRequestSchema)) input: CheckoutRequest,
  ) {
    return this.payments.checkout(user.id, input, 'package');
  }
  @Get(':id/status')
  @Header('Cache-Control', 'private, no-store')
  status(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.packages.status(id, user.id);
  }
}

@Controller('admin/package-offers')
@Roles('ADMIN')
export class AdminPackagePaymentsController {
  constructor(private readonly packages: PackagePaymentsService) {}
  @Get(':id/payment')
  @Header('Cache-Control', 'private, no-store')
  status(@Param('id', ParseUUIDPipe) id: string) {
    return this.packages.status(id);
  }
  @Put(':id/refund')
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(packageRefundApprovalSchema)) input: PackageRefundApproval,
  ) {
    return this.packages.approveRefund(user.id, id, input);
  }
}
