import { createHash, randomUUID } from 'node:crypto';

import { type EmailDeal, type EmailPreferences } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EmailPreferences as StoredPreferences } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import type { AuthenticatedUser } from '../../common/types/authenticated-request';
import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { verifiedClerkEmail } from '../auth/verified-clerk-email';
import { ResendEmailProvider } from './resend-email.provider';

export function recipientHash(address: string) {
  return createHash('sha256').update(address.trim().toLowerCase()).digest('hex');
}

function present(row: StoredPreferences | null): EmailPreferences {
  return {
    reminders: row?.reminders ?? true,
    deals: !!row?.dealsSince,
    checkout: !!row?.checkoutSince,
  };
}

@Injectable()
export class EmailPreferencesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService<Environment, true>,
    private readonly provider: ResendEmailProvider,
  ) {}

  private async verifiedHash(user: AuthenticatedUser) {
    return recipientHash(
      await verifiedClerkEmail(user.clerkId, this.config.get('CLERK_SECRET_KEY', { infer: true })),
    );
  }

  async get(user: AuthenticatedUser) {
    const row = await this.db.emailPreferences.findUnique({ where: { userId: user.id } });
    if (row?.recipientHash && row.recipientHash !== (await this.verifiedHash(user)))
      return { reminders: row.reminders, deals: false, checkout: false };
    return present(row);
  }

  async update(user: AuthenticatedUser, input: EmailPreferences) {
    const userId = user.id;
    const hash = input.deals || input.checkout ? await this.verifiedHash(user) : null;
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR UPDATE`;
      const before = await tx.emailPreferences.findUnique({ where: { userId } });
      const same = hash === before?.recipientHash;
      const now = new Date();
      const data = {
        reminders: input.reminders,
        recipientHash: hash,
        dealsSince: input.deals ? (same && before?.dealsSince) || now : null,
        checkoutSince: input.checkout ? (same && before?.checkoutSince) || now : null,
        ...(!same ? { unsubscribeToken: randomUUID() } : {}),
      };
      const saved = await tx.emailPreferences.upsert({
        where: { userId },
        create: { userId, ...data },
        update: data,
      });
      await tx.auditLog.create({
        data: { userId, action: 'email.preferences.updated', metadata: { ...input } },
      });
      return present(saved);
    });
  }

  async unsubscribe(token: string) {
    await this.db.$transaction(async (tx) => {
      const changed = await tx.emailPreferences.updateManyAndReturn({
        where: {
          unsubscribeToken: token,
          OR: [{ dealsSince: { not: null } }, { checkoutSince: { not: null } }],
        },
        data: { dealsSince: null, checkoutSince: null, recipientHash: null },
        select: { userId: true },
      });
      if (changed[0])
        await tx.auditLog.create({
          data: { userId: changed[0].userId, action: 'email.unsubscribed' },
        });
    });
    return { unsubscribed: true };
  }

  async queueDeal(actorId: string, input: EmailDeal) {
    this.provider.assertConfigured();
    if (!this.config.get('JOBS_ENABLED', { infer: true }))
      throw new DomainError('JOBS_DISABLED', 'Email jobs must be enabled.', 409);
    const expiresAt = new Date(input.expiresAt);
    return this.db.$transaction(async (tx) => {
      // A replay returns the original audience count, including an empty audience.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${input.id}))::text`;
      const existing = await tx.emailDeal.findUnique({ where: { id: input.id } });
      if (existing) {
        if (
          existing.subject !== input.subject ||
          existing.message !== input.message ||
          existing.collection !== input.collection ||
          existing.expiresAt.getTime() !== expiresAt.getTime()
        )
          throw new DomainError(
            'DEAL_CONFLICT',
            'This campaign identifier is already in use.',
            409,
          );
        return { queued: existing.queued };
      }
      if (expiresAt.getTime() <= Date.now() || expiresAt.getTime() > Date.now() + 30 * 86400000)
        throw new DomainError(
          'INVALID_DEAL_EXPIRY',
          'Choose an expiry within the next 30 days.',
          400,
        );
      const deal = await tx.emailDeal.create({ data: { ...input, expiresAt } });
      // Separate deliveries, with one new campaign message per second to leave capacity for receipts.
      const queued = await tx.$executeRaw`
      INSERT INTO "OutboxEvent" ("id","kind","aggregateId","dedupeKey","availableAt")
      SELECT gen_random_uuid(), 'DEAL_EMAIL', "userId", ${'deal:' + deal.id + ':'} || "userId"::text,
        CURRENT_TIMESTAMP + (row_number() OVER (ORDER BY "userId")-1)*interval '1 second'
      FROM "EmailPreferences" WHERE "dealsSince" <= ${deal.createdAt}`;
      await tx.emailDeal.update({ where: { id: input.id }, data: { queued } });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          action: 'email.deal.queued',
          metadata: { dealId: deal.id, queued },
        },
      });
      return { queued };
    });
  }
}
