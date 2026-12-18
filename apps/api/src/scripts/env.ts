import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Local runs read the repository's .env; containers, hosts and GitHub Actions pass real environment variables. */
export function loadLocalEnv() {
  const file = resolve(__dirname, '../../../../.env');
  if (process.env.NODE_ENV !== 'production' && existsSync(file)) process.loadEnvFile(file);
}
