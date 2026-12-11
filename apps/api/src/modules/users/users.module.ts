import { Module } from '@nestjs/common';

import { TboModule } from '../tbo/tbo.module';
import { FavoritesService } from './favorites.service';
import {
  AdminHolidayEnquiriesController,
  HolidayEnquiriesController,
} from './holiday-enquiries.controller';
import { HolidayEnquiriesService } from './holiday-enquiries.service';
import {
  AdminPackageDocumentsController,
  CustomerPackageDocumentsController,
} from './package-documents.controller';
import { PackageDocumentsService } from './package-documents.service';
import {
  AdminPackageOffersController,
  CustomerPackageOffersController,
} from './package-offers.controller';
import { PackageOffersService } from './package-offers.service';
import { SavedHolidaysController } from './saved-holidays.controller';
import { SavedHolidaysService } from './saved-holidays.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [TboModule],
  controllers: [
    UsersController,
    AdminPackageDocumentsController,
    CustomerPackageDocumentsController,
    HolidayEnquiriesController,
    AdminHolidayEnquiriesController,
    SavedHolidaysController,
    CustomerPackageOffersController,
    AdminPackageOffersController,
  ],
  providers: [
    UsersService,
    PackageDocumentsService,
    FavoritesService,
    HolidayEnquiriesService,
    SavedHolidaysService,
    PackageOffersService,
  ],
  exports: [UsersService],
})
export class UsersModule {}
