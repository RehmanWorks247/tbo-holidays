import { createHash } from 'node:crypto';

import {
  adminPackageOfferSchema,
  enquiryPageSize,
  holidayPlanSchema,
  type PackageOfferOutcome,
  type PackageOfferQuote,
  packageOfferQuoteSchema,
  type PackageOfferRequest,
  packageOfferSchema,
} from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type TboPackageOffer } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { scheduleReminder } from '../notifications/email-schedule';
import { assertMinorAmount } from '../pricing/currency.service';
import { presentEnquiry } from './holiday-enquiries.service';

function publicOffer(row: TboPackageOffer) {
  return packageOfferSchema.parse({
    id: row.id,
    enquiryId: row.enquiryId,
    version: row.version,
    status: row.status,
    currency: row.currency,
    totalAmount: row.totalAmount,
    supplierEnvironment: row.supplierEnvironment,
    includesFlights: row.includesFlights,
    inclusions: row.inclusions,
    exclusions: row.exclusions,
    cancellationTerms: row.cancellationTerms,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    requestedAt: row.requestedAt?.toISOString(),
    completedAt: row.completedAt?.toISOString(),
    unavailableReason: row.unavailableReason ?? undefined,
    customerReference: row.customerReference ?? undefined,
  });
}

function adminOffer(row: TboPackageOffer) {
  return adminPackageOfferSchema.parse({
    ...publicOffer(row),
    supplierReference: row.supplierReference,
    netAmount: row.netAmount,
    markupAmount: row.markupAmount,
    confirmationReference: row.confirmationReference ?? undefined,
  });
}

function conflict() {
  return new DomainError(
    'PACKAGE_OFFER_CHANGED',
    'The package offer changed. Refresh its details.',
    409,
  );
}

function audit(tx: Prisma.TransactionClient, userId: string, action: string, row: TboPackageOffer) {
  return tx.auditLog.create({
    data: {
      userId,
      action,
      metadata: { offerId: row.id, enquiryId: row.enquiryId, version: row.version },
    },
  });
}

// Lock the enquiry (also used when publishing a new version), then reread the offer.
async function lockedOffer(tx: Prisma.TransactionClient, id: string, owner?: string) {
  const ownerFilter = owner ? Prisma.sql`AND e."userId" = ${owner}::uuid` : Prisma.empty;
  const found = await tx.$queryRaw<{ id: string }[]>`
    SELECT e.id FROM "HolidayEnquiry" e JOIN "TboPackageOffer" o ON o."enquiryId" = e.id
    WHERE o.id = ${id}::uuid ${ownerFilter} FOR UPDATE OF e`;
  if (!found.length)
    throw new DomainError('PACKAGE_OFFER_NOT_FOUND', 'Package offer not found.', 404);
  return tx.tboPackageOffer.findUniqueOrThrow({ where: { id } });
}

