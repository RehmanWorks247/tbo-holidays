import { createHash } from 'node:crypto';

import { type FavoritesQuery, type HolidayPlan, holidayPlanSchema } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import type { SavedHoliday } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import { DatabaseService } from '../../database/database.service';

function present(row: SavedHoliday) {
  return {
    id: row.id,
    plan: holidayPlanSchema.parse(row.plan),
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class SavedHolidaysService {
  constructor(private readonly database: DatabaseService) {}

  async save(userId: string, plan: HolidayPlan) {
    const planKey = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
    const row = await this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
      const existing = await tx.savedHoliday.findUnique({
        where: { userId_planKey: { userId, planKey } },
      });
      if (existing) return existing;
      if ((await tx.savedHoliday.count({ where: { userId } })) >= 1000)
        throw new DomainError(
          'SAVED_HOLIDAYS_LIMIT',
          'You can save up to 1,000 holiday itineraries.',
          409,
        );
      return tx.savedHoliday.create({ data: { userId, planKey, plan } });
    });
    return present(row);
  }

  async list(userId: string, query: FavoritesQuery) {
    const where = { userId };
    const [rows, total] = await this.database.$transaction([
      this.database.savedHoliday.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.database.savedHoliday.count({ where }),
    ]);
    return { items: rows.map(present), total, ...query };
  }

  async get(userId: string, id: string) {
    const row = await this.database.savedHoliday.findFirst({ where: { userId, id } });
    if (!row)
      throw new DomainError('SAVED_HOLIDAY_NOT_FOUND', 'This saved holiday is unavailable.', 404);
    return present(row);
  }

  async remove(userId: string, id: string) {
    const { count } = await this.database.savedHoliday.deleteMany({ where: { userId, id } });
    return { removed: count > 0 };
  }
}
