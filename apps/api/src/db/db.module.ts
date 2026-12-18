import { Global, Inject, Logger, Module, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { AppConfig, CONFIG } from '../config';
import { createDb, DB, Db } from './db';
import { migrate } from './migrate';

@Global()
@Module({
  providers: [
    {
      provide: DB,
      inject: [CONFIG],
      useFactory: (config: AppConfig) => createDb(config.databaseUrl, config.pgliteDir),
    },
  ],
  exports: [DB],
})
export class DbModule implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Database');

  constructor(@Inject(DB) private readonly db: Db) {}

  async onModuleInit() {
    const applied = await migrate(this.db);
    this.logger.log(`${this.db.kind} ready${applied.length ? `, applied ${applied.join(', ')}` : ''}`);
  }

  async onApplicationShutdown() {
    await this.db.close();
  }
}
