import { hashPassword } from '../src/common/crypto';
import { MonitorService } from '../src/ops/monitor.service';
import { seed } from '../src/scripts/seed';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDb } from '../src/db/db';
import { startApp, TestApp, TestClient } from './helpers';

const order = { customerName: 'Ana Costa', customerEmail: 'ana@example.com', card: 'tok_approve', lines: [{ productId: 'mug', qty: 1 }] };

async function addPerson(t: TestApp, email: string, role: 'viewer' | 'operator' | 'admin') {
  await t.db.query('insert into users (email, name, role, password_hash) values ($1, $2, $3, $4)', [email, `${role} person`, role, await hashPassword('another pass 1')]);
  const c = t.client();
  await c.post('/auth/sign-in', { email, password: 'another pass 1' }).expect(200);
  return c;
}

describe('operations v2', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await startApp();
  });
  afterEach(async () => {
    await t.close();
  });

  it('shows the real payment and stock state after a cancel or a ship, not what the saga first heard', async () => {
    const c = await t.signedIn();
    const a = await t.place();
    const b = await t.place();
    await t.settle();
    await c.post(`/orders/${a}/cancel`, { reason: 'Customer asked' }).expect(200);
    await c.post(`/orders/${b}/ship`, {}).expect(200);
    await t.settle();
    const list = await c.get('/orders').expect(200);
    const byId = Object.fromEntries(list.body.orders.map((o: any) => [o.id, o]));
    expect(byId[a]).toMatchObject({ status: 'cancelled', paymentState: 'refunded', stockState: 'released' });
    expect(byId[b]).toMatchObject({ status: 'shipped', paymentState: 'captured', stockState: 'committed' });
  });

  it('opens an order by number and answers 404, not a validation error, for anything else', async () => {
    const c = await t.signedIn();
    const id = await t.place();
    await t.settle();
    const byNumber = await c.get('/orders/1').expect(200);
    expect(byNumber.body.order.id).toBe(id);
    await c.get('/orders/%231').expect(200);
    expect((await c.get('/orders/abc').expect(404)).body.message).toBe('Order not found');
    await c.get('/orders/999').expect(404);
    await t.client().get('/store/orders/66').expect(404);
  });

  it('says when an order has a message in the dead letters', async () => {
    const c = await t.signedIn();
    const id = await t.place('tok_break');
    await t.settle();
    for (let i = 0; i < 3; i++) await t.retryRound();
    const detail = await c.get(`/orders/${id}`).expect(200);
    expect(detail.body.deadLetters).toEqual([expect.objectContaining({ queue: 'payments', eventType: 'order.placed' })]);
    const all = await c.get('/ops/dead-letters').expect(200);
    expect(all.body.messages[0]).toMatchObject({ queue: 'payments', queueLabel: 'Payments', orderNumber: 1, customerName: 'Ana Costa' });
  });

  it('lists stuck orders and auto-cancels them after the limit', async () => {
    const c = await t.signedIn();
    await c.put('/ops/settings', { paymentProviderDown: true, stuckAfterMinutes: 2, autoCancelMinutes: 10 }).expect(200);
    const id = await t.place();
    await t.settle();
    t.clock.advance(3);
    const stuck = await c.get('/ops/stuck').expect(200);
    expect(stuck.body.orders).toEqual([expect.objectContaining({ id, waitingFor: ['payment'], cause: 'The test payment provider is switched off' })]);
    t.clock.advance(8);
    const monitor = t.app.get(MonitorService);
    const swept = await monitor.sweep();
    expect(swept.cancelled).toEqual([1]);
    await t.settle();
    const o = await t.order(id);
    expect(o.status).toBe('cancelled');
    expect(o.cancel_reason).toMatch(/Timed out/);
    const activity = await c.get('/ops/activity').expect(200);
    expect(activity.body.entries[0].action).toBe('Auto-cancelled an order');
  });

  it('opens an alert when dead letters wait, posts it to the webhook, and closes it when they clear', async () => {
    await t.close();
    const sent: object[] = [];
    t = await startApp({}, { alertSender: async (_url, payload) => (sent.push(payload), 'Delivered (200)') });
    const c = await t.signedIn();
    await c.put('/ops/settings', { alertWebhook: 'https://hooks.example.com/waybill' }).expect(200);
    await t.place('tok_break');
    await t.settle();
    for (let i = 0; i < 3; i++) await t.retryRound();
    const fired = await c.post('/ops/alerts/check', {}).expect(200);
    expect(fired.body.alerts[0]).toMatchObject({ rule: 'deadLetters', closedAt: null, delivery: 'Delivered (200)' });
    expect(sent[0]).toMatchObject({ source: 'waybill', status: 'firing', rule: 'deadLetters' });
    const dead = await c.get('/ops/dead-letters').expect(200);
    await c.post('/ops/queues/payments/discard', { ids: [dead.body.messages[0].messageId], reason: 'Simulated bug' }).expect(200);
    const cleared = await c.post('/ops/alerts/check', {}).expect(200);
    expect(cleared.body.alerts[0].closedAt).not.toBeNull();
    await c.put('/ops/settings', { alertWebhook: 'http://plain.example.com' }).expect(400);
  });

  it('keeps settings in the database and checks their limits', async () => {
    const c = await t.signedIn();
    const s = await c.put('/ops/settings', { maxReceives: 5, visibilityTimeoutSeconds: 10, burstSize: 7 }).expect(200);
    expect(s.body.settings).toMatchObject({ maxReceives: 5, visibilityTimeoutSeconds: 10, burstSize: 7 });
    expect((await c.get('/ops/queues').expect(200)).body.maxReceives).toBe(5);
    const bad = await c.put('/ops/settings', { stuckAfterMinutes: 5, autoCancelMinutes: 3 }).expect(400);
    expect(bad.body.fields.autoCancelMinutes).toMatch(/longer/);
    const log = await c.get('/ops/activity').expect(200);
    expect(log.body.entries[0]).toMatchObject({ action: 'Changed settings', userName: 'Ana Costa' });
  });

  it('lets each role do only its own part', async () => {
    const viewer = await addPerson(t, 'v@waybill.test', 'viewer');
    const operator = await addPerson(t, 'o@waybill.test', 'operator');
    await viewer.get('/orders').expect(200);
    const no = await viewer.post('/ops/restock', {}).expect(403);
    expect(no.body.message).toMatch(/viewer/);
    await operator.post('/ops/restock', {}).expect(200);
    await operator.put('/ops/settings', { paymentProviderDown: true }).expect(200);
    await operator.put('/ops/settings', { burstSize: 3 }).expect(400);
    await operator.get('/ops/users').expect(403);
    await operator.post('/ops/reset', { confirm: 'RESET' }).expect(403);
  });

  it('lets an admin add people, change roles and turn access off, but never remove the last admin', async () => {
    const admin = await t.signedIn();
    const me = (await admin.get('/auth/me').expect(200)).body.user;
    expect(me.role).toBe('admin');
    const created = await admin.post('/ops/users', { email: 'Kim@Waybill.test', name: 'Kim Lee', role: 'viewer', password: 'short' }).expect(400);
    expect(created.body.fields.password).toMatch(/10 characters/);
    const kim = await admin.post('/ops/users', { email: 'Kim@Waybill.test', name: 'Kim Lee', role: 'viewer', password: 'kim password 1' }).expect(201);
    expect(kim.body).toMatchObject({ email: 'kim@waybill.test', role: 'viewer', disabled: false });
    await admin.post('/ops/users', { email: 'kim@waybill.test', name: 'Kim', role: 'viewer', password: 'kim password 1' }).expect(409);
    const kimClient = t.client();
    await kimClient.post('/auth/sign-in', { email: 'kim@waybill.test', password: 'kim password 1' }).expect(200);
    await admin.patch(`/ops/users/${kim.body.id}`, { disabled: true }).expect(200);
    await kimClient.get('/orders').expect(401);
    await kimClient.post('/auth/sign-in', { email: 'kim@waybill.test', password: 'kim password 1' }).expect(401);
    const self = await admin.patch(`/ops/users/${me.id}`, { role: 'viewer' }).expect(400);
    expect(self.body.message).toMatch(/own admin/);
  });

  it('changes your own password and signs out your other sessions', async () => {
    const a = await t.signedIn();
    const b = await t.signedIn();
    const wrong = await a.post('/auth/password', { current: 'nope', next: 'a brand new pass' }).expect(401);
    expect(wrong.body.fields.current).toMatch(/current password/);
    await a.post('/auth/password', { current: 'correct horse 42', next: 'a brand new pass' }).expect(204);
    await a.get('/orders').expect(200);
    await b.get('/orders').expect(401);
  });

  it('edits stock but never below what open orders hold', async () => {
    const c = await t.signedIn();
    await c.put('/ops/settings', { paused: ['orders'] }).expect(200);
    await t.place('tok_approve', [{ productId: 'mug', qty: 3 }]);
    await t.settle();
    const low = await c.patch('/ops/products/mug', { stock: 2 }).expect(400);
    expect(low.body.fields.stock).toMatch(/At least 3/);
    const ok = await c.patch('/ops/products/mug', { stock: 40, restockLevel: 50 }).expect(200);
    expect(ok.body).toMatchObject({ stock: 40, reserved: 3, available: 37, restockLevel: 50 });
  });

  it('pages the event log both ways and finds an order by number', async () => {
    const c = await t.signedIn();
    for (let i = 0; i < 3; i++) await t.place();
    await t.settle();
    const first = await c.get('/ops/events?limit=5').expect(200);
    expect(first.body).toMatchObject({ newer: false, older: true });
    const next = await c.get(`/ops/events?limit=5&before=${first.body.events.at(-1).seq}`).expect(200);
    expect(next.body.newer).toBe(true);
    const back = await c.get(`/ops/events?limit=5&after=${next.body.events[0].seq}`).expect(200);
    expect(back.body.events.map((e: any) => e.seq)).toEqual(first.body.events.map((e: any) => e.seq));
    const two = await c.get('/ops/events?q=%232').expect(200);
    expect(new Set(two.body.events.map((e: any) => e.orderNumber))).toEqual(new Set([2]));
    expect((await c.get('/ops/events?q=abc').expect(200)).body.notFound).toMatch(/order number/);
  });

  it('shows metrics for 1 hour, 24 hours and 7 days, and the outbox', async () => {
    const c = await t.signedIn();
    await t.place();
    await t.place('tok_decline');
    await t.settle();
    const m = await c.get('/ops/metrics?range=24h').expect(200);
    expect(m.body.buckets).toHaveLength(24);
    expect(m.body.totals).toMatchObject({ placed: 2, good: 1, cancelled: 1, successRate: 0.5 });
    expect(m.body.cancelReasons[0].count).toBe(1);
    expect((await c.get('/ops/metrics?range=7d').expect(200)).body.buckets).toHaveLength(7);
    await c.get('/ops/metrics?range=1y').expect(400);
    await t.place();
    const outbox = await c.get('/ops/outbox').expect(200);
    expect(outbox.body.waiting).toBe(1);
    expect((await c.post('/ops/outbox/relay', {}).expect(200)).body.published).toBe(1);
  });

  it('resets the demo data only when RESET is typed', async () => {
    const c = await t.signedIn();
    await t.place();
    await t.settle();
    await c.post('/ops/reset', { confirm: 'reset' }).expect(400);
    await c.post('/ops/reset', { confirm: 'RESET' }).expect(200);
    const [{ n }] = await t.db.query<{ n: number }>('select count(*)::int as n from orders');
    expect(n).toBe(0);
    expect(await t.stock('mug')).toEqual({ stock: 10, reserved: 0 });
  });
});

