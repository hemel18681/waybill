import type { SQSEvent } from 'aws-lambda';
import { MemoryBus } from '../src/bus/memory.bus';
import { relay, sqsHandler, useDeps } from '../src/lambda/handlers';
import { startApp, TestApp } from './helpers';

function sqsEvent(records: { id: string; body: string; count?: number }[]): SQSEvent {
  return {
    Records: records.map((r) => ({
      messageId: r.id,
      receiptHandle: `rh-${r.id}`,
      body: r.body,
      attributes: { ApproximateReceiveCount: String(r.count ?? 1), SentTimestamp: '0', SenderId: 'x', ApproximateFirstReceiveTimestamp: '0' },
      messageAttributes: {},
      md5OfBody: '',
      eventSource: 'aws:sqs',
      eventSourceARN: 'arn:aws:sqs:us-east-1:000000000000:waybill-payments',
      awsRegion: 'us-east-1',
    })),
  };
}

describe('Lambda handlers', () => {
  let t: TestApp;
  let bus: MemoryBus;
  beforeEach(async () => {
    t = await startApp();
    bus = t.bus as MemoryBus;
    useDeps({ db: t.db, bus });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    useDeps(null);
    jest.restoreAllMocks();
    await t.close();
  });

  it('reports only the failed messages of a batch, and publishes what the good ones wrote', async () => {
    const good = await t.place('tok_approve');
    const broken = await t.place('tok_break');
    const events = await t.db.query<Record<string, any>>(`select * from events where type = 'order.placed' order by seq`);
    const body = (e: Record<string, any>) =>
      JSON.stringify({ id: e.id, type: e.type, version: 1, orderId: e.order_id, producer: e.producer, correlationId: e.correlation_id, causationId: null, occurredAt: new Date(e.occurred_at).toISOString(), data: e.data });

    const result = await sqsHandler('payments')(sqsEvent([
      { id: 'm-good', body: body(events[0]) },
      { id: 'm-bad', body: body(events[1]) },
      { id: 'm-junk', body: 'hello' },
    ]));
    expect(result.batchItemFailures).toEqual([{ itemIdentifier: 'm-bad' }, { itemIdentifier: 'm-junk' }]);

    const [payment] = await t.db.query<{ status: string }>('select status from payments where order_id = $1', [good]);
    expect(payment.status).toBe('authorized');
    expect(await t.db.query('select 1 from payments where order_id = $1', [broken])).toHaveLength(0);
    // payment.authorized went out straight away (the relay ran after the batch), along with the two order.placed.
    const [{ waiting }] = await t.db.query<{ waiting: number }>('select count(*)::int as waiting from events where published_at is null');
    expect(waiting).toBe(0);
    expect((await bus.stats()).find((s) => s.queue === 'orders')?.visible).toBe(1);
  });

  it('passes the SQS receive count through as the attempt number', async () => {
    const id = await t.place('tok_flaky');
    const [e] = await t.db.query<Record<string, any>>(`select * from events where order_id = $1`, [id]);
    const body = JSON.stringify({ id: e.id, type: e.type, version: 1, orderId: id, producer: 'api', correlationId: id, causationId: null, occurredAt: new Date(e.occurred_at).toISOString(), data: e.data });
    expect((await sqsHandler('payments')(sqsEvent([{ id: 'm', body, count: 2 }]))).batchItemFailures).toHaveLength(1);
    expect((await sqsHandler('payments')(sqsEvent([{ id: 'm', body, count: 3 }]))).batchItemFailures).toHaveLength(0);
  });

  it('the scheduled relay publishes whatever is left in the outbox', async () => {
    await t.place();
    await t.place();
    expect(await relay()).toEqual({ published: 2 });
    expect(await relay()).toEqual({ published: 0 });
  });
});
