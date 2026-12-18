/**
 * Creates a sign-in, or sets a new password for an existing one. For a real
 * deployment that should not use the demo account.
 *
 *   npm run create-admin -- --email you@example.com --name "Your Name"
 *
 * The password is read from ADMIN_PASSWORD so it doesn't land in your shell history.
 */
import { parseArgs } from 'node:util';
import { hashPassword } from '../common/crypto';
import { emailSchema, nameSchema, passwordSchema } from '../common/validation';
import { loadConfig } from '../config';
import { createDb } from '../db/db';
import { migrate } from '../db/migrate';
import { loadLocalEnv } from './env';

async function main() {
  loadLocalEnv();
  const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } });
  const email = emailSchema.parse(values.email ?? '');
  const name = nameSchema.parse(values.name ?? 'Admin');
  const password = passwordSchema.parse(process.env.ADMIN_PASSWORD ?? '');
  const config = loadConfig();
  const db = createDb(config.databaseUrl, config.pgliteDir);
  try {
    await migrate(db);
    await db.query(
      `insert into users (email, name, password_hash) values ($1, $2, $3)
       on conflict (email) do update set name = excluded.name, password_hash = excluded.password_hash`,
      [email, name, await hashPassword(password)],
    );
    // A new password signs out every old session.
    await db.query('delete from sessions where user_id = (select id from users where email = $1)', [email]);
    console.log(`${email} can sign in now.`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.name === 'ZodError' ? 'Pass --email, --name and set ADMIN_PASSWORD (10+ characters)' : err.message) : err);
  process.exit(1);
});
