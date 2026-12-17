import { createHash } from 'node:crypto';

import { enquiryPageSize, type HolidayPlan, holidayPlanSchema } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import type { HolidayEnquiry } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import { DatabaseService } from '../../database/database.service';

export function presentEnquiry(row: HolidayEnquiry) {
  return {
    id: row.id,
    plan: holidayPlanSchema.parse(row.plan),
    createdAt: row.createdAt.toISOString(),
    reply: row.reply,
    answeredAt: row.answeredAt?.toISOString() ?? null,
  };
}

@Injectable()
export class HolidayEnquiriesService {
  constructor(private readonly database: DatabaseService) {}

  async submit(userId: string, plan: HolidayPlan) {
    if (plan.departure < new Date().toISOString().slice(0, 10))
      throw new DomainError('DEPARTURE_PASSED', 'Choose a current or future departure date.');
    const planKey = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
    const row = await this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
      const existing = await tx.holidayEnquiry.findUnique({
        where: { userId_planKey: { userId, planKey } },
      });
      if (existing) return existing;
      if ((await tx.holidayEnquiry.count({ where: { userId, answeredAt: null } })) >= 20)
        throw new DomainError(
          'ENQUIRY_LIMIT',
          'You already have 20 enquiries awaiting a reply.',
          409,
        );
      const enquiry = await tx.holidayEnquiry.create({ data: { userId, planKey, plan } });
      await tx.outboxEvent.create({
        data: {
          kind: 'ENQUIRY_RECEIVED_EMAIL',
          aggregateId: enquiry.id,
          dedupeKey: 'enquiry-received:' + enquiry.id,
        },
      });
      return enquiry;
    });
    return presentEnquiry(row);
  }

  private async list(page: number, where: { userId: string } | { answeredAt: null }) {
    const [rows, total] = await this.database.$transaction([
      this.database.holidayEnquiry.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * enquiryPageSize,
        take: enquiryPageSize,
      }),
      this.database.holidayEnquiry.count({ where }),
    ]);
    return { items: rows.map(presentEnquiry), total, page };
  }
  forCustomer(userId: string, page: number) {
    return this.list(page, { userId });
  }
  awaitingReply(page: number) {
    return this.list(page, { answeredAt: null });
  }

  async answer(actorId: string, id: string, reply: string) {
    return this.database.$transaction(async (tx) => {
      const changed = await tx.holidayEnquiry.updateMany({
        where: { id, answeredAt: null },
        data: { reply, answeredAt: new Date() },
      });
      const row = await tx.holidayEnquiry.findUnique({ where: { id } });
      if (!row) throw new DomainError('ENQUIRY_NOT_FOUND', 'Enquiry not found.', 404);
      if (!changed.count && row.reply !== reply)
        throw new DomainError(
          'ENQUIRY_ANSWERED',
          'This enquiry already has a reply. Refresh the queue.',
          409,
        );
      if (changed.count) {
        await tx.outboxEvent.create({
          data: {
            kind: 'ENQUIRY_ANSWERED_EMAIL',
            aggregateId: id,
            dedupeKey: 'enquiry-answered:' + id,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: actorId,
            action: 'HOLIDAY_ENQUIRY_ANSWERED',
            metadata: { enquiryId: id },
          },
        });
      }
      return presentEnquiry(row);
    });
  }
}
