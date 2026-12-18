import { Controller, Get, Inject } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from './common/decorators';
import { DB, Db } from './db/db';

@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Used by Render, docker compose and API Gateway health checks. Checks the database too. */
  @Public()
  @Get()
  async check() {
    await this.db.query('select 1');
    return { ok: true, database: this.db.kind };
  }
}
