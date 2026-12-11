import {
  adminPackageOfferQuerySchema,
  enquiryPageSchema,
  type PackageOfferOutcome,
  packageOfferOutcomeSchema,
  type PackageOfferQuote,
  packageOfferQuoteSchema,
  type PackageOfferRequest,
  packageOfferRequestSchema,
} from '@hotel/contracts';
import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Put, Query } from '@nestjs/common';
import type { z } from 'zod';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { PackageOffersService } from './package-offers.service';

@Controller('users/me/package-offers')
export class CustomerPackageOffersController {
  constructor(private readonly offers: PackageOffersService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(enquiryPageSchema)) query: z.infer<typeof enquiryPageSchema>,
  ) {
    return this.offers.customerList(user.id, query.page);
  }
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.offers.customerOffer(user.id, id);
  }
  @Put(':id/request')
  request(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(packageOfferRequestSchema)) input: PackageOfferRequest,
  ) {
    return this.offers.request(user.id, id, input);
  }
}

@Roles('ADMIN')
@Controller('admin/package-offers')
export class AdminPackageOffersController {
  constructor(private readonly offers: PackageOffersService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @Query(new ZodValidationPipe(adminPackageOfferQuerySchema))
    query: z.infer<typeof adminPackageOfferQuerySchema>,
  ) {
    return this.offers.adminList(query.page, query.view);
  }
  @Put(':enquiryId/quote')
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('enquiryId', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(packageOfferQuoteSchema)) input: PackageOfferQuote,
  ) {
    return this.offers.publish(user.id, id, input);
  }
  @Get(':id/contact')
  @Header('Cache-Control', 'private, no-store')
  contact(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.offers.bookingContact(user.id, id);
  }
  @Put(':id/outcome')
  outcome(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(packageOfferOutcomeSchema)) input: PackageOfferOutcome,
  ) {
    return this.offers.outcome(user.id, id, input);
  }
}
