import type { MessageBus } from '../bus/bus';
import type { Clock } from '../common/clock';
import type { Db } from '../db/db';
import type { Envelope, EventType } from '../events/envelope';

type Row = {
  id: string;
  type: EventType;
  order_id: string;
  producer: string;
  correlation_id: string;
  causation_id: string | null;
  occurred_at: Date | string;
  data: Record<string, unknown>;
};

/**
 * The outbox relay: publishes events that were committed but not yet sent, oldest first, and
 * marks them sent. `for update skip locked` lets several relays run at once (the API, a Lambda on a
 * schedule) without sending the same rows together. If the process dies after publishing but
 * before marking, the event goes out twice, which the idempotent workers absorb.
 */
export async function relayOutbox(db: Db, bus: MessageBus, clock: Clock, limit = 100): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx.query<Row>(
      `select id, type, order_id, producer, correlation_id, causation_id, occurred_at, data
       from events where published_at is null order by seq limit $1 for update skip locked`,
      [limit],
    );
    if (rows.length === 0) return 0;
    const envelopes: Envelope[] = rows.map((r) => ({
      id: r.id,
      type: r.type,
      version: 1,
      orderId: r.order_id,
      producer: r.producer,
      correlationId: r.correlation_id,
      causationId: r.causation_id,
      occurredAt: new Date(r.occurred_at).toISOString(),
      data: r.data,
    }));
    let accepted: string[] = [];
    try {
      accepted = await bus.publish(envelopes);
    } catch {
      accepted = [];
    }
    const failed = envelopes.map((e) => e.id).filter((id) => !accepted.includes(id));
    if (accepted.length) await tx.query('update events set published_at = $2, publish_attempts = publish_attempts + 1 where id = any($1)', [accepted, clock.now()]);
    if (failed.length) await tx.query('update events set publish_attempts = publish_attempts + 1 where id = any($1)', [failed]);
    return accepted.length;
  });
}
