import { Db } from './db';
import { migrations } from './migrations';

/**
 * Applies any migration not yet recorded. Each one runs in its own transaction
 * behind an advisory lock, so two API instances starting together can't both apply it.
 */
export async function migrate(db: Db): Promise<string[]> {
  await db.query(`create table if not exists schema_migrations (
    id text primary key,
    applied_at timestamptz not null default now()
  )`);
  const applied: string[] = [];
  for (const m of migrations) {
    const done = await db.transaction(async (tx) => {
      await tx.query('select pg_advisory_xact_lock(7311)');
      const rows = await tx.query('select 1 from schema_migrations where id = $1', [m.id]);
      if (rows.length) return false;
      await tx.exec(m.sql);
      await tx.query('insert into schema_migrations (id) values ($1)', [m.id]);
      return true;
    });
    if (done) applied.push(m.id);
  }
  return applied;
}
