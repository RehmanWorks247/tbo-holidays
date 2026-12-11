import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Environment } from '../../config/environment';
import { DatabaseService } from '../../database/database.service';
import { toBookingResponse } from '../bookings/mappers/booking.mapper';

@Injectable()
export class AdminService {
  constructor(
    private readonly database: DatabaseService,
    private readonly config: ConfigService<Environment, true>,
  ) {}

  async listBookings() {
    const bookings = await this.database.booking.findMany({
      include: {
        rooms: true,
        guests: true,
        quote: { select: { expiresAt: true, supplierMetadata: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const environment = this.config.get('TBO_SUPPLIER_ENVIRONMENT', { infer: true });
    return bookings.map((booking) => toBookingResponse(booking, environment));
  }
}