describe('test store v2', () => {
  let t: TestApp;
  let c: TestClient;
  beforeEach(async () => {
    t = await startApp();
    c = t.client();
  });
  afterEach(async () => {
    await t.close();
  });

  it('shows refund and put-back steps, and a shipped step', async () => {
    const admin = await t.signedIn();
    const a = (await c.post('/store/orders', { customerName: 'Sam Okafor', card: 'tok_approve', lines: [{ productId: 'mug', qty: 1 }] }, { 'Idempotency-Key': 'store-aaaaaaa1' }).expect(202)).body.order.id;
    await t.settle();
    let track = await c.get(`/store/orders/${a}`).expect(200);
    expect(track.body.steps.at(-2)).toMatchObject({ label: 'Shipping', state: 'waiting' });
    expect(track.body.order.finished).toBe(false);
    await admin.post(`/orders/${a}/cancel`, {}).expect(200);
    await t.settle();
    track = await c.get(`/store/orders/${a}`).expect(200);
    expect(track.body.steps.map((s: any) => s.label)).toEqual(expect.arrayContaining(['Payment refunded', 'Items put back']));
    const inbox = await c.get(`/store/inbox?orders=${a}`).expect(200);
    expect(inbox.body.emails.find((e: any) => e.kind === 'cancelled').body).toMatch(/refunded in full/);
  });

  it('never says a card was charged when the order was cancelled first', async () => {
    const admin = await t.signedIn();
    await admin.put('/ops/settings', { paused: ['payments', 'inventory'] }).expect(200);
    const id = (await c.post('/store/orders', { customerName: 'Sam', card: 'tok_approve', lines: [{ productId: 'mug', qty: 1 }] }, { 'Idempotency-Key': 'store-aaaaaaa2' }).expect(202)).body.order.id;
    await t.settle();
    await admin.post(`/orders/${id}/cancel`, {}).expect(200);
    await admin.put('/ops/settings', { paused: [] }).expect(200);
    await t.settle();
    const track = await c.get(`/store/orders/${id}`).expect(200);
    expect(track.body.steps[1]).toMatchObject({ label: 'Payment not taken', state: 'skipped' });
    const inbox = await c.get('/store/inbox').expect(200);
    expect(inbox.body.emails[0].body).toMatch(/Nothing was taken from your card/);
  });

  it('finds an order by number and first name only', async () => {
    const id = (await c.post('/store/orders', { customerName: 'Sam Okafor', card: 'tok_approve', lines: [{ productId: 'mug', qty: 1 }] }, { 'Idempotency-Key': 'store-aaaaaaa3' }).expect(202)).body.order.id;
    expect((await c.post('/store/lookup', { number: 1, firstName: 'sam' }).expect(200)).body.id).toBe(id);
    await c.post('/store/lookup', { number: 1, firstName: 'Ana' }).expect(404);
    const bad = await c.post('/store/lookup', { number: '', firstName: '' }).expect(400);
    expect(Object.keys(bad.body.fields)).toEqual(expect.arrayContaining(['number', 'firstName']));
  });

  it('pages the inbox and filters it to this browser’s orders', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      ids.push((await c.post('/store/orders', { customerName: 'Sam', card: 'tok_approve', lines: [{ productId: 'mug', qty: 1 }] }, { 'Idempotency-Key': `store-bbbbbbb${i}` }).expect(202)).body.order.id);
    }
    await t.settle();
    const page = await c.get('/store/inbox?limit=2').expect(200);
    expect(page.body).toMatchObject({ total: 3 });
    expect(page.body.emails).toHaveLength(2);
    const mine = await c.get(`/store/inbox?orders=${ids[0]}`).expect(200);
    expect(mine.body.emails.map((e: any) => e.orderId)).toEqual([ids[0]]);
    expect((await c.get('/store/inbox?q=%232').expect(200)).body.emails[0].number).toBe(2);
  });

  it('answers too many tries in plain words', async () => {
    await t.close();
    t = await startApp({ STRICT_RATE_LIMIT_PER_MINUTE: '2' });
    c = t.client();
    for (let i = 0; i < 2; i++) await c.post('/auth/sign-in', { email: 'x@y.test', password: 'nope' }).expect(401);
    const r = await c.post('/auth/sign-in', { email: 'x@y.test', password: 'nope' }).expect(429);
    expect(r.body.message).toBe('Too many tries from here. Wait a minute, then try again.');
  });
});

describe('seed v2', () => {
  it('ends the history before now, with no order in the future', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'waybill-seed2-'));
    try {
      const now = new Date('2026-12-01T12:00:00Z');
      await seed({ env: { NODE_ENV: 'test', PGLITE_DIR: dir }, orders: 20, now, quiet: true });
      const db = createDb(undefined, dir);
      const [row] = await db.query<{ last: Date; first: Date }>('select max(created_at) as last, min(created_at) as first from orders');
      await db.close();
      expect(new Date(row.last).getTime()).toBeLessThan(now.getTime());
      expect(new Date(row.first).getTime()).toBeGreaterThanOrEqual(now.getTime() - 2 * 3600_000 - 60_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
