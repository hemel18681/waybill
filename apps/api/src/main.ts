import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { loadConfig } from './config';
import { loadLocalEnv } from './scripts/env';
import { createApp } from './setup';

async function bootstrap() {
  loadLocalEnv();
  const config = loadConfig();
  const app = await createApp(config);
  await app.listen(config.port);
  Logger.log(
    `API on http://localhost:${config.port}/api · bus ${config.bus.kind} · workers ${config.runWorkers ? 'here' : 'off'} · relay ${config.runRelay ? 'here' : 'off'}`,
    'Waybill',
  );
}

bootstrap().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
