import { Client } from 'pg';
import { PgDb } from '../src/db/db';

// Only runs against a real Postgres server (CI sets TEST_DATABASE_URL).
const server = process.env.TEST_DATABASE_URL;
const maybe = server ? it : it.skip;

describe('Postgres connection pool', () => {
  maybe('survives the server cutting an idle connection', async () => {
    const db = new PgDb(server!);
    const [{ pid }] = await db.query<{ pid: number }>('select pg_backend_pid() as pid');
    const admin = new Client({ connectionString: server });
    await admin.connect();
    await admin.query('select pg_terminate_backend($1)', [pid]);
    await admin.end();
    await new Promise((r) => setTimeout(r, 200));
    const [{ one }] = await db.query<{ one: number }>('select 1 as one');
    expect(one).toBe(1);
    await db.close();
  });
});
