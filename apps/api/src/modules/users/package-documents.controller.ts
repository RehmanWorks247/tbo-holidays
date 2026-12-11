import { packageDocumentMaxBytes, packageDocumentUploadSchema } from '@hotel/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { z } from 'zod';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import { PackageDocumentsService } from './package-documents.service';

@Controller('users/me/package-offers/:offerId/documents')
export class CustomerPackageDocumentsController {
  constructor(private readonly documents: PackageDocumentsService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: AuthenticatedUser, @Param('offerId', ParseUUIDPipe) offerId: string) {
    return this.documents.list(offerId, user.id);
  }
  @Get(':id')
  async download(
    @CurrentUser() user: AuthenticatedUser,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const pdf = await this.documents.download(offerId, id, user.id);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'attachment; filename="travel-document-' + id + '.pdf"');
    res.send(pdf);
  }
}

@Roles('ADMIN')
@Controller('admin/package-offers/:offerId/documents')
export class AdminPackageDocumentsController {
  constructor(private readonly documents: PackageDocumentsService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Param('offerId', ParseUUIDPipe) offerId: string) {
    return this.documents.list(offerId);
  }
  @Post()
  @UseInterceptors(
    FileInterceptor('document', {
      limits: { fileSize: packageDocumentMaxBytes, files: 1, fields: 3, parts: 5, fieldSize: 512 },
    }),
  )
  publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Body(new ZodValidationPipe(packageDocumentUploadSchema))
    body: z.infer<typeof packageDocumentUploadSchema>,
    @UploadedFile() file: { buffer: Buffer; mimetype: string } | undefined,
  ) {
    return this.documents.publish(user.id, offerId, body, file);
  }
  @Delete(':id')
  withdraw(
    @CurrentUser() user: AuthenticatedUser,
    @Param('offerId', ParseUUIDPipe) offerId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.documents.withdraw(user.id, offerId, id);
  }
}
