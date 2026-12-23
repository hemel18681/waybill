import { randomUUID } from 'node:crypto';
import type { Clock } from '../common/clock';
import type { Envelope } from '../events/envelope';
import { QUEUES, QueueName, queuesFor } from '../events/routing';
import type { DeadLetter, MessageBus, QueueStats, ReceivedMessage } from './bus';

interface Stored {
  messageId: string;
  body: string;
  sentAt: Date;
  receiveCount: number;
  visibleAt: number;
  receipt: string | null;
}

/**
 * SNS fan-out and SQS queues inside the process, with the parts of their behaviour the app relies on:
 * filter by event type, at-least-once delivery, a visibility timeout, a receive count, and a move to
 * the dead-letter queue when a message is received more than `maxReceives` times (the SQS redrive
 * policy). Time comes from the injected clock, so tests can jump past a visibility timeout.
 */
export class MemoryBus implements MessageBus {
  readonly kind = 'memory' as const;
  private readonly queues = new Map<QueueName, { live: Stored[]; dead: Stored[] }>();

  constructor(
    private readonly clock: Clock,
    private options: { visibilityTimeoutMs: number; maxReceives: number },
  ) {
    for (const q of QUEUES) this.queues.set(q, { live: [], dead: [] });
  }

  async publish(events: Envelope[]): Promise<string[]> {
    const now = this.clock.now();
    for (const e of events) {
      for (const q of queuesFor(e.type)) {
        this.q(q).live.push({ messageId: randomUUID(), body: JSON.stringify(e), sentAt: now, receiveCount: 0, visibleAt: now.getTime(), receipt: null });
      }
    }
    return events.map((e) => e.id);
  }

  async receive(queue: QueueName, max: number): Promise<ReceivedMessage[]> {
    const q = this.q(queue);
    const now = this.clock.now().getTime();
    const out: ReceivedMessage[] = [];
    for (const m of [...q.live]) {
      if (out.length >= max) break;
      if (m.visibleAt > now) continue;
      if (m.receiveCount >= this.options.maxReceives) {
        // Same rule as an SQS redrive policy: received too often without being deleted.
        q.live.splice(q.live.indexOf(m), 1);
        m.receipt = null;
        q.dead.push(m);
        continue;
      }
      m.receiveCount += 1;
      m.visibleAt = now + this.options.visibilityTimeoutMs;
      m.receipt = randomUUID();
      out.push({ messageId: m.messageId, receipt: m.receipt, body: m.body, receiveCount: m.receiveCount, sentAt: m.sentAt });
    }
    return out;
  }

  async ack(queue: QueueName, message: ReceivedMessage): Promise<void> {
    const q = this.q(queue);
    const i = q.live.findIndex((m) => m.messageId === message.messageId && m.receipt === message.receipt);
    // A stale receipt (the message timed out and went to someone else) deletes nothing, as in SQS.
    if (i >= 0) q.live.splice(i, 1);
  }

  /** The message becomes visible again when its visibility timeout ends. A held message gets its try back. */
  async fail(queue: QueueName, message: ReceivedMessage, options: { countTry?: boolean } = {}): Promise<void> {
    if (options.countTry !== false) return;
    const m = this.q(queue).live.find((x) => x.messageId === message.messageId && x.receipt === message.receipt);
    if (m && m.receiveCount > 0) m.receiveCount -= 1;
  }

  /** Settings can change the timeout and the number of tries while the app runs (memory bus only). */
  configure(options: Partial<{ visibilityTimeoutMs: number; maxReceives: number }>) {
    this.options = { ...this.options, ...options };
  }

  get limits() {
    return { ...this.options };
  }

  async purge(queue: QueueName): Promise<void> {
    this.queues.set(queue, { live: [], dead: [] });
  }

  async stats(): Promise<QueueStats[]> {
    const now = this.clock.now().getTime();
    return QUEUES.map((queue) => {
      const q = this.q(queue);
      const waiting = q.live.filter((m) => m.visibleAt <= now);
      const oldest = waiting.reduce<number | null>((min, m) => (min === null || m.sentAt.getTime() < min ? m.sentAt.getTime() : min), null);
      return { queue, visible: waiting.length, inFlight: q.live.length - waiting.length, deadLetters: q.dead.length, oldestAgeMs: oldest === null ? null : now - oldest };
    });
  }

  async deadLetters(queue: QueueName, limit: number): Promise<DeadLetter[]> {
    return this.q(queue)
      .dead.slice(0, limit)
      .map((m) => ({ messageId: m.messageId, body: m.body, receiveCount: m.receiveCount, sentAt: m.sentAt }));
  }

  async redrive(queue: QueueName, ids: string[]): Promise<number> {
    const q = this.q(queue);
    const moving = q.dead.filter((m) => ids.length === 0 || ids.includes(m.messageId));
    const now = this.clock.now().getTime();
    for (const m of moving) {
      q.dead.splice(q.dead.indexOf(m), 1);
      q.live.push({ ...m, receiveCount: 0, visibleAt: now, receipt: null });
    }
    return moving.length;
  }

  async discard(queue: QueueName, ids: string[]): Promise<number> {
    const q = this.q(queue);
    const before = q.dead.length;
    q.dead = q.dead.filter((m) => !ids.includes(m.messageId));
    return before - q.dead.length;
  }

  private q(queue: QueueName) {
    const q = this.queues.get(queue);
    if (!q) throw new Error(`Unknown queue ${queue}`);
    return q;
  }
}
