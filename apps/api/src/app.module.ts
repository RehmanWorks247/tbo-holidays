import { Module, RequestMethod } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';

import { type Environment } from './config/environment';
import { loggingOptions } from './config/logging';
import { runtimeConfig } from './config/runtime-config';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './infrastructure/health.controller';
import { RedisModule } from './infrastructure/redis/redis.module';
import { RedisThrottlerStorage } from './infrastructure/redis/redis-throttler.storage';
import { JobsModule } from './jobs/jobs.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuthModule } from './modules/auth/auth.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { FlightsModule } from './modules/flights/flights.module';
import { HotelsModule } from './modules/hotels/hotels.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    runtimeConfig,
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => ({
        pinoHttp: loggingOptions(config.get('LOG_LEVEL', { infer: true })),
        forRoutes: [{ path: '{*path}', method: RequestMethod.ALL }],
      }),
    }),
    ThrottlerModule.forRootAsync({imports:[RedisModule],inject:[RedisThrottlerStorage],useFactory:(storage:RedisThrottlerStorage)=>({throttlers:[{ttl:60000,limit:120}],storage})}),
    DatabaseModule,
    RedisModule,
    AuthModule,
    UsersModule,
    HotelsModule,
    FlightsModule,
    BookingsModule,
    PaymentsModule,
    AdminModule,
    JobsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
