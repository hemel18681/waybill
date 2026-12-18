// Bundles src/lambda/handlers.ts into one file per deploy and zips it for Terraform:
//   npm run package:lambda   ->   infra/build/lambda.zip
// One bundle serves all five functions; each Lambda points at a different export
// (handlers.payments, handlers.inventory, handlers.orders, handlers.notifications, handlers.relay).
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../../../infra/build');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [resolve(here, '../src/lambda/handlers.ts')],
  outfile: resolve(out, 'lambda/handlers.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  minify: false,
  // The Node 22 Lambda runtime ships AWS SDK v3; PGlite and Nest are never loaded by the handlers.
  external: ['@aws-sdk/*', '@electric-sql/pglite', '@nestjs/*', 'pg-native'],
  logLevel: 'info',
});

execFileSync('zip', ['-qr', resolve(out, 'lambda.zip'), '.'], { cwd: resolve(out, 'lambda') });
console.log(`Wrote ${resolve(out, 'lambda.zip')}`);
