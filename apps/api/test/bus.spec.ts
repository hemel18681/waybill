import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AwsBus, Sender } from '../src/bus/aws.bus';
import { MemoryBus } from '../src/bus/memory.bus';
import { ManualClock } from '../src/common/clock';
import { EVENT_TYPES, newEnvelope, parseEnvelope } from '../src/events/envelope';
import { QUEUES, queuesFor, ROUTING } from '../src/events/routing';

const ORDER = '7f3c1d9e-2b4a-4c8e-9a1f-0d2e3b4c5a6f';
const T0 = new Date('2026-12-01T09:00:00Z');

describe('event envelope', () => {
  it('round-trips through JSON and keeps the chain of causes', () => {
    const placed = newEnvelope({ type: 'order.placed', orderId: ORDER, producer: 'api', data: { card: 'tok_approve' }, occurredAt: T0 });
    const paid = newEnvelope({ type: 'payment.authorized', orderId: ORDER, producer: 'payments', data: {}, occurredAt: T0, causedBy: placed });
    expect(parseEnvelope(JSON.stringify(paid))).toEqual(paid);
    expect(paid.correlationId).toBe(ORDER);
    expect(paid.causationId).toBe(placed.id);
  });

  it('rejects bodies that are not events, so they dead-letter instead of half-running', () => {
    expect(() => parseEnvelope('not json')).toThrow(/not JSON/);
    expect(() => parseEnvelope(JSON.stringify({ type: 'order.placed' }))).toThrow(/Not a valid event/);
    const bad = { ...newEnvelope({ type: 'order.placed', orderId: ORDER, producer: 'api', data: {}, occurredAt: T0 }), type: 'order.exploded' };
    expect(() => parseEnvelope(JSON.stringify(bad))).toThrow(/type/);
  });
});

describe('routing', () => {
  it('matches infra/routing.json, which Terraform and the LocalStack script read', () => {
    const file = JSON.parse(readFileSync(resolve(__dirname, '../../../infra/routing.json'), 'utf8'));
    expect(file).toEqual(Object.fromEntries(QUEUES.map((q) => [q, [...ROUTING[q]]])));
  });

  it('only routes known event types, and order.placed fans out to payments and stock', () => {
    for (const q of QUEUES) for (const t of ROUTING[q]) expect(EVENT_TYPES).toContain(t);
    expect(queuesFor('order.placed')).toEqual(['payments', 'inventory']);
    expect(queuesFor('order.cancelled')).toEqual(['payments', 'inventory', 'notifications']);
    expect(queuesFor('email.sent')).toEqual([]);
  });
});

describe('MemoryBus', () => {
  const event = () => newEnvelope({ type: 'order.placed', orderId: ORDER, producer: 'api', data: {}, occurredAt: T0 });

  it('fans out by type, hides a received message until its timeout, and deletes on ack', async () => {
    const clock = new ManualClock(T0);
    const bus = new MemoryBus(clock, { visibilityTimeoutMs: 30_000, maxReceives: 3 });
    await bus.publish([event()]);
    expect((await bus.stats()).map((s) => [s.queue, s.visible])).toEqual([
      ['payments', 1],
      ['inventory', 1],
      ['orders', 0],
      ['notifications', 0],
    ]);
    const [m] = await bus.receive('payments', 10);
    expect(m.receiveCount).toBe(1);
    expect(await bus.receive('payments', 10)).toHaveLength(0);
    expect((await bus.stats())[0]).toMatchObject({ visible: 0, inFlight: 1 });
    clock.advance(0.6);
    const [again] = await bus.receive('payments', 10);
    expect(again.receiveCount).toBe(2);
    // The first receipt is stale now and deletes nothing, as in SQS.
    await bus.ack('payments', m);
    expect((await bus.stats())[0].inFlight).toBe(1);
    await bus.ack('payments', again);
    expect((await bus.stats())[0]).toMatchObject({ visible: 0, inFlight: 0 });
  });

  it('moves a message to the dead-letter queue after maxReceives, and redrive resets its count', async () => {
    const clock = new ManualClock(T0);
    const bus = new MemoryBus(clock, { visibilityTimeoutMs: 1000, maxReceives: 2 });
    await bus.publish([event()]);
    await bus.receive('inventory', 1);
    clock.advance(1);
    await bus.receive('inventory', 1);
    clock.advance(1);
    expect(await bus.receive('inventory', 1)).toHaveLength(0);
    const dead = await bus.deadLetters('inventory', 10);
    expect(dead).toHaveLength(1);
    expect(dead[0].receiveCount).toBe(2);

    expect(await bus.redrive('inventory', [])).toBe(1);
    const [m] = await bus.receive('inventory', 1);
    expect(m.receiveCount).toBe(1);
  });
});

