import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Client } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ManualClock } from '../src/common/clock';
import { hashPassword } from '../src/common/crypto';
import { loadConfig } from '../src/config';
import { DB, Db } from '../src/db/db';
import type { AlertSender } from '../src/ops/monitor.service';
import { OrdersService } from '../src/orders/orders.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { configureApp } from '../src/setup';

export const APP_URL = 'http://localhost:3000';
export const EMAIL = 'ana@waybill.test';
export const PASSWORD = 'correct horse 42';
export const T0 = new Date('2026-12-01T09:00:00Z');

export const TEST_PRODUCTS = [
  { id: 'mug', name: 'Mug', price: 1800, stock: 10 },
  { id: 'pen', name: 'Pen', price: 4500, stock: 10 },
  { id: 'kettle', name: 'Kettle', price: 8900, stock: 1 },
];

/**
 * Starts a real app on an empty database: PGlite in memory by default, or a fresh database on the
 * Postgres server in TEST_DATABASE_URL (created here, dropped after). The bus is the in-memory one
 * and nothing runs on a timer: tests call `settle()` and move the clock themselves.
 */
export async function startApp(env: Record<string, string> = {}, overrides: { alertSender?: AlertSender } = {}) {
  const server = process.env.TEST_DATABASE_URL;
  let dropDatabase: (() => Promise<void>) | undefined;
  let databaseUrl: string | undefined;
  if (server) {
    const name = `wb_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const admin = new Client({ connectionString: server });
    await admin.connect();
    await admin.query(`create database ${name}`);
    await admin.end();
    const url = new URL(server);
    url.pathname = `/${name}`;
    databaseUrl = url.toString();
    dropDatabase = async () => {
      const c = new Client({ connectionString: server });
      await c.connect();
      await c.query(`drop database if exists ${name} with (force)`);
      await c.end();
    };
  }

  const config = loadConfig({
    NODE_ENV: 'test',
    APP_URL,
    BUS: 'memory',
    VISIBILITY_TIMEOUT_SECONDS: '30',
    RATE_LIMIT_PER_MINUTE: '10000',
    STRICT_RATE_LIMIT_PER_MINUTE: '10000',
    ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}),
    ...env,
  });
  const clock = new ManualClock(T0);
  const sleeps: number[] = [];
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.forRoot(config, {
        clock,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        alertSender: overrides.alertSender ?? (async () => 'Delivered (test)'),
      }),
    ],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false, bodyParser: false });
  configureApp(app, config);
  await app.init();
  const db = app.get<Db>(DB);
  await db.query('insert into users (email, name, password_hash) values ($1, $2, $3)', [EMAIL, 'Ana Costa', await hashPassword(PASSWORD)]);
  for (const p of TEST_PRODUCTS) {
    await db.query('insert into products (id, name, price_cents, stock, restock_level) values ($1, $2, $3, $4, $4)', [p.id, p.name, p.price, p.stock]);
  }
  const service = app.get(PipelineService);
  const orders = app.get(OrdersService);

  return {
    app,
    db,
    config,
    clock,
    sleeps,
    bus: service.bus,
    pipeline: service.pipeline,
    orders,
    /** Runs the relay and every worker until nothing more can happen right now. */
    settle: () => service.pipeline.settle(),
    /** Moves past the visibility timeout, so failed messages are tried again, then settles. */
    async retryRound() {
      clock.advance(config.bus.visibilityTimeoutMs / 60_000 + 0.01);
      return service.pipeline.settle();
    },
    async place(card = 'tok_approve', lines = [{ productId: 'mug', qty: 1 }], key?: string) {
      const { order } = await orders.place({ customerName: 'Ana Costa', customerEmail: 'ana@example.com', card, lines }, 'api', key ?? null);
      return order.id;
    },
    async order(id: string) {
      const [row] = await db.query<Record<string, any>>('select * from orders where id = $1', [id]);
      return row;
    },
    async stock(productId: string) {
      const [row] = await db.query<{ stock: number; reserved: number }>('select stock, reserved from products where id = $1', [productId]);
      return row;
    },
    client: () => new TestClient(app),
    async signedIn() {
      const c = new TestClient(app);
      await c.post('/auth/sign-in', { email: EMAIL, password: PASSWORD }).expect(200);
      return c;
    },
    async close() {
      await app.close();
      if (dropDatabase) await dropDatabase();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof startApp>>;

export class TestClient {
  private readonly agent: ReturnType<typeof request.agent>;

  constructor(app: INestApplication) {
    this.agent = request.agent(app.getHttpServer());
  }

  get(path: string) {
    return this.agent.get(`/api${path}`);
  }
  post(path: string, body: object = {}, headers: Record<string, string> = {}) {
    const r = this.agent.post(`/api${path}`).set('Content-Type', 'application/json').set('Origin', APP_URL);
    for (const [k, v] of Object.entries(headers)) r.set(k, v);
    return r.send(body);
  }
  patch(path: string, body: object = {}) {
    return this.agent.patch(`/api${path}`).set('Content-Type', 'application/json').set('Origin', APP_URL).send(body);
  }
  put(path: string, body: object = {}) {
    return this.agent.put(`/api${path}`).set('Content-Type', 'application/json').set('Origin', APP_URL).send(body);
  }
}
