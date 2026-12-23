import { retriedNote } from '../src/store/store.controller';
import { startApp, TestApp } from './helpers';

const order = (overrides: object = {}) => ({
  customerName: 'Ana Costa',
  customerEmail: 'ana@example.com',
  card: 'tok_approve',
  lines: [{ productId: 'mug', qty: 2 }],
  ...overrides,
});

describe('API', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await startApp();
  });
  afterEach(async () => {
    await t.close();
  });

  describe('sign-in and access', () => {
    it('needs sign-in for the dashboard and every change', async () => {
      const c = t.client();
      await c.get('/orders').expect(401);
      await c.get('/ops/overview').expect(401);
      await c.post('/orders', order(), { 'Idempotency-Key': 'key-00000001' }).expect(401);
      await c.post('/auth/sign-in', { email: 'ana@waybill.test', password: 'wrong password' }).expect(401);
      const me = await c.get('/auth/me').expect(200);
      expect(me.body).toEqual({ user: null, publicDashboard: false });
    });

    it('rejects form posts and other sites (CSRF)', async () => {
      const c = await t.signedIn();
      await (c as any).agent.post('/api/ops/restock').set('Content-Type', 'application/x-www-form-urlencoded').send('a=1').expect(415);
      await (c as any).agent.post('/api/ops/restock').set('Content-Type', 'application/json').set('Origin', 'https://evil.example').send({}).expect(403);
    });

    it('lets visitors read but not change anything in the public demo', async () => {
      await t.close();
      t = await startApp({ PUBLIC_DASHBOARD: 'true' });
      const c = t.client();
      await c.get('/orders').expect(200);
      await c.get('/ops/queues').expect(200);
      await c.put('/ops/settings', { paymentProviderDown: true }).expect(401);
      await c.post('/ops/queues/payments/redrive', {}).expect(401);
    });
  });

  describe('orders', () => {
    it('accepts an order with 202, prices it from the catalogue, and replays the same key', async () => {
      const c = await t.signedIn();
      const first = await c.post('/orders', order({ totalCents: 1 }), { 'Idempotency-Key': 'checkout-123456' }).expect(202);
      expect(first.body.order).toMatchObject({ status: 'pending', totalCents: 3600, items: 2, source: 'api' });
      expect(first.headers.location).toBe(`/api/orders/${first.body.order.id}`);

      const again = await c.post('/orders', order(), { 'Idempotency-Key': 'checkout-123456' }).expect(200);
      expect(again.body).toMatchObject({ replayed: true, order: { id: first.body.order.id } });
      const clash = await c.post('/orders', order({ card: 'tok_decline' }), { 'Idempotency-Key': 'checkout-123456' }).expect(409);
      expect(clash.body.message).toMatch(/different order/);
      const [{ n }] = await t.db.query<{ n: number }>('select count(*)::int as n from orders');
      expect(n).toBe(1);
    });

    it('explains what is wrong with a bad order', async () => {
      const c = await t.signedIn();
      const missingKey = await c.post('/orders', order()).expect(400);
      expect(missingKey.body.fields['Idempotency-Key']).toMatch(/Idempotency-Key/);
      const bad = await c.post('/orders', order({ card: '4242424242424242', lines: [{ productId: 'mug', qty: 0 }] }), { 'Idempotency-Key': 'key-00000002' }).expect(400);
      expect(Object.keys(bad.body.fields)).toEqual(expect.arrayContaining(['card', 'lines.0.qty']));
      await c.post('/orders', order({ lines: [{ productId: 'nope', qty: 1 }] }), { 'Idempotency-Key': 'key-00000003' }).expect(404);
    });

    it('shows the timeline with every delivery, then ships the order', async () => {
      const c = await t.signedIn();
      const placed = await c.post('/orders', order({ card: 'tok_flaky' }), { 'Idempotency-Key': 'key-00000004' }).expect(202);
      const id = placed.body.order.id;
      await t.settle();
      await t.retryRound();
      await t.retryRound();

      const detail = await c.get(`/orders/${id}`).expect(200);
      expect(detail.body.order.status).toBe('confirmed');
      expect(detail.body.order.customerEmail).toBeUndefined();
      const placedEvent = detail.body.timeline.find((e: any) => e.type === 'order.placed');
      const payments = placedEvent.deliveries.filter((d: any) => d.consumer === 'payments');
      expect(payments.map((d: any) => d.outcome)).toEqual(['failed', 'failed', 'ok']);
      expect(payments[0].error).toMatch(/timed out/);
      expect(detail.body.payment).toMatchObject({ status: 'authorized', amountCents: 3600 });

      await c.post(`/orders/${id}/ship`, {}).expect(200);
      await c.post(`/orders/${id}/ship`, {}).expect(409);
      await t.settle();
      const list = await c.get('/orders?status=shipped').expect(200);
      expect(list.body.total).toBe(1);
      const byNumber = await c.get(`/orders?q=%23${detail.body.order.number}`).expect(200);
      expect(byNumber.body.orders[0].id).toBe(id);
    });
  });

  describe('operations', () => {
    it('reports queue depths, dead letters with their last error, and redrives them', async () => {
      const c = await t.signedIn();
      await c.put('/ops/settings', { paymentProviderDown: true, holdWhileProviderDown: false }).expect(200);
      await t.place();
      await t.settle();
      for (let i = 0; i < 3; i++) await t.retryRound();

      const queues = await c.get('/ops/queues').expect(200);
      const payments = queues.body.queues.find((q: any) => q.queue === 'payments');
      expect(payments).toMatchObject({ label: 'Payments', deadLetters: 1, subscribes: ['order.placed', 'order.cancelled', 'order.shipped'] });
      expect(queues.body.settings.paymentProviderDown).toBe(true);

      const dead = await c.get('/ops/queues/payments/dead-letters').expect(200);
      expect(dead.body.messages).toHaveLength(1);
      expect(dead.body.messages[0]).toMatchObject({ event: { type: 'order.placed' }, orderNumber: 1, receiveCount: 3 });
      expect(dead.body.messages[0].lastError).toMatch(/unavailable/);

      await c.put('/ops/settings', { paymentProviderDown: false }).expect(200);
      expect((await c.post('/ops/queues/payments/redrive', {}).expect(200)).body).toEqual({ moved: 1 });
      await t.settle();
      const overview = await c.get('/ops/overview').expect(200);
      expect(overview.body.today).toMatchObject({ total: 1, confirmed: 1, successRate: 1 });
      expect(overview.body.deadLetters).toBe(0);
      expect(overview.body.failedAttempts24h).toBe(3);
      expect(overview.body.series).toHaveLength(30);
      await c.get('/ops/queues/nope/dead-letters').expect(400);
      await c.post('/ops/queues/payments/discard', { ids: [] }).expect(400);
    });

    it('pauses and resumes a worker, and lists the event log', async () => {
      const c = await t.signedIn();
      expect((await c.put('/ops/settings', { paused: ['orders'] }).expect(200)).body.paused).toEqual(['orders']);
      const id = await t.place();
      await t.settle();
      expect((await t.order(id)).status).toBe('pending');
      await c.put('/ops/settings', { paused: [] }).expect(200);
      await t.settle();
      expect((await t.order(id)).status).toBe('confirmed');

      const log = await c.get(`/ops/events?orderId=${id}`).expect(200);
      expect(log.body.events[0].type).toBe('email.sent');
      expect(log.body.events.at(-1).type).toBe('order.placed');
      const types = await c.get('/ops/events?type=order.confirmed').expect(200);
      expect(types.body.events).toHaveLength(1);
    });
  });

  describe('test store', () => {
    it('lists products and cards, takes an order without sign-in, and tracks it', async () => {
      const c = t.client();
      const shop = await c.get('/store/products').expect(200);
      expect(shop.body.products.map((p: any) => p.id)).toEqual(['mug', 'pen', 'kettle']);
      expect(shop.body.cards.map((x: any) => x.token)).toContain('tok_break');

      const placed = await c.post('/store/orders', { customerName: 'Sam', card: 'tok_decline', lines: [{ productId: 'pen', qty: 1 }] }, { 'Idempotency-Key': 'store-abcdef12' }).expect(202);
      const id = placed.body.order.id;
      await t.settle();
      const track = await c.get(`/store/orders/${id}`).expect(200);
      expect(track.body.order.status).toBe('cancelled');
      expect(track.body.steps.map((s: any) => [s.label, s.state])).toEqual([
        ['Order received', 'done'],
        ['Payment declined', 'failed'],
        ['Items set aside', 'done'],
        ['Order cancelled', 'failed'],
        ['Items put back', 'done'],
        ['Email to you', 'done'],
      ]);
      expect(track.body.order.finished).toBe(true);
      expect(track.body.order.firstName).toBe('Sam');
      expect(track.body.order).not.toHaveProperty('customerEmail');
      const inbox = await c.get('/store/inbox').expect(200);
      expect(inbox.body.address).toBe('shopper@example.com');
      expect(inbox.body.emails[0].subject).toMatch(/cancelled/);
      // Only the store's demo address shows in the inbox, never an API customer's.
      await t.place();
      await t.settle();
      expect((await c.get('/store/inbox').expect(200)).body.emails).toHaveLength(1);
    });

    it('bursts a batch of orders and caps how many the store takes per hour', async () => {
      await t.close();
      t = await startApp({ BURST_SIZE: '5', STORE_HOURLY_CAP: '8' });
      const c = t.client();
      expect((await c.post('/store/burst', {}).expect(202)).body.placed).toBe(5);
      await c.post('/store/burst', {}).expect(429);
      await t.settle();
      const [{ n }] = await t.db.query<{ n: number }>(`select count(*)::int as n from orders where source = 'burst'`);
      expect(n).toBe(5);
    });

    it('can be switched off', async () => {
      await t.close();
      t = await startApp({ STORE: 'false' });
      await t.client().get('/store/products').expect(404);
    });
  });
});

describe('tracking page wording', () => {
  it('says how many times the test provider failed before it worked', () => {
    expect(retriedNote(1)).toBe('The test provider failed once, so we tried again. Second try worked.');
    expect(retriedNote(2)).toBe('The test provider failed twice, so we tried again. Third try worked.');
    expect(retriedNote(7)).toBe('The test provider failed 7 times, so we tried again. Try 8 worked.');
  });
});
