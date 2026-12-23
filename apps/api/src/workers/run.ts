import type { Clock } from '../common/clock';
import type { Db, Queryable } from '../db/db';
import { Envelope, parseEnvelope } from '../events/envelope';
import type { QueueName } from '../events/routing';
import { emitter, HandlerContext, loadSettings } from './context';
import { WORKERS } from './index';

export interface RunDeps {
  db: Db;
  clock: Clock;
  slowPaymentMs: number;
  sleep?: (ms: number) => Promise<void>;
}

export type Outcome =
  | { outcome: 'ok' | 'duplicate' }
  | { outcome: 'failed'; error: string }
  /** Put back on the queue without using up a try: the payment provider is switched off and the operator chose to wait. */
  | { outcome: 'held'; error: string };

export const HELD_MESSAGE = 'Waiting: the payment provider is switched off';

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Handles one message for one worker. The caller deletes the message on ok or duplicate and
 * leaves it on the queue on failed, so SQS retries it and, after enough tries, dead-letters it.
 * This function is the same whether a local poller or a Lambda calls it.
 */
export async function processMessage(deps: RunDeps, queue: QueueName, body: string, attempt: number): Promise<Outcome> {
  const worker = WORKERS[queue];
  const startedAt = deps.clock.now();
  let event: Envelope;
  try {
    event = parseEnvelope(body);
  } catch (err) {
    // No event id to record against; the message will reach the dead-letter queue with its body intact.
    return { outcome: 'failed', error: message(err) };
  }

  const record = (q: Queryable, outcome: 'ok' | 'failed' | 'duplicate', error: string | null) =>
    q.query(
      `insert into handler_runs (consumer, event_id, event_type, order_id, attempt, outcome, error, started_at, finished_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [queue, event.id, event.type, event.orderId, attempt, outcome, error?.slice(0, 1000) ?? null, startedAt, deps.clock.now()],
    );

  try {
    const [seen] = await deps.db.query('select 1 from processed where consumer = $1 and event_id = $2', [queue, event.id]);
    if (seen) {
      await record(deps.db, 'duplicate', null);
      return { outcome: 'duplicate' };
    }

    const settings = await loadSettings(deps.db, deps.slowPaymentMs);
    if (queue === 'payments' && event.type === 'order.placed' && settings.paymentProviderDown && settings.holdWhileProviderDown) {
      return { outcome: 'held', error: HELD_MESSAGE };
    }
    const base: HandlerContext = {
      event,
      attempt,
      now: deps.clock.now(),
      db: deps.db,
      settings,
      sleep: deps.sleep ?? realSleep,
    };
    const prepared = worker.prepare ? await worker.prepare(base) : undefined;

    const result = await deps.db.transaction(async (tx) => {
      const now = deps.clock.now();
      // Claim the event first: if another copy got here between our check and now, stop.
      const claimed = await tx.query(
        'insert into processed (consumer, event_id, processed_at) values ($1, $2, $3) on conflict do nothing returning event_id',
        [queue, event.id, now],
      );
      if (claimed.length === 0) {
        await record(tx, 'duplicate', null);
        return 'duplicate' as const;
      }
      await worker.run({ ...base, now, tx, emit: emitter(tx, queue, now, event) }, prepared);
      await record(tx, 'ok', null);
      return 'ok' as const;
    });
    return { outcome: result };
  } catch (err) {
    const error = message(err);
    await record(deps.db, 'failed', error).catch(() => undefined);
    return { outcome: 'failed', error };
  }
}

function message(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}
