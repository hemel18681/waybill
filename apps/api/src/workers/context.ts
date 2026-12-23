import type { Clock } from '../common/clock';
import type { Db, Queryable } from '../db/db';
import { Envelope, EventType, newEnvelope } from '../events/envelope';
import type { QueueName } from '../events/routing';

/** What a worker gets for one message. */
export interface HandlerContext {
  event: Envelope;
  /** 1 on the first delivery of this message, 2 on the first retry, and so on. */
  attempt: number;
  now: Date;
  db: Db;
  settings: Settings;
  sleep: (ms: number) => Promise<void>;
}

export interface TxContext extends HandlerContext {
  tx: Queryable;
  /** Writes an event to the outbox in this transaction. The relay publishes it after commit. */
  emit(type: EventType, data: Record<string, unknown>, orderId?: string): Promise<Envelope>;
}

/**
 * A worker in two halves. `prepare` runs outside the database transaction, for slow calls to
 * other systems (the card provider); it must be safe to repeat, which is why it passes an
 * idempotency key. `run` does the database work, all of it in one transaction together with the
 * "already handled" record, so a crash leaves either everything or nothing.
 */
export interface Worker<P = unknown> {
  consumer: QueueName;
  prepare?(ctx: HandlerContext): Promise<P>;
  run(ctx: TxContext, prepared: P | undefined): Promise<void>;
}

export interface Settings {
  paymentProviderDown: boolean;
  paused: QueueName[];
  slowPaymentMs: number;
  /** While the provider switch is off, payment messages wait in their queue without using up a try. */
  holdWhileProviderDown: boolean;
}

export async function writeEvent(tx: Queryable, e: Envelope): Promise<void> {
  await tx.query(
    `insert into events (id, type, order_id, producer, correlation_id, causation_id, occurred_at, data)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [e.id, e.type, e.orderId, e.producer, e.correlationId, e.causationId, e.occurredAt, JSON.stringify(e.data)],
  );
}

export function emitter(tx: Queryable, producer: string, now: Date, cause: Envelope | null) {
  return async (type: EventType, data: Record<string, unknown>, orderId?: string) => {
    const e = newEnvelope({ type, orderId: orderId ?? cause?.orderId ?? '', producer, data, occurredAt: now, causedBy: cause });
    await writeEvent(tx, e);
    return e;
  };
}

export async function loadSettings(db: Queryable, slowPaymentMs: number): Promise<Settings> {
  const rows = await db.query<{ key: string; value: unknown }>(
    `select key, value from settings where key in ('payment_provider_down', 'paused', 'slow_payment_ms', 'hold_while_provider_down')`,
  );
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  const slow = get('slow_payment_ms');
  return {
    paymentProviderDown: get('payment_provider_down') === true,
    paused: (Array.isArray(get('paused')) ? get('paused') : []) as QueueName[],
    slowPaymentMs: typeof slow === 'number' ? slow : slowPaymentMs,
    holdWhileProviderDown: get('hold_while_provider_down') !== false,
  };
}

export const clockNow = (clock: Clock) => clock.now();
