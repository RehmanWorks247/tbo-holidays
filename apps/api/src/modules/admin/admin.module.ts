import { Module } from '@nestjs/common';

import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { OperationsService } from './operations.service';

@Module({ controllers: [AdminController], providers: [AdminService,OperationsService] })
export class AdminModule {}
