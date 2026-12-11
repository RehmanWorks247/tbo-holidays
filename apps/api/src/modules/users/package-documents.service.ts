import { createHash } from 'node:crypto';

import {
  packageDocumentMaxBytes,
  packageDocumentSchema,
  type packageDocumentUploadSchema,
} from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';

import { DomainError } from '../../common/errors/domain-error';
import { DatabaseService } from '../../database/database.service';

const metadata = { id: true, createdAt: true, title: true, kind: true } as const;
type Upload = z.infer<typeof packageDocumentUploadSchema>;
type PdfFile = { buffer: Buffer; mimetype: string };

function missing() {
  return new DomainError('PACKAGE_DOCUMENT_NOT_FOUND', 'Package document not found.', 404);
}

@Injectable()
export class PackageDocumentsService {
  constructor(private readonly db: DatabaseService) {}
  async list(offerId: string, userId?: string) {
    const offer = await this.db.tboPackageOffer.findFirst({
      where: { id: offerId, status: 'confirmed', ...(userId ? { enquiry: { userId } } : {}) },
      select: {
        documents: {
          where: { withdrawnAt: null },
          select: metadata,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!offer) throw missing();
    return offer.documents.map((row) =>
      packageDocumentSchema.parse({ ...row, createdAt: row.createdAt.toISOString() }),
    );
  }
  async download(offerId: string, id: string, userId: string) {
    const row = await this.db.packageDocument.findFirst({
      where: {
        id,
        packageOfferId: offerId,
        withdrawnAt: null,
        packageOffer: { status: 'confirmed', enquiry: { userId } },
      },
      select: { content: true },
    });
    if (!row) throw missing();
    return Buffer.from(row.content);
  }
  async publish(actor: string, offerId: string, data: Upload, file: PdfFile | undefined) {
    if (
      !file ||
      file.mimetype !== 'application/pdf' ||
      file.buffer.length < 16 ||
      file.buffer.length > packageDocumentMaxBytes ||
      file.buffer.toString('ascii', 0, 5) !== '%PDF-' ||
      !file.buffer.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')
    )
      throw new DomainError('INVALID_PACKAGE_PDF', 'Upload a complete PDF of up to 5 MB.', 422);
    const digest = createHash('sha256').update(file.buffer).digest('hex');
    return this.db.$transaction(async (tx) => {
      const [offer] = await tx.$queryRaw<
        { includesFlights: boolean }[]
      >`SELECT "includesFlights" FROM "TboPackageOffer" WHERE id = ${offerId}::uuid AND status = 'confirmed' FOR UPDATE`;
      if (!offer) throw missing();
      if (data.kind === 'flight-ticket' && !offer.includesFlights)
        throw new DomainError('PACKAGE_FLIGHTS_EXCLUDED', 'This package excludes flights.', 409);
      const existing = await tx.packageDocument.findUnique({
        where: { packageOfferId_digest: { packageOfferId: offerId, digest } },
        select: { ...metadata, withdrawnAt: true },
      });
      if (
        existing &&
        (existing.withdrawnAt || existing.kind !== data.kind || existing.title !== data.title)
      )
        throw new DomainError(
          'PACKAGE_DOCUMENT_CONFLICT',
          'This document was already issued or withdrawn.',
          409,
        );
      if (existing)
        return packageDocumentSchema.parse({
          id: existing.id,
          kind: existing.kind,
          title: existing.title,
          createdAt: existing.createdAt.toISOString(),
        });
      if (
        (await tx.packageDocument.count({
          where: { packageOfferId: offerId, withdrawnAt: null },
        })) >= 40
      )
        throw new DomainError(
          'PACKAGE_DOCUMENT_LIMIT',
          'Withdraw replaced documents before adding more.',
          409,
        );
      const row = await tx.packageDocument.create({
        data: {
          packageOfferId: offerId,
          title: data.title,
          kind: data.kind,
          digest,
          content: new Uint8Array(file.buffer),
        },
        select: metadata,
      });
      await tx.auditLog.create({
        data: {
          userId: actor,
          action: 'PACKAGE_DOCUMENT_PUBLISHED',
          metadata: { offerId, documentId: row.id },
        },
      });
      await tx.outboxEvent.create({
        data: {
          kind: 'PACKAGE_DOCUMENT_EMAIL',
          aggregateId: row.id,
          dedupeKey: 'package-document:' + row.id,
        },
      });
      return packageDocumentSchema.parse({ ...row, createdAt: row.createdAt.toISOString() });
    });
  }
  async withdraw(actor: string, offerId: string, id: string) {
    return this.db.$transaction(async (tx) => {
      const updated = await tx.packageDocument.updateMany({
        where: { id, packageOfferId: offerId, withdrawnAt: null },
        data: { withdrawnAt: new Date() },
      });
      if (updated.count)
        await tx.auditLog.create({
          data: {
            userId: actor,
            action: 'PACKAGE_DOCUMENT_WITHDRAWN',
            metadata: { offerId, documentId: id },
          },
        });
      else if (!(await tx.packageDocument.count({ where: { id, packageOfferId: offerId } })))
        throw missing();
      return { withdrawn: true };
    });
  }
}
