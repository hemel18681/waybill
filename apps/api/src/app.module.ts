import { DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth/auth.controller';
import { SessionsService } from './auth/sessions.service';
import { Clock, CLOCK, systemClock } from './common/clock';
import { AuthGuard } from './common/guards';
import { defaultRateLimit } from './common/throttle';
import { AppConfig, CONFIG } from './config';
import { DbModule } from './db/db.module';
import { HealthController } from './health.controller';
import { OpsController } from './ops/ops.controller';
import { OpsService } from './ops/ops.service';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { PipelineService, Sleep, SLEEP } from './pipeline/pipeline.service';
import { StoreController } from './store/store.controller';

/**
 * One module for the whole API: it is small enough that feature modules would only add ceremony.
 * Tests pass their own clock and a sleep that returns at once, so the slow card doesn't slow them.
 */
@Module({})
export class AppModule {
  static forRoot(config: AppConfig, overrides: { clock?: Clock; sleep?: Sleep } = {}): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        // Per-IP limits kept in memory: fine for one instance. API Gateway throttles in front of it on AWS.
        ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: defaultRateLimit }] }),
        DbModule,
      ],
      controllers: [HealthController, AuthController, OrdersController, StoreController, OpsController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: CLOCK, useValue: overrides.clock ?? systemClock },
        { provide: SLEEP, useValue: overrides.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))) },
        SessionsService,
        PipelineService,
        OrdersService,
        OpsService,
        // Order matters: rate limit first, then who you are.
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
      ],
      exports: [CONFIG, CLOCK, PipelineService, OrdersService, SessionsService],
    };
  }
}