@Injectable()
export class PackageOffersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  private async enquiries(where: Prisma.HolidayEnquiryWhereInput, page: number) {
    const [rows, total] = await this.db.$transaction([
      this.db.holidayEnquiry.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * enquiryPageSize,
        take: enquiryPageSize,
        include: { packageOffers: { orderBy: { version: 'desc' }, take: 1 } },
      }),
      this.db.holidayEnquiry.count({ where }),
    ]);
    return { rows, total, page };
  }

  async customerList(userId: string, page: number) {
    const { rows, total } = await this.enquiries({ userId }, page);
    return {
      items: rows.map((row) => ({
        enquiry: presentEnquiry(row),
        offer: row.packageOffers[0] ? publicOffer(row.packageOffers[0]) : null,
      })),
      total,
      page,
    };
  }

  async adminList(page: number, view: 'all' | 'requested') {
    const where = view === 'requested' ? { packageOffers: { some: { status: 'requested' } } } : {};
    const { rows, total } = await this.enquiries(where, page);
    return {
      items: rows.map((row) => ({
        enquiry: presentEnquiry(row),
        offer: row.packageOffers[0] ? adminOffer(row.packageOffers[0]) : null,
      })),
      total,
      page,
    };
  }

  async customerOffer(userId: string, id: string) {
    const row = await this.db.tboPackageOffer.findFirst({
      where: { id, enquiry: { userId } },
      include: { enquiry: true },
    });
    if (!row) throw new DomainError('PACKAGE_OFFER_NOT_FOUND', 'Package offer not found.', 404);
    return { enquiry: presentEnquiry(row.enquiry), offer: publicOffer(row) };
  }

  async bookingContact(actorId: string, id: string) {
    return this.db.$transaction(async (tx) => {
      const row = await tx.tboPackageOffer.findUnique({ where: { id } });
      if (!row?.requestedAt || !row.contactEmail)
        throw new DomainError(
          'PACKAGE_CONTACT_UNAVAILABLE',
          'A booking contact is unavailable.',
          404,
        );
      this.assertSupplierScope(row);
      await audit(tx, actorId, 'TBO_PACKAGE_CONTACT_VIEWED', row);
      return { contactEmail: row.contactEmail };
    });
  }

  private supplierScope() {
    const supplierEnvironment = this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true });
    const supplierAccountId = this.config.get('TBO_PACKAGE_AGENCY_ID', { infer: true });
    if (!supplierEnvironment || !supplierAccountId)
      throw new DomainError(
        'PACKAGE_SUPPLIER_NOT_CONFIGURED',
        'Configure the issuing agency and environment to manage package offers.',
        503,
      );
    return { supplierEnvironment, supplierAccountId };
  }

  private assertSupplierScope(row: TboPackageOffer) {
    const scope = this.supplierScope();
    if (
      row.supplierEnvironment !== scope.supplierEnvironment ||
      row.supplierAccountId !== scope.supplierAccountId
    )
      throw new DomainError(
        'PACKAGE_AGENCY_CHANGED',
        'The issuing agency must manage this package.',
        409,
      );
  }

  async publish(actorId: string, enquiryId: string, input: PackageOfferQuote) {
    const scope = this.supplierScope();
    const {
      expectedVersion,
      supplierReference,
      netAmount,
      markupAmount,
      currency,
      includesFlights,
      inclusions,
      exclusions,
      cancellationTerms,
      expiresAt,
    } = input;
    const totalAmount = netAmount + markupAmount;
    assertMinorAmount(totalAmount);
    const quoteHash = createHash('sha256')
      .update(JSON.stringify([scope, packageOfferQuoteSchema.parse(input)]))
      .digest('hex');
    return this.db.$transaction(async (tx) => {
      const lock = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "HolidayEnquiry" WHERE id = ${enquiryId}::uuid FOR UPDATE`;
      if (!lock.length) throw new DomainError('ENQUIRY_NOT_FOUND', 'Enquiry not found.', 404);
      const version = expectedVersion + 1;
      const previous = await tx.tboPackageOffer.findUnique({
        where: { enquiryId_version: { enquiryId, version } },
      });
      if (previous) {
        if (previous.quoteHash !== quoteHash) throw conflict();
        return adminOffer(previous);
      }
      const current = await tx.tboPackageOffer.findFirst({
        where: { enquiryId },
        orderBy: { version: 'desc' },
      });
      if (
        (current?.version ?? 0) !== expectedVersion ||
        current?.status === 'requested' ||
        current?.status === 'confirmed'
      )
        throw conflict();
      if (current) this.assertSupplierScope(current);
      if (Date.parse(expiresAt) <= Date.now())
        throw new DomainError('PACKAGE_OFFER_EXPIRED', 'Choose a future quote expiry.', 409);
      if (current?.status === 'offered')
        await tx.tboPackageOffer.update({
          where: { id: current.id },
          data: { status: 'superseded' },
        });
      const row = await tx.tboPackageOffer.create({
        data: {
          enquiryId,
          version,
          ...scope,
          supplierReference,
          netAmount,
          markupAmount,
          totalAmount,
          currency,
          includesFlights,
          inclusions,
          exclusions,
          cancellationTerms,
          expiresAt: new Date(expiresAt),
          quoteHash,
        },
      });
      await audit(tx, actorId, 'TBO_PACKAGE_OFFER_VERIFIED', row);
      await tx.outboxEvent.create({
        data: {
          kind: 'PACKAGE_OFFER_EMAIL',
          aggregateId: row.id,
          dedupeKey: 'package-offer:' + row.id,
        },
      });
      await scheduleReminder(tx, 'PACKAGE_EXPIRY_EMAIL', row.id, row.expiresAt);
      return adminOffer(row);
    });
  }

  async request(userId: string, id: string, input: PackageOfferRequest) {
    return this.db.$transaction(async (tx) => {
      const row = await lockedOffer(tx, id, userId);
      this.assertSupplierScope(row);
      if (row.version !== input.version || !input.acceptTerms) throw conflict();
      if (row.requestedAt) {
        if (row.contactEmail !== input.contactEmail) throw conflict();
        return publicOffer(row);
      }
      if (row.status !== 'offered') throw conflict();
      const requestedAt = new Date();
      if (row.expiresAt <= requestedAt)
        throw new DomainError(
          'PACKAGE_OFFER_EXPIRED',
          'The offer expired. Request a current quote.',
          409,
        );
      const updated = await tx.tboPackageOffer.update({
        where: { id },
        data: { status: 'requested', requestedAt, contactEmail: input.contactEmail },
      });
      await audit(tx, userId, 'TBO_PACKAGE_BOOKING_REQUESTED', updated);
      await tx.outboxEvent.create({
        data: {
          kind: 'PACKAGE_REQUEST_EMAIL',
          aggregateId: id,
          dedupeKey: 'package-request:' + id,
        },
      });
      return publicOffer(updated);
    });
  }

  async outcome(actorId: string, id: string, input: PackageOfferOutcome) {
    return this.db.$transaction(async (tx) => {
      const row = await lockedOffer(tx, id);
      this.assertSupplierScope(row);
      const confirmed = input.status === 'confirmed';
      if (row.status === input.status) {
        const matching = confirmed
          ? row.confirmationReference === input.confirmationReference &&
            row.customerReference === (input.customerReference ?? null)
          : row.unavailableReason === input.reason;
        if (matching) return adminOffer(row);
      }
      if (row.status !== 'requested') throw conflict();
      const updated = await tx.tboPackageOffer
        .update({
          where: { id },
          data: {
            status: input.status,
            completedAt: new Date(),
            ...(confirmed
              ? {
                  confirmationReference: input.confirmationReference,
                  customerReference: input.customerReference,
                }
              : { unavailableReason: input.reason }),
          },
        })
        .catch((error: unknown) => {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
            throw new DomainError(
              'PACKAGE_CONFIRMATION_ALREADY_USED',
              'The supplier confirmation is already recorded for another booking.',
              409,
            );
          throw error;
        });
      await audit(
        tx,
        actorId,
        confirmed ? 'TBO_PACKAGE_BOOKING_CONFIRMED' : 'TBO_PACKAGE_BOOKING_UNAVAILABLE',
        updated,
      );
      await tx.outboxEvent.create({
        data: {
          kind: 'PACKAGE_OUTCOME_EMAIL',
          aggregateId: id,
          dedupeKey: 'package-outcome:' + id,
        },
      });
      if (confirmed) {
        const enquiry = await tx.holidayEnquiry.findUniqueOrThrow({
          where: { id: row.enquiryId },
          select: { plan: true },
        });
        await scheduleReminder(
          tx,
          'PACKAGE_REMINDER_EMAIL',
          id,
          new Date(holidayPlanSchema.parse(enquiry.plan).departure),
        );
      }
      return adminOffer(updated);
    });
  }
}
