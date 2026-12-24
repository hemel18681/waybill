/**
 * Fills an empty database with a working demo:
 * - a sign-in (admin@waybill.dev / waybill-demo-1, or SEED_EMAIL / SEED_PASSWORD)
 * - eight products, one of them nearly sold out so "out of stock" is easy to show
 * - about two hours of order history, run through the real workers on the in-memory bus with a
 *   moving clock, so the timelines, retries and cancellations are genuine
 *
 *   npm run seed            refuses if orders already exist
 *   npm run seed -- --reset deletes every order, event and email first
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { parseArgs } from 'node:util';
import { AppModule } from '../app.module';
import { ManualClock } from '../common/clock';
import { hashPassword } from '../common/crypto';
import { loadConfig } from '../config';
import { DB, Db } from '../db/db';
import { OrdersService } from '../orders/orders.service';
import { PipelineService } from '../pipeline/pipeline.service';
import { DEMO_EMAIL } from '../store/store.controller';
import type { TestCard } from '../workers/fake-provider';
import { loadLocalEnv } from './env';

export const PRODUCTS = [
  { id: 'mug-enamel', name: 'Enamel camp mug', description: '350 ml, speckled blue', price: 1800, stock: 120 },
  { id: 'notebook-a5', name: 'A5 dot-grid notebook', description: '160 pages, lay-flat binding', price: 1400, stock: 200 },
  { id: 'tote-canvas', name: 'Canvas tote', description: 'Heavy cotton with an inside pocket', price: 2200, stock: 80 },
  { id: 'pen-brass', name: 'Brass pen', description: 'Machined brass, refillable', price: 4500, stock: 60 },
  { id: 'lamp-desk', name: 'Clamp desk lamp', description: 'Warm LED, two brightness levels', price: 6900, stock: 40 },
  { id: 'bottle-steel', name: 'Steel bottle', description: '750 ml, keeps cold for a day', price: 3200, stock: 90 },
  { id: 'socks-wool', name: 'Wool hiking socks', description: 'Pack of two', price: 2400, stock: 150 },
  { id: 'kettle-gooseneck', name: 'Gooseneck kettle', description: 'Small batch, 1 litre', price: 8900, stock: 2 },
];

const NAMES = ['Ava Chen', 'Noah Patel', 'Mia Rahman', 'Leo Garcia', 'Zara Ali', 'Omar Haque', 'Ivy Brooks', 'Sam Okafor', 'Nina Kim', 'Ravi Das', 'Lena Weber', 'Tomas Silva'];
const CARDS: TestCard[] = ['tok_approve', 'tok_approve', 'tok_approve', 'tok_approve', 'tok_approve', 'tok_approve', 'tok_approve', 'tok_flaky', 'tok_decline', 'tok_slow'];

/** A small, repeatable random sequence, so every seed looks the same. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

export async function seed(options: { reset?: boolean; orders?: number; now?: Date; env?: Record<string, string | undefined>; quiet?: boolean } = {}) {
  // History always runs on the in-memory bus: those events are done, there is nothing to send to SNS.
  const config = loadConfig({ ...(options.env ?? process.env), BUS: 'memory', RUN_WORKERS: 'false', RUN_RELAY: 'false', VISIBILITY_TIMEOUT_SECONDS: '5' });
  const count = options.orders ?? 60;
  // History ends a minute before now, so nothing looks like it happened in the future.
  const end = new Date((options.now ?? new Date()).getTime() - 60_000);
  const start = end.getTime() - 2 * 3600_000;
  const clock = new ManualClock(new Date(start));
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(config, { clock, sleep: async (ms) => clock.advance(ms / 60_000) }), {
    logger: options.quiet ? false : ['error', 'warn'],
  });
  const say = (line: string) => !options.quiet && console.log(line);
  let restoreAutoCancel: (() => Promise<void>) | null = null;
  try {
    const db = app.get<Db>(DB);
    const [{ n }] = await db.query<{ n: number }>('select count(*)::int as n from orders');
    if (n > 0 && !options.reset) throw new Error('This database already has orders. Run with --reset to replace them.');
    if (options.reset) {
      await db.exec(`delete from order_lines; delete from orders; delete from events; delete from processed; delete from handler_runs;
        delete from payments; delete from provider_charges; delete from reservations; delete from stock_holds; delete from emails; delete from settings;
        delete from alerts;`);
    }

    // A live API may be running against this database (the nightly demo reset). Its monitor would
    // auto-cancel these orders, whose timestamps are hours old, before this script finishes them,
    // so auto-cancel is off while the history is written and back to its default afterwards.
    const hadAutoCancel = await db.query<{ value: unknown }>(`select value from settings where key = 'auto_cancel_minutes'`);
    await db.query(
      `insert into settings (key, value) values ('auto_cancel_minutes', '0'::jsonb)
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
    );
    restoreAutoCancel = async () => {
      if (hadAutoCancel.length) {
        await db.query(`update settings set value = $1::jsonb, updated_at = now() where key = 'auto_cancel_minutes'`, [JSON.stringify(hadAutoCancel[0].value)]);
      } else {
        await db.query(`delete from settings where key = 'auto_cancel_minutes'`);
      }
    };

    const email = (process.env.SEED_EMAIL ?? 'admin@waybill.dev').toLowerCase();
    const password = process.env.SEED_PASSWORD ?? 'waybill-demo-1';
    await db.query(
      `insert into users (email, name, password_hash) values ($1, $2, $3)
       on conflict (email) do update set password_hash = excluded.password_hash, role = 'admin', disabled_at = null`,
      [email, 'Demo admin', await hashPassword(password)],
    );
    for (const p of PRODUCTS) {
      await db.query(
        `insert into products (id, name, description, price_cents, stock, reserved, restock_level) values ($1, $2, $3, $4, $5, 0, $5)
         on conflict (id) do update set name = excluded.name, description = excluded.description, price_cents = excluded.price_cents,
           stock = excluded.stock, reserved = 0, restock_level = excluded.restock_level`,
        [p.id, p.name, p.description, p.price, p.stock],
      );
    }

    const orders = app.get(OrdersService);
    const { pipeline } = app.get(PipelineService);
    const random = rng(42);
    const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
    const placed: string[] = [];
    // Each order gets an even slot in the two hours; retries and slow cards use part of it.
    const slot = (2 * 3600_000) / count;
    for (let i = 0; i < count; i++) {
      const due = start + i * slot + slot * 0.2;
      if (clock.now().getTime() < due) clock.advance((due - clock.now().getTime()) / 60_000);
      const lines = [{ productId: pick(PRODUCTS).id, qty: 1 + Math.floor(random() * 2) }];
      if (random() < 0.3) lines.push({ productId: pick(PRODUCTS).id, qty: 1 });
      const { order } = await orders.place({ customerName: pick(NAMES), customerEmail: DEMO_EMAIL, card: pick(CARDS), lines }, 'seed', `seed-${i}`);
      placed.push(order.id);
      // Workers take a moment in real life; spread the timestamps so the timings look like it.
      clock.advance((0.4 + random() * 1.6) / 60);
      await pipeline.settle();
      // Let the flaky cards' retries come round.
      for (let r = 0; r < 3; r++) {
        clock.advance(0.1);
        await pipeline.settle();
      }
    }
    // Ship the older half of the confirmed orders, as a warehouse would have.
    const confirmed = await db.query<{ id: string }>(`select id from orders where status = 'confirmed' order by created_at limit (select count(*) / 2 from orders where status = 'confirmed')`);
    for (const o of confirmed) await orders.ship(o.id);
    await pipeline.settle();

    const [summary] = await db.query<{ confirmed: number; shipped: number; cancelled: number; pending: number }>(
      `select count(*) filter (where status = 'confirmed')::int as confirmed, count(*) filter (where status = 'shipped')::int as shipped,
              count(*) filter (where status = 'cancelled')::int as cancelled, count(*) filter (where status = 'pending')::int as pending from orders`,
    );
    say(`Seeded ${count} orders: ${summary.shipped} shipped, ${summary.confirmed} confirmed, ${summary.cancelled} cancelled, ${summary.pending} pending.`);
    say(`Sign in as ${email} with password ${password === 'waybill-demo-1' ? 'waybill-demo-1' : '(SEED_PASSWORD)'}.`);
    return { orders: placed, summary };
  } finally {
    await restoreAutoCancel?.().catch((err) => console.error(`Could not turn auto-cancel back on: ${err instanceof Error ? err.message : err}`));
    await app.close();
  }
}

if (require.main === module) {
  loadLocalEnv();
  const { values } = parseArgs({ options: { reset: { type: 'boolean' } } });
  seed({ reset: values.reset }).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
