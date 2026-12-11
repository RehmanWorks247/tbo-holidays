import { hotelSeoIndexQuerySchema, hotelSeoIndexSchema } from '@hotel/contracts';
import { Controller, Get, Query } from '@nestjs/common';
import type { z } from 'zod';

import { Public } from '../../common/decorators/public.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { DatabaseService } from '../../database/database.service';
import { TboCatalogService } from './tbo-catalog.service';

@Public()
@Controller('hotels/seo-index')
export class TboCatalogSeoController {
  constructor(
    private readonly database: DatabaseService,
    private readonly catalog: TboCatalogService,
  ) {}

  @Get()
  async index(
    @Query(new ZodValidationPipe(hotelSeoIndexQuerySchema))
    query: z.infer<typeof hotelSeoIndexQuerySchema>,
  ) {
    const where = {
      scope: this.catalog.scope,
      active: true,
      destination: { active: true, country: { active: true } },
    };
    const [items, total] = await Promise.all([
      this.database.tboHotel.findMany({
        where,
        select: { id: true, updatedAt: true },
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.database.tboHotel.count({ where }),
    ]);
    return hotelSeoIndexSchema.parse({
      items: items.map((item) => ({ id: item.id, updatedAt: item.updatedAt.toISOString() })),
      total,
    });
  }
}
