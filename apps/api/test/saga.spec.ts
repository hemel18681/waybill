import { startApp, TestApp } from './helpers';

/**
 * The whole pipeline end to end on the in-memory bus: API → outbox → SNS fan-out → SQS → workers.
 * Each test checks the order, every service's own record and the stock, not just one status.
 */
describe('order saga', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await startApp();
  });
  afterEach(async () => {
    await t.close();
  });

  it('confirms an order when payment and stock both succeed, and sends one email', async () => {
    const id = await t.place('tok_approve', [{ productId: 'mug', qty: 2 }]);
    expect((await t.order(id)).status).toBe('pending');
    await t.settle();

    const order = await t.order(id);
    expect(order.status).toBe('confirmed');
    expect(order.payment_state).toBe('authorized');
    expect(order.stock_state).toBe('reserved');
    expect(await t.stock('mug')).toEqual({ stock: 10, reserved: 2 });
    const [payment] = await t.db.query<{ status: string; amount_cents: number }>('select status, amount_cents from payments where order_id = $1', [id]);
    expect(payment).toEqual({ status: 'authorized', amount_cents: 3600 });
    const emails = await t.db.query<{ kind: string; subject: string }>('select kind, subject from emails where order_id = $1', [id]);
    expect(emails).toHaveLength(1);
    expect(emails[0].kind).toBe('confirmed');

    const types = (await t.db.query<{ type: string }>('select type from events where order_id = $1 order by seq', [id])).map((e) => e.type);
    expect(types[0]).toBe('order.placed');
    expect(types).toEqual(expect.arrayContaining(['payment.authorized', 'stock.reserved', 'order.confirmed', 'email.sent']));
    const [{ unpublished }] = await t.db.query<{ unpublished: number }>('select count(*)::int as unpublished from events where published_at is null');
    expect(unpublished).toBe(0);
  });

  it('cancels a declined order and gives the reserved stock back', async () => {
    const id = await t.place('tok_decline', [{ productId: 'pen', qty: 3 }]);
    await t.settle();
    const order = await t.order(id);
    expect(order.status).toBe('cancelled');
    expect(order.cancel_reason).toMatch(/declined/);
    expect(await t.stock('pen')).toEqual({ stock: 10, reserved: 0 });
    const [hold] = await t.db.query<{ status: string }>('select status from stock_holds where order_id = $1', [id]);
    expect(hold.status).toBe('released');
    const [email] = await t.db.query<{ kind: string }>('select kind from emails where order_id = $1', [id]);
    expect(email.kind).toBe('cancelled');
  });

  it('refunds the payment when stock runs out', async () => {
    const first = await t.place('tok_approve', [{ productId: 'kettle', qty: 1 }]);
    await t.settle();
    const second = await t.place('tok_approve', [{ productId: 'kettle', qty: 1 }]);
    await t.settle();
    expect((await t.order(first)).status).toBe('confirmed');
    const order = await t.order(second);
    expect(order.status).toBe('cancelled');
    expect(order.cancel_reason).toBe('Out of stock: Kettle');
    const [payment] = await t.db.query<{ status: string }>('select status from payments where order_id = $1', [second]);
    expect(payment.status).toBe('refunded');
    expect(await t.stock('kettle')).toEqual({ stock: 1, reserved: 1 });
  });

  it('reserves all lines or none', async () => {
    const id = await t.place('tok_approve', [
      { productId: 'mug', qty: 1 },
      { productId: 'kettle', qty: 2 },
    ]);
    await t.settle();
    expect((await t.order(id)).status).toBe('cancelled');
    expect(await t.stock('mug')).toEqual({ stock: 10, reserved: 0 });
    expect(await t.db.query('select * from reservations where order_id = $1', [id])).toHaveLength(0);
  });

  it('retries a flaky card and charges it once', async () => {
    const id = await t.place('tok_flaky');
    const first = await t.settle();
    expect(first.failed).toBe(1);
    expect((await t.order(id)).status).toBe('pending');
    await t.retryRound();
    expect((await t.order(id)).status).toBe('pending');
    await t.retryRound();
    expect((await t.order(id)).status).toBe('confirmed');

    const runs = await t.db.query<{ attempt: number; outcome: string }>(
      `select attempt, outcome from handler_runs where consumer = 'payments' and order_id = $1 order by id`,
      [id],
    );
    expect(runs).toEqual([
      { attempt: 1, outcome: 'failed' },
      { attempt: 2, outcome: 'failed' },
      { attempt: 3, outcome: 'ok' },
    ]);
    const [{ n }] = await t.db.query<{ n: number }>('select count(*)::int as n from provider_charges');
    expect(n).toBe(1);
  });

  it('waits on the slow card without holding up other orders', async () => {
    const slow = await t.place('tok_slow');
    const quick = await t.place('tok_approve');
    await t.settle();
    expect(t.sleeps).toContain(4000);
    expect((await t.order(slow)).status).toBe('confirmed');
    expect((await t.order(quick)).status).toBe('confirmed');
  });

  it('parks a breaking message in the dead-letter queue after 3 tries, and Discard drops it', async () => {
    const id = await t.place('tok_break');
    await t.settle();
    await t.retryRound();
    await t.retryRound();
    await t.retryRound();
    const dead = await t.bus.deadLetters('payments', 10);
    expect(dead).toHaveLength(1);
    expect((await t.bus.stats()).find((s) => s.queue === 'payments')?.deadLetters).toBe(1);
    expect((await t.order(id)).status).toBe('pending');
    // Stock was reserved by the other half and waits for the decision.
    expect(await t.stock('mug')).toEqual({ stock: 10, reserved: 1 });

    const body = JSON.parse(dead[0].body);
    expect(body.data.card).toBe('tok_break');

    const runs = await t.db.query<{ outcome: string }>(`select outcome from handler_runs where consumer = 'payments' and order_id = $1`, [id]);
    expect(runs.map((r) => r.outcome)).toEqual(['failed', 'failed', 'failed']);

    // Redrive sends it back with a fresh count; it fails again because the card still breaks.
    expect(await t.bus.redrive('payments', [dead[0].messageId])).toBe(1);
    expect((await t.settle()).failed).toBe(1);
    for (let i = 0; i < 3; i++) await t.retryRound();
    const again = await t.bus.deadLetters('payments', 10);
    expect(again).toHaveLength(1);

    expect(await t.bus.discard('payments', [again[0].messageId])).toBe(1);
    expect(await t.bus.deadLetters('payments', 10)).toHaveLength(0);
  });

  it('waits without using tries while the provider is off, then pays once it is back', async () => {
    await t.db.query(`insert into settings (key, value) values ('payment_provider_down', 'true')`);
    const a = await t.place();
    await t.settle();
    for (let i = 0; i < 6; i++) await t.retryRound();
    expect(await t.bus.deadLetters('payments', 10)).toHaveLength(0);
    expect((await t.order(a)).status).toBe('pending');
    const [{ failed }] = await t.db.query<{ failed: number }>(`select count(*)::int as failed from handler_runs where outcome = 'failed'`);
    expect(failed).toBe(0);

    await t.db.query(`update settings set value = 'false' where key = 'payment_provider_down'`);
    await t.retryRound();
    expect((await t.order(a)).status).toBe('confirmed');
  });

  it('dead-letters payments while the provider is off when waiting is turned off, and retries them after', async () => {
    await t.db.query(`insert into settings (key, value) values ('payment_provider_down', 'true'), ('hold_while_provider_down', 'false')`);
    const a = await t.place();
    const b = await t.place();
    await t.settle();
    for (let i = 0; i < 3; i++) await t.retryRound();
    expect(await t.bus.deadLetters('payments', 10)).toHaveLength(2);

    await t.db.query(`update settings set value = 'false' where key = 'payment_provider_down'`);
    expect(await t.bus.redrive('payments', [])).toBe(2);
    await t.settle();
    expect((await t.order(a)).status).toBe('confirmed');
    expect((await t.order(b)).status).toBe('confirmed');
    const errors = await t.db.query<{ error: string }>(`select error from handler_runs where outcome = 'failed' limit 1`);
    expect(errors[0].error).toMatch(/unavailable/);
  });

  it('holds messages while a worker is paused and drains them on resume', async () => {
    await t.db.query(`insert into settings (key, value) values ('paused', '["notifications"]')`);
    const id = await t.place();
    await t.settle();
    expect((await t.order(id)).status).toBe('confirmed');
    expect(await t.db.query('select 1 from emails')).toHaveLength(0);
    expect((await t.bus.stats()).find((s) => s.queue === 'notifications')?.visible).toBe(1);

    await t.db.query(`update settings set value = '[]' where key = 'paused'`);
    await t.settle();
    expect(await t.db.query('select 1 from emails')).toHaveLength(1);
  });

  it('ignores a duplicate delivery of the same event', async () => {
    const id = await t.place();
    await t.settle();
    const [placed] = await t.db.query<Record<string, any>>(`select * from events where order_id = $1 and type = 'order.placed'`, [id]);
    // Publish the same event again, as SNS or a relay that crashed before marking it might.
    await t.bus.publish([
      {
        id: placed.id,
        type: 'order.placed',
        version: 1,
        orderId: id,
        producer: 'api',
        correlationId: placed.correlation_id,
        causationId: null,
        occurredAt: new Date(placed.occurred_at).toISOString(),
        data: placed.data,
      },
    ]);
    const second = await t.settle();
    expect(second.duplicate).toBe(2);
    expect(await t.stock('mug')).toEqual({ stock: 10, reserved: 1 });
    const [{ n }] = await t.db.query<{ n: number }>('select count(*)::int as n from payments');
    expect(n).toBe(1);
  });

  it('ships a confirmed order: captures the payment and takes the stock for good', async () => {
    const id = await t.place('tok_approve', [{ productId: 'pen', qty: 2 }]);
    await t.settle();
    await t.orders.ship(id);
    await t.settle();
    expect((await t.order(id)).status).toBe('shipped');
    expect(await t.stock('pen')).toEqual({ stock: 8, reserved: 0 });
    const [payment] = await t.db.query<{ status: string }>('select status from payments where order_id = $1', [id]);
    expect(payment.status).toBe('captured');
    const kinds = (await t.db.query<{ kind: string }>('select kind from emails where order_id = $1 order by sent_at, kind', [id])).map((e) => e.kind);
    expect(kinds.sort()).toEqual(['confirmed', 'shipped']);
  });

  it('refunds and releases when an operator cancels a confirmed order', async () => {
    const id = await t.place();
    await t.settle();
    await t.orders.cancel(id, null);
    await t.settle();
    const order = await t.order(id);
    expect(order.status).toBe('cancelled');
    expect(order.cancel_reason).toBe('Cancelled by an operator');
    const [payment] = await t.db.query<{ status: string }>('select status from payments where order_id = $1', [id]);
    expect(payment.status).toBe('refunded');
    expect(await t.stock('mug')).toEqual({ stock: 10, reserved: 0 });
    await expect(t.orders.ship(id)).rejects.toThrow(/already cancelled, so it can't be shipped/);
  });

  it('never charges an order that was cancelled before payments saw it', async () => {
    await t.db.query(`insert into settings (key, value) values ('paused', '["payments"]')`);
    const id = await t.place();
    await t.settle();
    await t.orders.cancel(id, 'Customer changed their mind');
    await t.settle();
    // payments now sees order.placed and order.cancelled; whichever comes first, nothing is charged.
    await t.db.query(`update settings set value = '[]' where key = 'paused'`);
    await t.settle();
    const [payment] = await t.db.query<{ status: string }>('select status from payments where order_id = $1', [id]);
    expect(['voided', 'refunded']).toContain(payment.status);
    expect((await t.order(id)).status).toBe('cancelled');
    expect(await t.stock('mug')).toEqual({ stock: 10, reserved: 0 });
  });

  it('publishes events a crash left in the outbox on the next sweep', async () => {
    const original = t.bus.publish.bind(t.bus);
    let down = true;
    t.bus.publish = async (events) => {
      if (down) throw new Error('SNS unreachable');
      return original(events);
    };
    const id = await t.place();
    await t.pipeline.relay();
    const [row] = await t.db.query<{ published_at: Date | null; publish_attempts: number }>(`select published_at, publish_attempts from events where order_id = $1`, [id]);
    expect(row.published_at).toBeNull();
    expect(row.publish_attempts).toBeGreaterThanOrEqual(1);

    down = false;
    await t.settle();
    expect((await t.order(id)).status).toBe('confirmed');
  });
});
