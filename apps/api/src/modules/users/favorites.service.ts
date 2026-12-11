import type { FavoritesQuery } from '@hotel/contracts';
import { hotelSchema } from '@hotel/contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { DomainError } from '../../common/errors/domain-error';
import { DatabaseService } from '../../database/database.service';
import { TboCatalogService } from '../tbo/tbo-catalog.service';

@Injectable()
export class FavoritesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly catalog: TboCatalogService,
  ) {}

  async ids(userId: string) {
    const rows = await this.database.hotelFavorite.findMany({
      where: { userId, supplier: 'TBO' },
      select: { hotelCode: true },
      take: 1000,
    });
    return { hotelIds: rows.map((row) => row.hotelCode) };
  }

  async list(userId: string, query: FavoritesQuery) {
    const where = { userId, supplier: 'TBO' };
    const [rows, total] = await this.database.$transaction([
      this.database.hotelFavorite.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.database.hotelFavorite.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        hotel: hotelSchema.parse(
          Object.keys(row.hotelSnapshot as object).length === 0
            ? { id: row.hotelCode, name: row.hotelName, images: [], facilities: [], source: 'live' }
            : row.hotelSnapshot,
        ),
        savedAt: row.createdAt.toISOString(),
      })),
      total,
      ...query,
    };
  }

  async save(userId: string, hotelId: string) {
    const hotel = await this.catalog.getHotelDetails(hotelId);
    const row = await this.database.$transaction(async (tx) => {
      // Serialize per user to enforce the limit and idempotency across tabs/replicas.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
      const key = { userId, supplier: 'TBO', hotelCode: hotel.id };
      const existing = await tx.hotelFavorite.findUnique({
        where: { userId_supplier_hotelCode: key },
      });
      if (!existing && (await tx.hotelFavorite.count({ where: { userId } })) >= 1000)
        throw new DomainError('FAVORITES_LIMIT', 'You can save up to 1,000 hotels.', 409);
      return tx.hotelFavorite.upsert({
        where: { userId_supplier_hotelCode: key },
        create: { ...key, hotelName: hotel.name, hotelSnapshot: hotel as Prisma.InputJsonValue },
        update: { hotelName: hotel.name, hotelSnapshot: hotel as Prisma.InputJsonValue },
      });
    });
    return { id: row.id, hotel, savedAt: row.createdAt.toISOString() };
  }

  async remove(userId: string, hotelId: string) {
    const result = await this.database.hotelFavorite.deleteMany({
      where: { userId, supplier: 'TBO', hotelCode: hotelId },
    });
    return { removed: result.count > 0 };
  }
}