/** Records every SDK command and answers like SQS/SNS would. */
class FakeAws implements Sender {
  sent: { name: string; input: any }[] = [];
  answers: Record<string, (input: any) => any> = {};
  async send(command: any) {
    const name = command.constructor.name;
    this.sent.push({ name, input: command.input });
    return this.answers[name]?.(command.input) ?? {};
  }
}

describe('AwsBus', () => {
  function make() {
    const sns = new FakeAws();
    const sqs = new FakeAws();
    sqs.answers.GetQueueUrlCommand = (i) => ({ QueueUrl: `https://sqs.local/000000000000/${i.QueueName}` });
    const bus = new AwsBus({ topicArn: 'arn:aws:sns:us-east-1:000000000000:waybill-events', queuePrefix: 'waybill-', sns, sqs });
    return { sns, sqs, bus };
  }

  it('publishes in batches of 10 with a type attribute for the filter policies, and reports partial success', async () => {
    const { sns, bus } = make();
    const events = Array.from({ length: 12 }, () => newEnvelope({ type: 'stock.reserved', orderId: ORDER, producer: 'inventory', data: {}, occurredAt: T0 }));
    sns.answers.PublishBatchCommand = (i) => ({ Successful: i.PublishBatchRequestEntries.slice(1).map((e: any) => ({ Id: e.Id })) });
    const ok = await bus.publish(events);
    expect(sns.sent.map((s) => s.input.PublishBatchRequestEntries.length)).toEqual([10, 2]);
    const entry = sns.sent[0].input.PublishBatchRequestEntries[0];
    expect(entry.MessageAttributes.type).toEqual({ DataType: 'String', StringValue: 'stock.reserved' });
    expect(JSON.parse(entry.Message).id).toBe(events[0].id);
    // The first entry of each batch failed: those two stay in the outbox.
    expect(ok).toHaveLength(10);
    expect(ok).not.toContain(events[0].id);
    expect(ok).not.toContain(events[10].id);
  });

  it('receives with the receive count and long polling, and reads queue depths', async () => {
    const { sqs, bus } = make();
    sqs.answers.ReceiveMessageCommand = () => ({
      Messages: [{ MessageId: 'm1', ReceiptHandle: 'r1', Body: '{}', Attributes: { ApproximateReceiveCount: '3', SentTimestamp: String(T0.getTime()) } }],
    });
    const [m] = await bus.receive('payments', 10, 10);
    expect(m).toMatchObject({ messageId: 'm1', receipt: 'r1', receiveCount: 3 });
    const receive = sqs.sent.find((s) => s.name === 'ReceiveMessageCommand')!.input;
    expect(receive).toMatchObject({ QueueUrl: 'https://sqs.local/000000000000/waybill-payments', WaitTimeSeconds: 10 });

    sqs.answers.GetQueueAttributesCommand = (i) =>
      i.QueueUrl.endsWith('-dlq') ? { Attributes: { ApproximateNumberOfMessages: '2' } } : { Attributes: { ApproximateNumberOfMessages: '5', ApproximateNumberOfMessagesNotVisible: '1' } };
    const stats = await bus.stats();
    expect(stats[0]).toEqual({ queue: 'payments', visible: 5, inFlight: 1, deadLetters: 2, oldestAgeMs: null });
  });

  it('redrives everything with a message move task, and single messages by re-sending them', async () => {
    const { sqs, bus } = make();
    sqs.answers.GetQueueAttributesCommand = (i) => ({ Attributes: { QueueArn: `arn:${i.QueueUrl.split('/').pop()}`, ApproximateNumberOfMessages: '4' } });
    expect(await bus.redrive('orders', [])).toBe(4);
    expect(sqs.sent.find((s) => s.name === 'StartMessageMoveTaskCommand')!.input).toEqual({ SourceArn: 'arn:waybill-orders-dlq', DestinationArn: 'arn:waybill-orders' });

    let served = false;
    sqs.answers.ReceiveMessageCommand = () => {
      if (served) return { Messages: [] };
      served = true;
      return { Messages: [{ MessageId: 'a', ReceiptHandle: 'ra', Body: 'A' }, { MessageId: 'b', ReceiptHandle: 'rb', Body: 'B' }] };
    };
    expect(await bus.redrive('orders', ['b'])).toBe(1);
    expect(sqs.sent.find((s) => s.name === 'SendMessageCommand')!.input).toEqual({ QueueUrl: 'https://sqs.local/000000000000/waybill-orders', MessageBody: 'B' });
    expect(sqs.sent.find((s) => s.name === 'DeleteMessageBatchCommand')!.input.Entries).toEqual([{ Id: '0', ReceiptHandle: 'rb' }]);
  });
});
