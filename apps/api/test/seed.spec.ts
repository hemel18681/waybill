import { seed } from '../src/scripts/seed';
import { createDb } from '../src/db/db';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('seed', () => {
  it('runs real orders through the workers and refuses to run twice without --reset', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'waybill-seed-'));
    const env = { NODE_ENV: 'test', PGLITE_DIR: dir };
    try {
      const result = await seed({ env, orders: 12, now: new Date('2026-12-01T12:00:00Z'), quiet: true });
      expect(result.orders).toHaveLength(12);
      const s = result.summary;
      expect(s.pending).toBe(0);
      expect(s.shipped + s.confirmed + s.cancelled).toBe(12);
      await expect(seed({ env, orders: 2, quiet: true })).rejects.toThrow(/--reset/);

      const db = createDb(undefined, dir);
      const [{ dead }] = await db.query<{ dead: number }>(`select count(*)::int as dead from events where published_at is null`);
      expect(dead).toBe(0);
      const [{ users }] = await db.query<{ users: number }>('select count(*)::int as users from users');
      expect(users).toBe(1);
      await db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
